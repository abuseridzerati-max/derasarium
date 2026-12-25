import { Router } from "express";
import {
  GAME_MANIFEST_MAP,
  computeEffectiveRd,
  getCertifiedGameIds,
  getRatingTier,
  isProvisionalRating,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardSort,
} from "@derasarium/shared";
import { pool } from "../db/client";
import { displayGameScore, PENALTY_GOALS_BASE } from "../games/playerScores";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { logger } from "../utils/safeLogger";

const MS_PER_DAY = 86_400_000;

const VERIFIED_SCORES_CTE = `
  raw_scores AS (
    SELECT player1_id AS user_id, game_id, score_p1 AS score, competition_instance_id IS NOT NULL AS official
    FROM matches_history
    WHERE status IN ('COMPLETED', 'DRAW')
      AND game_id = ANY($1::text[])
      AND score_p1 > 0
    UNION ALL
    SELECT player2_id AS user_id, game_id, score_p2 AS score, competition_instance_id IS NOT NULL AS official
    FROM matches_history
    WHERE status IN ('COMPLETED', 'DRAW')
      AND game_id = ANY($1::text[])
      AND score_p2 > 0
    UNION ALL
    SELECT s.user_id, run.game_id, r.score, TRUE AS official
    FROM competition_authority_results r
    JOIN competition_authority_sessions s ON s.id = r.session_id
    JOIN competition_authority_runs run ON run.id = s.run_id
    WHERE run.status = 'COMPLETED'
      AND run.game_id = ANY($1::text[])
      AND run.game_id <> 'spot-the-difference' -- signed points already in matches_history
      AND r.score > 0
  ),
  verified_scores AS (
    -- Only exact, positive goals qualify. Never rank a storage marker as points.
    SELECT *, CASE WHEN game_id = 'penalty-clash'
      THEN score - ${PENALTY_GOALS_BASE} ELSE score END AS sort_score
    FROM raw_scores
    WHERE game_id <> 'penalty-clash' OR
      (official AND score > ${PENALTY_GOALS_BASE} AND score < ${2 * PENALTY_GOALS_BASE})
  )
`;

const leaderboardsLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many leaderboard requests. Please wait a moment.",
});

export const leaderboardsRouter = Router();
leaderboardsRouter.use(leaderboardsLimiter);

function computeEffectiveFields(
  rating: number | null,
  ratingDeviation: number | null,
  gamesPlayed: number | null,
  lastMatchAt: Date | string | null,
  nowMs: number,
) {
  if (rating === null || ratingDeviation === null || gamesPlayed === null || gamesPlayed < 1) {
    return {};
  }
  const numRating = Number(rating);
  const lastMs = lastMatchAt ? new Date(lastMatchAt).getTime() : NaN;
  const elapsedDays = Number.isFinite(lastMs) ? Math.max(0, (nowMs - lastMs) / MS_PER_DAY) : 0;
  const effRd = computeEffectiveRd(Number(ratingDeviation), elapsedDays);
  const ratedGames = Number(gamesPlayed);
  return {
    rating: numRating,
    ratingDeviation: effRd,
    tier: getRatingTier(numRating).id,
    provisional: isProvisionalRating(ratedGames, effRd),
    ratedGames,
  };
}

/**
 * GET /api/leaderboards?gameId=<slug>&limit=10&sort=rating|score
 * Public read-only endpoint returning top active players ranked by per-game Glicko-1 rating
 * or highest verified score. Never exposes private user fields (only public username).
 */
leaderboardsRouter.get("/", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const rawGameId = typeof req.query.gameId === "string" ? req.query.gameId.trim() : "";
    const gameId = rawGameId && rawGameId !== "all" ? rawGameId : null;

    if (gameId && !GAME_MANIFEST_MAP[gameId]) {
      res.status(400).json({ error: "Unknown gameId." });
      return;
    }

    const rawSort = typeof req.query.sort === "string" ? req.query.sort.trim().toLowerCase() : "";
    if (rawSort && rawSort !== "rating" && rawSort !== "score") {
      res.status(400).json({ error: "Invalid sort parameter. Expected 'rating' or 'score'." });
      return;
    }
    const sort: LeaderboardSort =
      rawSort === "rating" || rawSort === "score" ? rawSort : gameId ? "rating" : "score";

    const parsedLimit = Number.parseInt(String(req.query.limit ?? "10"), 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(50, Math.max(1, parsedLimit)) : 10;

    const targetGameIds = gameId ? [gameId] : getCertifiedGameIds();
    if (targetGameIds.length === 0) {
      const empty: LeaderboardResponse = { gameId, sort, entries: [] };
      res.json(empty);
      return;
    }

    const nowMs = Date.now();

    if (sort === "rating") {
      const { rows } = await pool.query<{
        username: string;
        game_id: string;
        rating: number;
        rating_deviation: number;
        games_played: number;
        wins: number;
        last_match_at: Date | string | null;
        best_score: number | null;
        official: boolean | null;
      }>(
        `
        WITH ${VERIFIED_SCORES_CTE},
        best_by_user_game AS (
          SELECT DISTINCT ON (user_id, game_id) user_id, game_id, score AS best_score, official
          FROM verified_scores
          ORDER BY user_id, game_id, sort_score DESC, official DESC
        )
        SELECT
          u.username,
          pgr.game_id,
          pgr.rating,
          pgr.rating_deviation,
          pgr.games_played,
          pgr.wins,
          pgr.last_match_at,
          b.best_score,
          b.official
        FROM player_game_ratings pgr
        JOIN users u ON u.id = pgr.user_id
        LEFT JOIN best_by_user_game b ON b.user_id = pgr.user_id AND b.game_id = pgr.game_id
        WHERE u.status = 'active'
          AND pgr.game_id = ANY($1::text[])
          AND pgr.games_played >= 1
        ORDER BY pgr.rating DESC, pgr.wins DESC, u.username ASC
        LIMIT $2
        `,
        [targetGameIds, limit],
      );

      const entries: LeaderboardEntry[] = rows.map((row, index) => ({
        rank: index + 1,
        username: row.username,
        bestScore: displayGameScore(row.game_id, row.best_score, row.official ? "tournament-history" : "history"),
        wins: Number(row.wins) || 0,
        ...computeEffectiveFields(row.rating, row.rating_deviation, row.games_played, row.last_match_at, nowMs),
        ...(gameId ? {} : { gameId: row.game_id }),
      }));

      const payload: LeaderboardResponse = { gameId, sort, entries };
      res.json(payload);
      return;
    }

    const { rows } = await pool.query<{
      username: string;
      game_id: string;
      best_score: number;
      official: boolean;
      wins: number;
      rating: number | null;
      rating_deviation: number | null;
      rated_games: number | null;
      last_match_at: Date | string | null;
    }>(
      `
      WITH ${VERIFIED_SCORES_CTE},
      best_by_user AS (
        SELECT DISTINCT ON (user_id) user_id, game_id, score AS best_score, official, sort_score
        FROM verified_scores
        ORDER BY user_id, sort_score DESC, game_id, official DESC
      ),
      wins_by_user AS (
        SELECT winner_user_id AS user_id, COUNT(*)::int AS wins
        FROM competition_instances
        WHERE status = 'SETTLED'
          AND winner_user_id IS NOT NULL
          AND game_id = ANY($1::text[])
        GROUP BY winner_user_id
      )
      SELECT
        u.username,
        b.game_id,
        b.best_score,
        b.official,
        COALESCE(w.wins, 0)::int AS wins,
        pgr.rating,
        pgr.rating_deviation,
        pgr.games_played AS rated_games,
        pgr.last_match_at
      FROM best_by_user b
      JOIN users u ON u.id = b.user_id
      LEFT JOIN wins_by_user w ON w.user_id = b.user_id
      LEFT JOIN player_game_ratings pgr
        ON $3::text IS NOT NULL
        AND pgr.user_id = b.user_id
        AND pgr.game_id = $3
        AND pgr.games_played >= 1
      WHERE u.status = 'active'
      ORDER BY b.sort_score DESC, COALESCE(w.wins, 0) DESC, u.username ASC
      LIMIT $2
      `,
      [targetGameIds, limit, gameId],
    );

    const entries: LeaderboardEntry[] = rows.map((row, index) => ({
      rank: index + 1,
      username: row.username,
      bestScore: displayGameScore(row.game_id, row.best_score, row.official ? "tournament-history" : "history"),
      wins: Number(row.wins) || 0,
      ...computeEffectiveFields(row.rating, row.rating_deviation, row.rated_games, row.last_match_at, nowMs),
      ...(gameId ? {} : { gameId: row.game_id }),
    }));

    const payload: LeaderboardResponse = { gameId, sort, entries };
    res.json(payload);
  } catch (err) {
    logger.error("[leaderboards] Failed to query leaderboards:", err);
    res.status(500).json({ error: "Leaderboards are temporarily unavailable." });
  }
});

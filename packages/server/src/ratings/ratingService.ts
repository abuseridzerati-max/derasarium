import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  GAME_MANIFEST_MAP,
  RATING_DEFAULT,
  RATING_RD_DEFAULT,
  computeEffectiveRd,
  computeGlickoPairUpdate,
  getRatingTier,
  isProvisionalRating,
  type GlickoPlayerSnapshot,
  type MatchRatingChange,
  type PlayerGameRatingHistoryResponse,
  type PlayerGameRatingSummary,
  type PlayerOverallRatingSummary,
  type PlayerRatingsResponse,
  type RatingHistoryEvent,
  type RatingMatchOutcome,
  type RatingSource,
  type RatingTierId,
} from "@derasarium/shared";
import { pool } from "../db/client";

export const ADVISORY_LOCK_RATING_NAMESPACE = 2094927186;

const pgDialect = new PgDialect();
const MS_PER_DAY = 86_400_000;

export type RatingSqlRunner =
  | PoolClient
  | {
      execute: (query: SQL) => Promise<{ rows: any[] }>;
    };

export interface ApplyMatchRatingParams {
  matchId: string;
  gameId: string;
  player1Id: string;
  player2Id: string;
  outcome: RatingMatchOutcome;
  source: RatingSource;
  now?: Date;
}

export interface ApplyMatchRatingResult {
  p1: MatchRatingChange;
  p2: MatchRatingChange;
}

interface PlayerGameRatingDbRow {
  user_id: string;
  game_id: string;
  rating: number;
  rating_deviation: number;
  peak_rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  current_streak: number;
  best_streak: number;
  last_match_at: Date | string | null;
}

async function execSql<T = Record<string, any>>(runner: RatingSqlRunner, query: SQL): Promise<{ rows: T[] }> {
  if ("execute" in runner && typeof runner.execute === "function") {
    return (await runner.execute(query)) as unknown as { rows: T[] };
  }
  const compiled = pgDialect.sqlToQuery(query);
  return (await (runner as PoolClient).query(compiled.sql, compiled.params)) as unknown as { rows: T[] };
}

function isRegisteredUserId(userId: string): boolean {
  return typeof userId === "string" && userId.length > 0 && !userId.startsWith("guest_");
}

function defaultSnapshot(): GlickoPlayerSnapshot {
  return {
    rating: RATING_DEFAULT,
    ratingDeviation: RATING_RD_DEFAULT,
    peakRating: RATING_DEFAULT,
    gamesPlayed: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastMatchAt: null,
  };
}

function rowToSnapshot(row: PlayerGameRatingDbRow | undefined): GlickoPlayerSnapshot {
  if (!row) return defaultSnapshot();
  return {
    rating: Number(row.rating),
    ratingDeviation: Number(row.rating_deviation),
    peakRating: Number(row.peak_rating),
    gamesPlayed: Number(row.games_played),
    wins: Number(row.wins),
    losses: Number(row.losses),
    draws: Number(row.draws),
    currentStreak: Number(row.current_streak),
    bestStreak: Number(row.best_streak),
    lastMatchAt: row.last_match_at ?? null,
  };
}

function rowToSummary(row: PlayerGameRatingDbRow, nowMs: number): PlayerGameRatingSummary {
  const rating = Number(row.rating);
  const storedRd = Number(row.rating_deviation);
  const lastMatchAtIso = row.last_match_at
    ? row.last_match_at instanceof Date
      ? row.last_match_at.toISOString()
      : new Date(row.last_match_at).toISOString()
    : null;
  const elapsedDays = lastMatchAtIso ? Math.max(0, (nowMs - Date.parse(lastMatchAtIso)) / MS_PER_DAY) : 0;
  const effectiveRd = computeEffectiveRd(storedRd, elapsedDays);
  const gamesPlayed = Number(row.games_played);

  return {
    gameId: row.game_id,
    rating,
    ratingDeviation: effectiveRd,
    peakRating: Number(row.peak_rating),
    gamesPlayed,
    wins: Number(row.wins),
    losses: Number(row.losses),
    draws: Number(row.draws),
    currentStreak: Number(row.current_streak),
    bestStreak: Number(row.best_streak),
    provisional: isProvisionalRating(gamesPlayed, effectiveRd),
    tier: getRatingTier(rating).id,
    lastMatchAt: lastMatchAtIso,
  };
}

export async function applyMatchRatingInTransaction(
  runner: RatingSqlRunner,
  params: ApplyMatchRatingParams,
): Promise<ApplyMatchRatingResult | null> {
  const { matchId, gameId, player1Id, player2Id, outcome, source } = params;
  if (!matchId || !GAME_MANIFEST_MAP[gameId]) return null;
  if (!isRegisteredUserId(player1Id) || !isRegisteredUserId(player2Id)) return null;
  if (player1Id === player2Id) return null;
  if (source !== "CASUAL_PVP" && source !== "TOURNAMENT") return null;
  if (outcome !== "p1_win" && outcome !== "p2_win" && outcome !== "draw") return null;

  // Deterministic sorted advisory lock keys prevent deadlocks across concurrent matches.
  const lockKeys = [`${player1Id}:${gameId}`, `${player2Id}:${gameId}`].sort();
  for (const key of lockKeys) {
    await execSql(runner, sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_RATING_NAMESPACE}, hashtext(${key}))`);
  }

  // Idempotency short-circuit: never double-apply a match.
  const existingEvents = await execSql<{ exists: number }>(
    runner,
    sql`SELECT 1 AS exists FROM player_rating_events WHERE match_id = ${matchId} LIMIT 1`,
  );
  if (existingEvents.rows.length > 0) return null;

  // Verify both users exist in the users table before updating ratings.
  const usersRes = await execSql<{ id: string }>(
    runner,
    sql`SELECT id FROM users WHERE id IN (${player1Id}, ${player2Id})`,
  );
  if (usersRes.rows.length !== 2) return null;

  // Read current rating rows (if any) under our advisory locks.
  const currentRes = await execSql<PlayerGameRatingDbRow>(
    runner,
    sql`
      SELECT user_id, game_id, rating, rating_deviation, peak_rating,
             games_played, wins, losses, draws, current_streak, best_streak, last_match_at
      FROM player_game_ratings
      WHERE game_id = ${gameId} AND user_id IN (${player1Id}, ${player2Id})
    `,
  );
  const byUser = new Map(currentRes.rows.map((r) => [r.user_id, r]));
  const p1Snap = rowToSnapshot(byUser.get(player1Id));
  const p2Snap = rowToSnapshot(byUser.get(player2Id));

  const now = params.now ?? new Date();
  const computed = computeGlickoPairUpdate({
    p1: p1Snap,
    p2: p2Snap,
    outcome,
    source,
    now,
  });

  const sides: Array<{
    userId: string;
    opponentId: string;
    opponentRatingBefore: number;
    sideOutcome: "win" | "loss" | "draw";
    update: typeof computed.p1;
  }> = [
    {
      userId: player1Id,
      opponentId: player2Id,
      opponentRatingBefore: computed.p2.ratingBefore,
      sideOutcome: outcome === "p1_win" ? "win" : outcome === "p2_win" ? "loss" : "draw",
      update: computed.p1,
    },
    {
      userId: player2Id,
      opponentId: player1Id,
      opponentRatingBefore: computed.p1.ratingBefore,
      sideOutcome: outcome === "p2_win" ? "win" : outcome === "p1_win" ? "loss" : "draw",
      update: computed.p2,
    },
  ];

  for (const side of sides) {
    const u = side.update;
    await execSql(
      runner,
      sql`
        INSERT INTO player_game_ratings (
          user_id, game_id, rating, rating_deviation, peak_rating,
          games_played, wins, losses, draws, current_streak, best_streak,
          last_match_at, created_at, updated_at
        )
        VALUES (
          ${side.userId}, ${gameId}, ${u.ratingAfter}, ${u.rdAfter}, ${u.peakRating},
          ${u.gamesPlayed}, ${u.wins}, ${u.losses}, ${u.draws}, ${u.currentStreak}, ${u.bestStreak},
          ${now}, ${now}, ${now}
        )
        ON CONFLICT (user_id, game_id) DO UPDATE SET
          rating = EXCLUDED.rating,
          rating_deviation = EXCLUDED.rating_deviation,
          peak_rating = EXCLUDED.peak_rating,
          games_played = EXCLUDED.games_played,
          wins = EXCLUDED.wins,
          losses = EXCLUDED.losses,
          draws = EXCLUDED.draws,
          current_streak = EXCLUDED.current_streak,
          best_streak = EXCLUDED.best_streak,
          last_match_at = EXCLUDED.last_match_at,
          updated_at = EXCLUDED.updated_at
      `,
    );

    const eventId = `re_${randomUUID()}`;
    await execSql(
      runner,
      sql`
        INSERT INTO player_rating_events (
          id, match_id, user_id, opponent_id, game_id, source, outcome,
          rating_before, rating_after, rating_delta, rd_before, rd_after,
          opponent_rating_before, created_at
        )
        VALUES (
          ${eventId}, ${matchId}, ${side.userId}, ${side.opponentId}, ${gameId}, ${source}, ${side.sideOutcome},
          ${u.ratingBefore}, ${u.ratingAfter}, ${u.ratingDelta}, ${u.rdBefore}, ${u.rdAfter},
          ${side.opponentRatingBefore}, ${now}
        )
        ON CONFLICT (match_id, user_id) DO NOTHING
      `,
    );
  }

  return {
    p1: {
      gameId,
      before: computed.p1.ratingBefore,
      after: computed.p1.ratingAfter,
      delta: computed.p1.ratingDelta,
      rdBefore: computed.p1.rdBefore,
      rdAfter: computed.p1.rdAfter,
      provisional: computed.p1.provisional,
      tier: computed.p1.tier,
      previousTier: computed.p1.previousTier,
      tierChanged: computed.p1.tierChanged,
      source,
    },
    p2: {
      gameId,
      before: computed.p2.ratingBefore,
      after: computed.p2.ratingAfter,
      delta: computed.p2.ratingDelta,
      rdBefore: computed.p2.rdBefore,
      rdAfter: computed.p2.rdAfter,
      provisional: computed.p2.provisional,
      tier: computed.p2.tier,
      previousTier: computed.p2.previousTier,
      tierChanged: computed.p2.tierChanged,
      source,
    },
  };
}

export async function getUserRatingsSummary(userId: string): Promise<PlayerRatingsResponse> {
  const { rows } = await pool.query<PlayerGameRatingDbRow>(
    `
    SELECT user_id, game_id, rating, rating_deviation, peak_rating,
           games_played, wins, losses, draws, current_streak, best_streak, last_match_at
    FROM player_game_ratings
    WHERE user_id = $1 AND games_played >= 1
    ORDER BY rating DESC, games_played DESC, game_id ASC
    `,
    [userId],
  );

  const nowMs = Date.now();
  const ratings: Record<string, PlayerGameRatingSummary> = {};

  let highestRating: number | null = null;
  let highestRatingGameId: string | null = null;
  let sumRatings = 0;
  let totalRatedMatches = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalDraws = 0;

  for (const row of rows) {
    if (!GAME_MANIFEST_MAP[row.game_id]) continue;
    const summaryItem = rowToSummary(row, nowMs);
    ratings[row.game_id] = summaryItem;
    sumRatings += summaryItem.rating;
    totalRatedMatches += summaryItem.gamesPlayed;
    totalWins += summaryItem.wins;
    totalLosses += summaryItem.losses;
    totalDraws += summaryItem.draws;
    if (highestRating === null || summaryItem.rating > highestRating) {
      highestRating = summaryItem.rating;
      highestRatingGameId = row.game_id;
    }
  }

  const ratedGamesCount = Object.keys(ratings).length;
  const summary: PlayerOverallRatingSummary = {
    highestRating,
    highestRatingGameId,
    highestTier: highestRating !== null ? getRatingTier(highestRating).id : null,
    averageRating: ratedGamesCount > 0 ? Math.round(sumRatings / ratedGamesCount) : null,
    ratedGamesCount,
    totalRatedMatches,
    totalWins,
    totalLosses,
    totalDraws,
  };

  return { ratings, summary };
}

export async function getUserGameRatingHistory(
  userId: string,
  gameId: string,
  limit = 30,
): Promise<PlayerGameRatingHistoryResponse> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const nowMs = Date.now();

  const [currentRes, eventsRes] = await Promise.all([
    pool.query<PlayerGameRatingDbRow>(
      `
      SELECT user_id, game_id, rating, rating_deviation, peak_rating,
             games_played, wins, losses, draws, current_streak, best_streak, last_match_at
      FROM player_game_ratings
      WHERE user_id = $1 AND game_id = $2
      LIMIT 1
      `,
      [userId, gameId],
    ),
    pool.query<{
      id: string;
      match_id: string;
      game_id: string;
      source: RatingSource;
      outcome: "win" | "loss" | "draw";
      opponent_username: string | null;
      opponent_rating_before: number;
      rating_before: number;
      rating_after: number;
      rating_delta: number;
      rd_before: number;
      rd_after: number;
      created_at: Date | string;
    }>(
      `
      SELECT e.id, e.match_id, e.game_id, e.source, e.outcome,
             u.username AS opponent_username,
             e.opponent_rating_before, e.rating_before, e.rating_after, e.rating_delta,
             e.rd_before, e.rd_after, e.created_at
      FROM player_rating_events e
      LEFT JOIN users u ON u.id = e.opponent_id
      WHERE e.user_id = $1 AND e.game_id = $2
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT $3
      `,
      [userId, gameId, safeLimit],
    ),
  ]);

  const currentRow = currentRes.rows[0];
  const current = currentRow && Number(currentRow.games_played) >= 1 ? rowToSummary(currentRow, nowMs) : null;

  const events: RatingHistoryEvent[] = eventsRes.rows.map((r) => ({
    id: r.id,
    matchId: r.match_id,
    gameId: r.game_id,
    source: r.source,
    outcome: r.outcome,
    opponentUsername: r.opponent_username ?? "Opponent",
    opponentRatingBefore: Number(r.opponent_rating_before),
    ratingBefore: Number(r.rating_before),
    ratingAfter: Number(r.rating_after),
    ratingDelta: Number(r.rating_delta),
    rdBefore: Number(r.rd_before),
    rdAfter: Number(r.rd_after),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : new Date(r.created_at).toISOString(),
  }));

  return { gameId, current, events };
}

export async function getUserGameRatingForQueue(
  userId: string,
  gameId: string,
): Promise<{ rating: number; ratingTier: RatingTierId; ratingProvisional: boolean } | null> {
  if (!isRegisteredUserId(userId) || !GAME_MANIFEST_MAP[gameId]) return null;
  try {
    const { rows } = await pool.query<Pick<PlayerGameRatingDbRow, "rating" | "rating_deviation" | "games_played" | "last_match_at">>(
      `
      SELECT rating, rating_deviation, games_played, last_match_at
      FROM player_game_ratings
      WHERE user_id = $1 AND game_id = $2
      LIMIT 1
      `,
      [userId, gameId],
    );
    const row = rows[0];
    if (!row || Number(row.games_played) < 1) {
      return {
        rating: RATING_DEFAULT,
        ratingTier: getRatingTier(RATING_DEFAULT).id,
        ratingProvisional: true,
      };
    }
    const rating = Number(row.rating);
    const lastMs = row.last_match_at ? new Date(row.last_match_at).getTime() : NaN;
    const elapsedDays = Number.isFinite(lastMs) ? Math.max(0, (Date.now() - lastMs) / MS_PER_DAY) : 0;
    const effRd = computeEffectiveRd(Number(row.rating_deviation), elapsedDays);
    return {
      rating,
      ratingTier: getRatingTier(rating).id,
      ratingProvisional: isProvisionalRating(Number(row.games_played), effRd),
    };
  } catch {
    return {
      rating: RATING_DEFAULT,
      ratingTier: getRatingTier(RATING_DEFAULT).id,
      ratingProvisional: true,
    };
  }
}

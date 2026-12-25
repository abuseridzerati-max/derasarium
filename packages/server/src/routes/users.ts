import { Router } from "express";
import { GAME_MANIFEST_MAP, type PersonalBestsResponse } from "@derasarium/shared";
import { attachSession, requireAuth } from "../auth/middleware";
import { requireTurnstile } from "../auth/turnstile";
import { pool } from "../db/client";
import { displayGameScore } from "../games/playerScores";
import { getUserGameRatingHistory, getUserRatingsSummary } from "../ratings/ratingService";
import { attachReferralToUserWithinWindow } from "../partners/partnerService";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { logger } from "../utils/safeLogger";

const personalBestsLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many requests. Please wait a moment.",
});

const referralAttachLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: "Too many referral attachment attempts. Please wait 15 minutes.",
});

export const usersRouter = Router();

/**
 * GET /api/users/me/personal-bests
 * Authenticated endpoint returning { bests: { [gameId]: bestScore } }
 * across the logged-in user's verified matches and authority runs.
 */
usersRouter.get("/me/personal-bests", attachSession, requireAuth, personalBestsLimiter, async (req, res) => {
  try {
    const userId = req.userId!;
    const { rows } = await pool.query<{ game_id: string; best_score: number; official: boolean }>(
      `
      WITH user_scores AS (
        SELECT game_id, score_p1 AS score, competition_instance_id IS NOT NULL AS official
        FROM matches_history
        WHERE status IN ('COMPLETED', 'DRAW')
          AND player1_id = $1
          AND score_p1 > 0
        UNION ALL
        SELECT game_id, score_p2 AS score, competition_instance_id IS NOT NULL AS official
        FROM matches_history
        WHERE status IN ('COMPLETED', 'DRAW')
          AND player2_id = $1
          AND score_p2 > 0
        UNION ALL
        SELECT run.game_id, r.score, TRUE AS official
        FROM competition_authority_results r
        JOIN competition_authority_sessions s ON s.id = r.session_id
        JOIN competition_authority_runs run ON run.id = s.run_id
        WHERE run.status = 'COMPLETED'
          AND s.user_id = $1
          AND run.game_id <> 'spot-the-difference' -- signed points already in matches_history
          AND r.score > 0
      )
      SELECT DISTINCT ON (game_id) game_id, score AS best_score, official
      FROM user_scores
      ORDER BY game_id, score DESC, official DESC
      `,
      [userId],
    );

    const bests: PersonalBestsResponse["bests"] = {};
    for (const row of rows) {
      const score = displayGameScore(row.game_id, Number(row.best_score), row.official ? "tournament-history" : "history");
      if (score !== null && !(row.game_id === "penalty-clash" && score === 0)) {
        bests[row.game_id] = score;
      }
    }

    const payload: PersonalBestsResponse = { bests };
    res.setHeader("Cache-Control", "no-store");
    res.json(payload);
  } catch (err) {
    logger.error("[users] Failed to fetch personal bests:", err);
    res.status(500).json({ error: "Failed to load personal bests." });
  }
});

/**
 * GET /api/users/me/ratings
 * Authenticated endpoint returning per-game Glicko-1 ratings and overall summary.
 */
usersRouter.get("/me/ratings", attachSession, requireAuth, personalBestsLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const payload = await getUserRatingsSummary(req.userId!);
    res.json(payload);
  } catch (err) {
    logger.error("[users] Failed to fetch ratings:", err);
    res.status(500).json({ error: "Failed to load ratings." });
  }
});

/**
 * GET /api/users/me/ratings/:gameId/history?limit=30
 * Authenticated endpoint returning recent rating history events for a single game,
 * strictly scoped to req.userId.
 */
usersRouter.get("/me/ratings/:gameId/history", attachSession, requireAuth, personalBestsLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const gameId = String(req.params.gameId ?? "").trim();
    if (!gameId || !GAME_MANIFEST_MAP[gameId]) {
      res.status(400).json({ error: "Unknown gameId." });
      return;
    }

    const parsedLimit = Number.parseInt(String(req.query.limit ?? "30"), 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(50, Math.max(1, parsedLimit)) : 30;
    const payload = await getUserGameRatingHistory(req.userId!, gameId, limit);
    res.json(payload);
  } catch (err) {
    logger.error("[users] Failed to fetch rating history:", err);
    res.status(500).json({ error: "Failed to load rating history." });
  }
});

/**
 * POST /api/users/me/referral
 * One-time post-signup referral code attachment within 24 hours of registration.
 */
usersRouter.post("/me/referral", attachSession, requireAuth, referralAttachLimiter, requireTurnstile({ action: "referral" }), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const referralCode = typeof req.body?.referralCode === "string" ? req.body.referralCode : "";
    const result = await attachReferralToUserWithinWindow({
      userId: req.userId!,
      referralCode,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      success: true,
      referredByPartnerAttached: true,
      referredAt: result.referredAt,
    });
  } catch (err) {
    logger.error("[users] Failed to attach referral code:", err);
    res.status(500).json({ error: "Failed to attach referral code." });
  }
});

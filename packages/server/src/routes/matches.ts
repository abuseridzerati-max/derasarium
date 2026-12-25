import type { MatchHistoryItem, MatchHistoryResponse, MatchLookupResponse, MatchOutcome } from "@derasarium/shared";
import { eq, inArray } from "drizzle-orm";
import { Router, type Request } from "express";
import { verifyGuestTicket } from "../auth/jwt";
import { attachSession, requireAuth } from "../auth/middleware";
import { db, pool } from "../db/client";
import { displayGameScore } from "../games/playerScores";
import { matchesHistory, users } from "../db/schema";
import { decodeHistoryCursor, encodeHistoryCursor, parseHistoryLimit } from "../utils/cursorPagination";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { getGuestLinkInfo } from "../matchmaking/invites";
import { createLobbyCountsRouter } from "../matchmaking/lobbyCounts";
import { getLiveMatchForParticipant } from "../matchmaking/matches";

const matchHistoryLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Too many request attempts. Please try again later.",
});

const matchLookupLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many match lookup requests. Please try again later.",
});

const MATCH_NOT_FOUND_BODY = { error: "Match not found." } as const;

interface HistorySummaryRow {
  id: string;
  game_id: string;
  player1_id: string;
  player2_id: string;
  winner_id: string | null;
  currency: string;
  stake: number;
  score_p1: number;
  score_p2: number;
  seed: string | number;
  status: string;
  status_reason: string | null;
  created_at: Date | string;
  ended_at: Date | string | null;
  competition_instance_id: string | null;
}

function resolveMatchViewerId(req: Request): string | null {
  if (req.userId) return req.userId;

  // Allow cryptographically signed guest tickets strictly on match lookup via
  // X-Guest-Ticket or Authorization: Guest <token>. Never accept Bearer here so
  // guest tickets can never masquerade as account session tokens.
  const explicitHeader = req.header("x-guest-ticket")?.trim();
  const authHeader = req.header("authorization")?.trim();
  const guestToken =
    explicitHeader ||
    (authHeader && authHeader.startsWith("Guest ") ? authHeader.slice(6).trim() : null);

  if (!guestToken) return null;
  return verifyGuestTicket(guestToken);
}

function fallbackDisplayName(userId: string, roleLabel: "Player" | "Opponent"): string {
  if (userId.startsWith("guest_")) {
    return `Guest_${userId.slice(6, 10)}`;
  }
  return roleLabel;
}

export const matchesRouter = Router();

// Public DB-free real-time lobby count snapshot (must precede /:id).
matchesRouter.use("/lobby-counts", createLobbyCountsRouter());

// Lookup guest/friend invite link metadata (public read-only, rate-limited, no-store, zero PII)
matchesRouter.get("/guest-link/:code", matchLookupLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const code = String(req.params.code);
  const info = getGuestLinkInfo(code);
  if (!info.valid) {
    res.status(404).json({ error: info.error ?? "Invalid or expired guest invite link." });
    return;
  }
  res.json({
    valid: true,
    gameId: info.gameId,
    hostUsername: info.hostUsername,
    hostOnline: info.hostOnline,
    currency: info.currency,
    stake: info.stake,
    rules: info.rules,
  });
});

matchesRouter.get("/history", attachSession, requireAuth, matchHistoryLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const userId = req.userId!;
  const limit = parseHistoryLimit(req.query.limit);
  const decodedCursor = decodeHistoryCursor(req.query.cursor);
  if (decodedCursor === "INVALID") {
    res.status(400).json({ error: "Invalid pagination cursor." });
    return;
  }

  const fetchLimit = limit + 1;
  // Two-branch UNION ALL lets PostgreSQL perform an index-only/index-ordered scan on
  // idx_matches_p1_created_id and idx_matches_p2_created_id without an OR full-table scan,
  // and projects ONLY permanent summary columns (never loading JSONB input logs).
  const queryResult = decodedCursor
    ? await pool.query<HistorySummaryRow>(
        `SELECT * FROM (
           (
             SELECT id, game_id, player1_id, player2_id, winner_id, currency, stake,
                    score_p1, score_p2, seed, status, status_reason, created_at, ended_at,
                    competition_instance_id
             FROM matches_history
             WHERE player1_id = $1
               AND (created_at, id) < ($2::timestamptz, $3::text)
             ORDER BY created_at DESC, id DESC
             LIMIT $4
           )
           UNION ALL
           (
             SELECT id, game_id, player1_id, player2_id, winner_id, currency, stake,
                    score_p1, score_p2, seed, status, status_reason, created_at, ended_at,
                    competition_instance_id
             FROM matches_history
             WHERE player2_id = $1 AND player1_id <> $1
               AND (created_at, id) < ($2::timestamptz, $3::text)
             ORDER BY created_at DESC, id DESC
             LIMIT $4
           )
         ) AS combined
         ORDER BY created_at DESC, id DESC
         LIMIT $4`,
        [userId, decodedCursor.ts.toISOString(), decodedCursor.id, fetchLimit],
      )
    : await pool.query<HistorySummaryRow>(
        `SELECT * FROM (
           (
             SELECT id, game_id, player1_id, player2_id, winner_id, currency, stake,
                    score_p1, score_p2, seed, status, status_reason, created_at, ended_at,
                    competition_instance_id
             FROM matches_history
             WHERE player1_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT $2
           )
           UNION ALL
           (
             SELECT id, game_id, player1_id, player2_id, winner_id, currency, stake,
                    score_p1, score_p2, seed, status, status_reason, created_at, ended_at,
                    competition_instance_id
             FROM matches_history
             WHERE player2_id = $1 AND player1_id <> $1
             ORDER BY created_at DESC, id DESC
             LIMIT $2
           )
         ) AS combined
         ORDER BY created_at DESC, id DESC
         LIMIT $2`,
        [userId, fetchLimit],
      );

  const hasMore = queryResult.rows.length > limit;
  const pageRows = hasMore ? queryResult.rows.slice(0, limit) : queryResult.rows;

  const opponentIds = [...new Set(pageRows.map((m) => (m.player1_id === userId ? m.player2_id : m.player1_id)))];
  const matchIds = pageRows.map((m) => m.id);
  const [opponentRows, ratingEventRows] = await Promise.all([
    opponentIds.length
      ? db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, opponentIds))
      : Promise.resolve([]),
    matchIds.length
      ? pool.query<{ match_id: string; rating_before: number; rating_after: number; rating_delta: number }>(
          `SELECT match_id, rating_before, rating_after, rating_delta
           FROM player_rating_events
           WHERE user_id = $1 AND match_id = ANY($2::text[])`,
          [userId, matchIds],
        )
      : Promise.resolve({ rows: [] }),
  ]);
  const opponentById = new Map(opponentRows.map((u) => [u.id, u.username]));
  const ratingChangeByMatchId = new Map(
    ratingEventRows.rows.map((r) => [
      r.match_id,
      {
        before: Number(r.rating_before),
        after: Number(r.rating_after),
        delta: Number(r.rating_delta),
      },
    ]),
  );

  const matches: MatchHistoryItem[] = pageRows.map((m) => {
    const isP1 = m.player1_id === userId;
    const opponentId = isP1 ? m.player2_id : m.player1_id;
    const scoreSource = m.competition_instance_id ? "tournament-history" : "history";
    const userScore = displayGameScore(m.game_id, Number(isP1 ? m.score_p1 : m.score_p2), scoreSource);
    const opponentScore = displayGameScore(m.game_id, Number(isP1 ? m.score_p2 : m.score_p1), scoreSource);
    const stake = Number(m.stake);

    let outcome: MatchOutcome = "draw";
    if (m.status === "ABORTED" || m.status === "VOIDED" || m.status === "INTERRUPTED") {
      outcome = "void";
    } else if (m.winner_id === userId) {
      outcome = "win";
    } else if (m.winner_id) {
      outcome = "loss";
    }

    let coinsOutcome: number | null = null;
    if (m.currency === "COINS" && !m.competition_instance_id) {
      if (stake === 0 || outcome === "draw" || outcome === "void") {
        coinsOutcome = 0;
      } else if (outcome === "win") {
        coinsOutcome = stake;
      } else {
        coinsOutcome = -stake;
      }
    }

    const createdAtIso =
      m.created_at instanceof Date ? m.created_at.toISOString() : new Date(m.created_at).toISOString();
    const endedAtIso = m.ended_at
      ? m.ended_at instanceof Date
        ? m.ended_at.toISOString()
        : new Date(m.ended_at).toISOString()
      : null;

    return {
      id: m.id,
      gameId: m.game_id,
      opponentUsername: opponentById.get(opponentId) ?? fallbackDisplayName(opponentId, "Opponent"),
      outcome,
      currency: m.currency,
      stake,
      userScore,
      opponentScore,
      seed: Number(m.seed),
      status: m.status,
      createdAt: createdAtIso,
      endedAt: endedAtIso,
      competitionInstanceId: m.competition_instance_id ?? null,
      coinsOutcome,
      ratingChange: ratingChangeByMatchId.get(m.id) ?? null,
    };
  });

  const lastRow = pageRows.at(-1);
  const nextCursor = hasMore && lastRow ? encodeHistoryCursor(lastRow.created_at, lastRow.id) : null;

  const payload: MatchHistoryResponse = {
    matches,
    pagination: {
      limit,
      hasMore,
      nextCursor,
    },
  };

  res.json(payload);
});

// Participant-only match lookup (live memory first, then matches_history DB).
// Unknown matchId and non-participant both return 404 with identical JSON bodies
// so a third party cannot determine whether a match exists.
matchesRouter.get("/:id", attachSession, matchLookupLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.sessionRestricted) {
    res.status(403).json({ error: "Account suspended or banned." });
    return;
  }

  const viewerId = resolveMatchViewerId(req);
  if (!viewerId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const matchId = String(req.params.id ?? "").trim();
  if (!matchId || matchId.length > 128) {
    res.status(404).json(MATCH_NOT_FOUND_BODY);
    return;
  }

  // 1. Live in-memory match lookup first
  const live = getLiveMatchForParticipant(matchId, viewerId);
  if (live) {
    res.json({ match: live });
    return;
  }

  // 2. Durable DB fallback for finished (or persisted) matches (exclude heavy JSONB input logs)
  const record = await db.query.matchesHistory.findFirst({
    where: eq(matchesHistory.id, matchId),
    columns: {
      inputLogP1: false,
      inputLogP2: false,
    },
  });

  if (!record || (record.player1Id !== viewerId && record.player2Id !== viewerId)) {
    res.status(404).json(MATCH_NOT_FOUND_BODY);
    return;
  }

  const isP1 = record.player1Id === viewerId;
  const opponentId = isP1 ? record.player2Id : record.player1Id;
  const registeredIds = [viewerId, opponentId].filter((id) => !id.startsWith("guest_"));
  const userRows = registeredIds.length
    ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, registeredIds))
    : [];
  const usernameById = new Map(userRows.map((u) => [u.id, u.username]));

  const yourUsername = usernameById.get(viewerId) ?? fallbackDisplayName(viewerId, "Player");
  const opponentUsername = usernameById.get(opponentId) ?? fallbackDisplayName(opponentId, "Opponent");

  const isResolved = record.status !== "ACTIVE" && record.status !== "CREATED";
  let result: MatchLookupResponse["result"] = null;
  if (isResolved) {
    let outcome: MatchOutcome = "draw";
    if (record.status === "VOIDED" || record.status === "INTERRUPTED" || record.status === "ABORTED") {
      outcome = "void";
    } else if (record.winnerId === viewerId) {
      outcome = "win";
    } else if (record.winnerId) {
      outcome = "loss";
    }
    const scoreSource = record.competitionInstanceId ? "tournament-history" : "history";
    result = {
      outcome,
      yourScore: displayGameScore(record.gameId, isP1 ? record.scoreP1 : record.scoreP2, scoreSource),
      opponentScore: displayGameScore(record.gameId, isP1 ? record.scoreP2 : record.scoreP1, scoreSource),
      winnerId: record.winnerId ?? null,
      statusReason: record.statusReason ?? null,
    };
  }

  const response: MatchLookupResponse = {
    matchId: record.id,
    gameId: record.gameId,
    seed: record.seed,
    currency: record.currency as "COINS",
    stake: record.stake,
    status: record.status,
    yourUsername,
    opponentUsername,
    startedAt: record.startedAt ? record.startedAt.toISOString() : record.createdAt.toISOString(),
    endedAt: record.endedAt ? record.endedAt.toISOString() : null,
    result,
    turnMatchState: null,
  };

  res.json({ match: response });
});

// Brick Breaker retains the client score submission and watchdog contract exercised here.
// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import type {
  LeaderboardResponse,
  MatchHistoryResponse,
  MatchResolvedPayload,
  PlayerGameRatingHistoryResponse,
  PlayerRatingsResponse,
} from "@derasarium/shared";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signSessionToken } from "../packages/server/src/auth/jwt";
import { corsOptions } from "../packages/server/src/config/cors";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { usersRouter } from "../packages/server/src/routes/users";
import { leaderboardsRouter } from "../packages/server/src/routes/leaderboards";
import { penaltyTournamentScore } from "../packages/server/src/games/playerScores";
import { matchesRouter } from "../packages/server/src/routes/matches";
import { applyMatchRatingInTransaction } from "../packages/server/src/ratings/ratingService";
import {
  clearAllActiveMatchTimers,
  createMatch,
  createMatchForQueue,
  submitScore,
  triggerNoShowAbort,
} from "../packages/server/src/matchmaking/matches";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";
import { TournamentService } from "../packages/server/src/competitions/tournamentService";

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

interface MockSocketRecord {
  socket: MatchmakingSocket;
  events: Array<{ event: string; payload: any }>;
}

function createMockSocket(userId: string, username: string, isGuest = false): MockSocketRecord {
  const events: Array<{ event: string; payload: any }> = [];
  const socket = {
    id: `sock_${randomUUID()}`,
    connected: true,
    data: {
      userId,
      username,
      isGuest,
      readyAck: false,
    },
    emit(event: string, payload?: any) {
      events.push({ event, payload });
      return true;
    },
  } as unknown as MatchmakingSocket;
  return { socket, events };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return predicate();
}

async function seedUser(id: string, username: string, pwHash: string, status = "active"): Promise<void> {
  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, status, is_email_verified)
     VALUES ($1, $2, $3, $4, $5, true)`,
    [id, username, `${username}@example.test`, pwHash, status],
  );
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const app = express();
  app.use(httpSecurity, cors(corsOptions), cookieParser(), express.json());
  app.use("/api/users", usersRouter);
  app.use("/api/leaderboards", leaderboardsRouter);
  app.use("/api/matches", matchesRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;

  try {
    const suffix = randomUUID().slice(0, 8);
    const aliceId = `rat_alice_${suffix}`;
    const bobId = `rat_bob_${suffix}`;
    const charlieId = `rat_charlie_${suffix}`;
    const suspendedId = `rat_susp_${suffix}`;
    const unratedId = `rat_unrated_${suffix}`;
    const guestId = `guest_${randomUUID().slice(0, 12)}`;

    const pwHash = await hashPassword("RatingTestPass123!");
    await seedUser(aliceId, `alice_${suffix}`, pwHash);
    await seedUser(bobId, `bob_${suffix}`, pwHash);
    await seedUser(charlieId, `charlie_${suffix}`, pwHash);
    await seedUser(suspendedId, `susp_${suffix}`, pwHash, "suspended");
    await seedUser(unratedId, `unrated_${suffix}`, pwHash);

    // ----------------------------------------------------------------------
    // 1. Casual PvP match updates ratings + emits ratingChange in matchResolved
    // ----------------------------------------------------------------------
    const sAlice1 = createMockSocket(aliceId, `alice_${suffix}`);
    const sBob1 = createMockSocket(bobId, `bob_${suffix}`);
    const pvpCreated = await createMatchForQueue(
      "brick-breaker",
      { socket: sAlice1.socket, userId: aliceId, username: `alice_${suffix}`, currency: "COINS", stake: 0 },
      { socket: sBob1.socket, userId: bobId, username: `bob_${suffix}`, currency: "COINS", stake: 0 },
      1001,
    );
    check("Casual PvP match created via createMatchForQueue", Boolean(pvpCreated.matchId));

    const pvpMatchId = pvpCreated.matchId!;
    submitScore(sAlice1.socket, { matchId: pvpMatchId, score: 1500, reason: "game_over" });
    submitScore(sBob1.socket, { matchId: pvpMatchId, score: 900, reason: "game_over" });

    const resolvedReceived = await waitFor(
      () =>
        sAlice1.events.some((e) => e.event === "matchResolved") &&
        sBob1.events.some((e) => e.event === "matchResolved"),
    );
    const aliceResolved = sAlice1.events.find((e) => e.event === "matchResolved")?.payload as MatchResolvedPayload | undefined;
    const bobResolved = sBob1.events.find((e) => e.event === "matchResolved")?.payload as MatchResolvedPayload | undefined;

    check(
      "Casual PvP matchResolved includes personalized ratingChange for both players",
      resolvedReceived &&
        Boolean(aliceResolved?.ratingChange) &&
        Boolean(bobResolved?.ratingChange) &&
        aliceResolved!.ratingChange!.delta > 0 &&
        bobResolved!.ratingChange!.delta === -aliceResolved!.ratingChange!.delta &&
        aliceResolved!.ratingChange!.source === "CASUAL_PVP" &&
        aliceResolved!.ratingChange!.gameId === "brick-breaker",
      `aliceRC=${JSON.stringify(aliceResolved?.ratingChange)}, bobRC=${JSON.stringify(bobResolved?.ratingChange)}`,
    );

    const pgrRows1 = (
      await pool.query(
        `SELECT user_id, game_id, rating, rating_deviation, peak_rating, games_played, wins, losses, draws, current_streak, best_streak
         FROM player_game_ratings WHERE game_id = 'brick-breaker' ORDER BY rating DESC`,
      )
    ).rows;
    const eventRows1 = (
      await pool.query(
        `SELECT match_id, user_id, opponent_id, source, outcome, rating_before, rating_after, rating_delta
         FROM player_rating_events WHERE match_id = $1`,
        [pvpMatchId],
      )
    ).rows;

    check(
      "Casual PvP match persists 2 player_game_ratings rows and 2 CASUAL_PVP player_rating_events rows",
      pgrRows1.length === 2 &&
        eventRows1.length === 2 &&
        eventRows1.every((r) => r.source === "CASUAL_PVP") &&
        pgrRows1[0].user_id === aliceId &&
        Number(pgrRows1[0].rating) > 1200 &&
        Number(pgrRows1[0].wins) === 1 &&
        Number(pgrRows1[1].user_id === bobId) &&
        Number(pgrRows1[1].rating) < 1200 &&
        Number(pgrRows1[1].losses) === 1,
      `pgr=${pgrRows1.length}, events=${eventRows1.length}`,
    );

    // ----------------------------------------------------------------------
    // 2. Idempotency: re-applying the same matchId is a strict no-op
    // ----------------------------------------------------------------------
    const aliceRatingBeforeDup = pgrRows1[0]?.rating ?? 1200;
    const clientIdem = await pool.connect();
    try {
      await clientIdem.query("BEGIN");
      await applyMatchRatingInTransaction(clientIdem, {
        matchId: pvpMatchId,
        gameId: "brick-breaker",
        player1Id: aliceId,
        player2Id: bobId,
        outcome: "p1_win",
        source: "CASUAL_PVP",
      });
      await clientIdem.query("COMMIT");
    } finally {
      clientIdem.release();
    }
    const aliceAfterDup = (
      await pool.query(`SELECT rating, games_played FROM player_game_ratings WHERE user_id = $1 AND game_id = 'brick-breaker'`, [aliceId])
    ).rows[0];
    const eventsAfterDup = (
      await pool.query(`SELECT COUNT(*)::int AS cnt FROM player_rating_events WHERE match_id = $1`, [pvpMatchId])
    ).rows[0];

    check(
      "Idempotency: re-invoking applyMatchRatingInTransaction for same matchId leaves rating & event count unchanged",
      aliceAfterDup &&
        Number(aliceAfterDup.rating) === Number(aliceRatingBeforeDup) &&
        Number(aliceAfterDup.games_played) === 1 &&
        Number(eventsAfterDup.cnt) === 2,
      `afterDup=${JSON.stringify(aliceAfterDup)}, cnt=${eventsAfterDup?.cnt}`,
    );

    // ----------------------------------------------------------------------
    // 3. Per-game isolation: rating a match on neon-snake doesn't touch brick-breaker
    // ----------------------------------------------------------------------
    const hopperMatchId = `m_hopper_${randomUUID()}`;
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, winner_id, currency, stake, seed, score_p1, score_p2, status, ended_at)
       VALUES ($1, 'neon-snake', $2, $3, $3, 'COINS', 0, 2002, 400, 900, 'COMPLETED', now())`,
      [hopperMatchId, aliceId, bobId],
    );
    const clientIso = await pool.connect();
    try {
      await clientIso.query("BEGIN");
      await applyMatchRatingInTransaction(clientIso, {
        matchId: hopperMatchId,
        gameId: "neon-snake",
        player1Id: aliceId,
        player2Id: bobId,
        outcome: "p2_win",
        source: "CASUAL_PVP",
      });
      await clientIso.query("COMMIT");
    } finally {
      clientIso.release();
    }

    const aliceSpaceAfterHopper = (
      await pool.query(`SELECT rating, games_played FROM player_game_ratings WHERE user_id = $1 AND game_id = 'brick-breaker'`, [aliceId])
    ).rows[0];
    const aliceHopper = (
      await pool.query(`SELECT rating, games_played, losses FROM player_game_ratings WHERE user_id = $1 AND game_id = 'neon-snake'`, [aliceId])
    ).rows[0];

    check(
      "Per-game isolation: neon-snake match updates neon-snake rating without mutating brick-breaker",
      aliceSpaceAfterHopper &&
        Number(aliceSpaceAfterHopper.rating) === Number(aliceRatingBeforeDup) &&
        Number(aliceSpaceAfterHopper.games_played) === 1 &&
        aliceHopper &&
        Number(aliceHopper.rating) < 1200 &&
        Number(aliceHopper.losses) === 1,
      `space=${JSON.stringify(aliceSpaceAfterHopper)}, hopper=${JSON.stringify(aliceHopper)}`,
    );

    // ----------------------------------------------------------------------
    // 4. Unrated exclusions: Friend match, Guest match, Aborted match, Unknown gameId
    // ----------------------------------------------------------------------
    // 4a. Friend match (mode = "Friend")
    const sAliceFriend = createMockSocket(aliceId, `alice_${suffix}`);
    const sBobFriend = createMockSocket(bobId, `bob_${suffix}`);
    const friendMatchId = await createMatch(
      "brick-breaker",
      { socket: sAliceFriend.socket, userId: aliceId, username: `alice_${suffix}`, currency: "COINS", stake: 0 },
      { socket: sBobFriend.socket, userId: bobId, username: `bob_${suffix}`, currency: "COINS", stake: 0 },
      3003,
      undefined,
      "Friend",
    );
    submitScore(sAliceFriend.socket, { matchId: friendMatchId!, score: 2000, reason: "game_over" });
    submitScore(sBobFriend.socket, { matchId: friendMatchId!, score: 100, reason: "game_over" });
    await waitFor(() => sAliceFriend.events.some((e) => e.event === "matchResolved"));
    const friendResolved = sAliceFriend.events.find((e) => e.event === "matchResolved")?.payload as MatchResolvedPayload | undefined;
    const friendEvents = (await pool.query(`SELECT COUNT(*)::int AS cnt FROM player_rating_events WHERE match_id = $1`, [friendMatchId])).rows[0];

    check(
      "Friend invite match (mode='Friend') is strictly unrated (0 events, no ratingChange)",
      Boolean(friendResolved) && !friendResolved?.ratingChange && Number(friendEvents.cnt) === 0,
      `rc=${JSON.stringify(friendResolved?.ratingChange)}, cnt=${friendEvents?.cnt}`,
    );

    // 4b. Guest match
    const sAliceGuest = createMockSocket(aliceId, `alice_${suffix}`);
    const sGuest = createMockSocket(guestId, "GuestPlayer", true);
    const guestCreated = await createMatchForQueue(
      "brick-breaker",
      { socket: sAliceGuest.socket, userId: aliceId, username: `alice_${suffix}`, currency: "COINS", stake: 0 },
      { socket: sGuest.socket, userId: guestId, username: "GuestPlayer", currency: "COINS", stake: 0 },
      4004,
    );
    submitScore(sAliceGuest.socket, { matchId: guestCreated.matchId!, score: 1800, reason: "game_over" });
    submitScore(sGuest.socket, { matchId: guestCreated.matchId!, score: 300, reason: "game_over" });
    await waitFor(() => sAliceGuest.events.some((e) => e.event === "matchResolved"));
    const guestResolved = sAliceGuest.events.find((e) => e.event === "matchResolved")?.payload as MatchResolvedPayload | undefined;
    const guestEvents = (await pool.query(`SELECT COUNT(*)::int AS cnt FROM player_rating_events WHERE match_id = $1`, [guestCreated.matchId])).rows[0];

    check(
      "Guest PvP match is strictly unrated for both guest and registered opponent",
      Boolean(guestResolved) && !guestResolved?.ratingChange && Number(guestEvents.cnt) === 0,
      `rc=${JSON.stringify(guestResolved?.ratingChange)}, cnt=${guestEvents?.cnt}`,
    );

    // 4c. Aborted match
    const sAliceAbort = createMockSocket(aliceId, `alice_${suffix}`);
    const sBobAbort = createMockSocket(bobId, `bob_${suffix}`);
    (sAliceAbort.socket.data as any).readyAck = true;
    (sBobAbort.socket.data as any).readyAck = true;
    const abortCreated = await createMatchForQueue(
      "brick-breaker",
      { socket: sAliceAbort.socket, userId: aliceId, username: `alice_${suffix}`, currency: "COINS", stake: 0 },
      { socket: sBobAbort.socket, userId: bobId, username: `bob_${suffix}`, currency: "COINS", stake: 0 },
      5005,
    );
    await triggerNoShowAbort(abortCreated.matchId!);
    const abortEvents = (await pool.query(`SELECT COUNT(*)::int AS cnt FROM player_rating_events WHERE match_id = $1`, [abortCreated.matchId])).rows[0];
    check("Aborted match creates zero rating events", Number(abortEvents.cnt) === 0);

    // 4d. Unknown gameId (legacy 'neon-runner')
    const unknownMatchId = `m_unk_${randomUUID()}`;
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, winner_id, currency, stake, seed, status)
       VALUES ($1, 'neon-runner', $2, $3, $2, 'COINS', 0, 6006, 'COMPLETED')`,
      [unknownMatchId, aliceId, bobId],
    );
    const clientUnk = await pool.connect();
    let unkResult: unknown = "unset";
    try {
      await clientUnk.query("BEGIN");
      unkResult = await applyMatchRatingInTransaction(clientUnk, {
        matchId: unknownMatchId,
        gameId: "neon-runner",
        player1Id: aliceId,
        player2Id: bobId,
        outcome: "p1_win",
        source: "CASUAL_PVP",
      });
      await clientUnk.query("COMMIT");
    } finally {
      clientUnk.release();
    }
    const unkEvents = (await pool.query(`SELECT COUNT(*)::int AS cnt FROM player_rating_events WHERE match_id = $1`, [unknownMatchId])).rows[0];
    check("Unknown gameId ('neon-runner') returns null and writes zero rating rows", unkResult === null && Number(unkEvents.cnt) === 0);

    // ----------------------------------------------------------------------
    // 5. Tournament bracket settlement applies 1.25x TOURNAMENT rating atomically
    // ----------------------------------------------------------------------
    // Set up a 2-player Coins knockout tournament on stack-tower via TournamentService.applyDecision
    const tmplId = `tmpl_rat_${suffix}`;
    const instId = `inst_rat_${suffix}`;
    const bmId = `bm_rat_${suffix}`;
    const tMatchId = `m_tourn_${suffix}`;
    const tRunId = `run_tourn_${suffix}`;
    await pool.query(
      `INSERT INTO competition_templates (id, game_id, title, format, participant_capacity, currency, entry_fee_minor, rules_version, skill_assessment_version, enabled, jurisdiction)
       VALUES ($1, 'stack-tower', 'Rating Cup', 'TOURNAMENT_BRACKET', 2, 'COINS', 0, '1.0', '1.0', true, 'GE')`,
      [tmplId],
    );
    await pool.query(
      `INSERT INTO competition_instances (id, template_id, game_id, format, participant_capacity, currency, entry_fee_minor, rules_version, skill_assessment_version, jurisdiction, status, current_participants)
       VALUES ($1, $2, 'stack-tower', 'TOURNAMENT_BRACKET', 2, 'COINS', 0, '1.0', '1.0', 'GE', 'ACTIVE', 2)`,
      [instId, tmplId],
    );
    await pool.query(
      `INSERT INTO competition_instance_prizes (id, instance_id, placement, amount_minor, currency) VALUES ($1, $2, 1, 0, 'COINS')`,
      [`ip_rat_${suffix}`, instId],
    );
    await pool.query(
      `INSERT INTO competition_participants (id, instance_id, user_id, seat_index, entry_fee_minor, status)
       VALUES ($1, $3, $4, 0, 0, 'REGISTERED'), ($2, $3, $5, 1, 0, 'REGISTERED')`,
      [`cp1_${suffix}`, `cp2_${suffix}`, instId, charlieId, bobId],
    );
    const terms = {
      capacity: 2,
      entryMinor: 0,
      prizeMinor: 0,
      configRevision: 1,
      config: { waitingMs: 300000, recoveryAttempts: 1 },
    };
    await pool.query(
      `INSERT INTO competition_tournaments (instance_id, terms, provenance, state, seed, seeded_order, seed_commitment)
       VALUES ($1, $2::jsonb, 'COINS', 'PLAYING', 'seed1', $3::jsonb, 'commit1')`,
      [instId, JSON.stringify(terms), JSON.stringify([charlieId, bobId])],
    );
    await pool.query(
      `INSERT INTO competition_bracket_matches (id, instance_id, round, position, player1_id, player2_id, state, attempt)
       VALUES ($1, $2, 1, 0, $3, $4, 'ACTIVE', 1)`,
      [bmId, instId, charlieId, bobId],
    );
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, currency, stake, seed, status, competition_instance_id)
       VALUES ($1, 'stack-tower', $2, $3, 'COINS', 0, 7007, 'ACTIVE', $4)`,
      [tMatchId, charlieId, bobId, instId],
    );
    await pool.query(
      `INSERT INTO competition_authority_runs (id, instance_id, match_id, game_id, version, seed, owner_id, lease_until, status, bracket_match_id, bracket_attempt)
       VALUES ($1, $2, $3, 'stack-tower', '1.0', 7007, 'test_owner', now() + interval '5 minutes', 'COMPLETED', $4, 1)`,
      [tRunId, instId, tMatchId, bmId],
    );
    const ts1 = `ts1_${suffix}`;
    const ts2 = `ts2_${suffix}`;
    const tr1 = `tr1_${suffix}`;
    const tr2 = `tr2_${suffix}`;
    await pool.query(
      `INSERT INTO competition_authority_sessions (id, run_id, user_id, status) VALUES ($1, $3, $4, 'COMPLETED'), ($2, $3, $5, 'COMPLETED')`,
      [ts1, ts2, tRunId, charlieId, bobId],
    );
    await pool.query(
      `INSERT INTO competition_authority_results (id, session_id, score, ticks, reason) VALUES ($1, $3, 950, 300, 'COMPLETED'), ($2, $4, 620, 300, 'COMPLETED')`,
      [tr1, tr2, ts1, ts2],
    );
    await pool.query(
      `INSERT INTO competition_authority_decisions (run_id, kind, winner_user_id, reason, result_ids) VALUES ($1, 'WIN', $2, 'HIGHER_SCORE', $3::jsonb)`,
      [tRunId, charlieId, JSON.stringify([tr1, tr2])],
    );

    const tournService = new TournamentService();
    await tournService.applyDecision(tRunId);

    const tournEvents = (
      await pool.query(
        `SELECT user_id, source, rating_delta, rating_after FROM player_rating_events WHERE match_id = $1 ORDER BY rating_delta DESC`,
        [tMatchId],
      )
    ).rows;
    const casualEqualDelta = Math.abs(Number(aliceResolved?.ratingChange?.delta ?? 0));
    const tournWinDelta = Number(tournEvents[0]?.rating_delta ?? 0);

    check(
      "Tournament bracket settlement applies TOURNAMENT (1.25x) rating atomically with larger delta than CASUAL_PVP",
      tournEvents.length === 2 &&
        tournEvents.every((r) => r.source === "TOURNAMENT") &&
        tournEvents[0].user_id === charlieId &&
        tournWinDelta > casualEqualDelta &&
        casualEqualDelta > 0,
      `tournEvents=${JSON.stringify(tournEvents)}, casualDelta=${casualEqualDelta}`,
    );

    // Seed a high rating for suspended user to verify leaderboard exclusion
    const suspMatchId = `m_susp_${randomUUID()}`;
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, winner_id, currency, stake, seed, score_p1, score_p2, status, ended_at)
       VALUES ($1, 'brick-breaker', $2, $3, $2, 'COINS', 0, 8008, 9999, 100, 'COMPLETED', now())`,
      [suspMatchId, suspendedId, charlieId],
    );
    await pool.query(
      `INSERT INTO player_game_ratings (user_id, game_id, rating, rating_deviation, peak_rating, games_played, wins, losses, draws)
       VALUES ($1, 'brick-breaker', 2400, 80, 2400, 15, 14, 1, 0)`,
      [suspendedId],
    );

    // ----------------------------------------------------------------------
    // 6. HTTP API Endpoints: /api/users/me/ratings, history, leaderboards, matches/history
    // ----------------------------------------------------------------------
    const aliceToken = signSessionToken({ sub: aliceId }, pwHash);
    const bobToken = signSessionToken({ sub: bobId }, pwHash);

    // 6a. Unauthenticated 401
    const unauthRatings = await fetch(`${base}/api/users/me/ratings`);
    const unauthHistory = await fetch(`${base}/api/users/me/ratings/brick-breaker/history`);
    check(
      "GET /api/users/me/ratings & history reject unauthenticated requests with 401",
      unauthRatings.status === 401 && unauthHistory.status === 401,
      `ratings=${unauthRatings.status}, history=${unauthHistory.status}`,
    );

    // 6b. Authenticated /api/users/me/ratings
    const aliceRatingsRes = await fetch(`${base}/api/users/me/ratings`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${aliceToken}` },
    });
    const aliceRatingsBody = (await aliceRatingsRes.json()) as PlayerRatingsResponse;
    check(
      "GET /api/users/me/ratings returns 200, Cache-Control: no-store, and accurate multi-game summary",
      aliceRatingsRes.status === 200 &&
        aliceRatingsRes.headers.get("cache-control") === "no-store" &&
        Boolean(aliceRatingsBody.ratings["brick-breaker"]) &&
        Boolean(aliceRatingsBody.ratings["neon-snake"]) &&
        aliceRatingsBody.summary.ratedGamesCount === 2 &&
        aliceRatingsBody.summary.totalRatedMatches === 2 &&
        aliceRatingsBody.summary.highestRatingGameId === "brick-breaker",
      `status=${aliceRatingsRes.status}, summary=${JSON.stringify(aliceRatingsBody.summary)}`,
    );

    // 6c. /api/users/me/ratings/:gameId/history validation & IDOR scope
    const badGameHistRes = await fetch(`${base}/api/users/me/ratings/not-a-real-game/history`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${aliceToken}` },
    });
    const aliceHistRes = await fetch(`${base}/api/users/me/ratings/brick-breaker/history?limit=10`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${aliceToken}` },
    });
    const aliceHistBody = (await aliceHistRes.json()) as PlayerGameRatingHistoryResponse;
    const bobHistRes = await fetch(`${base}/api/users/me/ratings/stack-tower/history?limit=10`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${bobToken}` },
    });
    const bobHistBody = (await bobHistRes.json()) as PlayerGameRatingHistoryResponse;

    check(
      "GET /api/users/me/ratings/:gameId/history validates gameId (400), sets no-store, and scopes events strictly to caller",
      badGameHistRes.status === 400 &&
        aliceHistRes.status === 200 &&
        aliceHistRes.headers.get("cache-control") === "no-store" &&
        aliceHistBody.events.length === 1 &&
        aliceHistBody.events[0].matchId === pvpMatchId &&
        aliceHistBody.events[0].outcome === "win" &&
        aliceHistBody.events[0].opponentUsername === `bob_${suffix}` &&
        bobHistRes.status === 200 &&
        bobHistBody.events.length === 1 &&
        bobHistBody.events[0].matchId === tMatchId &&
        bobHistBody.events[0].source === "TOURNAMENT" &&
        bobHistBody.events[0].outcome === "loss",
      `bad=${badGameHistRes.status}, aliceEv=${aliceHistBody.events?.length}, bobEv=${bobHistBody.events?.length}`,
    );

    // 6d. /api/leaderboards?gameId=brick-breaker&sort=rating
    const invalidSortRes = await fetch(`${base}/api/leaderboards?gameId=brick-breaker&sort=invalid_sort`);
    const lbRatingRes = await fetch(`${base}/api/leaderboards?gameId=brick-breaker&sort=rating&limit=10`);
    const lbRatingBody = (await lbRatingRes.json()) as LeaderboardResponse;
    const lbRaw = JSON.stringify(lbRatingBody);
    const lbScoreRes = await fetch(`${base}/api/leaderboards?gameId=brick-breaker&sort=score&limit=10`);
    const lbScoreBody = (await lbScoreRes.json()) as LeaderboardResponse;

    check(
      "GET /api/leaderboards validates sort (400), ranks active rated users by rating DESC, excludes suspended/unrated, no private fields",
      invalidSortRes.status === 400 &&
        lbRatingRes.status === 200 &&
        lbRatingRes.headers.get("cache-control") === "no-store" &&
        lbRatingBody.sort === "rating" &&
        lbRatingBody.entries.length === 2 &&
        lbRatingBody.entries[0].username === `alice_${suffix}` &&
        lbRatingBody.entries[1].username === `bob_${suffix}` &&
        (lbRatingBody.entries[0].rating ?? 0) > (lbRatingBody.entries[1].rating ?? 0) &&
        !lbRaw.includes(`susp_${suffix}`) &&
        !lbRaw.includes(`unrated_${suffix}`) &&
        !lbRaw.includes("@example.test") &&
        !lbRaw.includes(aliceId) &&
        lbScoreRes.status === 200 &&
        lbScoreBody.sort === "score" &&
        lbScoreBody.entries.length >= 1,
      `invalidSort=${invalidSortRes.status}, entries=${JSON.stringify(lbRatingBody.entries)}`,
    );

    // 6e. /api/matches/history attaches ratingChange for rated matches and null for unrated matches
    const mhRes = await fetch(`${base}/api/matches/history?limit=20`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${aliceToken}` },
    });
    const mhBody = (await mhRes.json()) as MatchHistoryResponse;
    const ratedHistRow = mhBody.matches?.find((m) => m.id === pvpMatchId);
    const friendHistRow = mhBody.matches?.find((m) => m.id === friendMatchId);
    const guestHistRow = mhBody.matches?.find((m) => m.id === guestCreated.matchId);

    check(
      "GET /api/matches/history attaches ratingChange on rated matches and null on unrated (Friend/Guest) matches",
      mhRes.status === 200 &&
        Boolean(ratedHistRow?.ratingChange) &&
        ratedHistRow!.ratingChange!.before === 1200 &&
        ratedHistRow!.ratingChange!.delta > 0 &&
        ratedHistRow!.ratingChange!.after === ratedHistRow!.ratingChange!.before + ratedHistRow!.ratingChange!.delta &&
        friendHistRow?.ratingChange === null &&
        guestHistRow?.ratingChange === null,
      `rated=${JSON.stringify(ratedHistRow?.ratingChange)}, friend=${JSON.stringify(friendHistRow?.ratingChange)}, guest=${JSON.stringify(guestHistRow?.ratingChange)}`,
    );

    // 6f. Mixed-game high scores retain the winning score source for each player.
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, winner_id, currency, stake, seed, score_p1, score_p2, status, ended_at)
       VALUES ($1, 'lexiduel', $2, $3, $2, 'COINS', 0, 8009, 5150000, 4180000, 'COMPLETED', now())`,
      [`m_lexi_${randomUUID()}`, aliceId, bobId],
    );
    await pool.query(
      `INSERT INTO matches_history (id, game_id, player1_id, player2_id, winner_id, currency, stake, seed, score_p1, score_p2, status, ended_at, competition_instance_id)
       VALUES ($1, 'penalty-clash', $2, $3, $2, 'COINS', 1, 8010, $4, $5, 'COMPLETED', now(), $6)`,
      [`m_penalty_${randomUUID()}`, aliceId, bobId, penaltyTournamentScore(3), penaltyTournamentScore(0), instId],
    );
    const penaltyScores = await (await fetch(`${base}/api/leaderboards?gameId=penalty-clash&sort=score`)).json() as LeaderboardResponse;
    check("Penalty Clash uses actual goals and excludes zero from high scores",
      penaltyScores.entries.some(e => e.username === `alice_${suffix}` && e.bestScore === 3) &&
      !penaltyScores.entries.some(e => e.username === `bob_${suffix}`),
      JSON.stringify(penaltyScores.entries));
    const lbMixedRes = await fetch(`${base}/api/leaderboards?sort=score&limit=10`);
    const lbMixedBody = (await lbMixedRes.json()) as LeaderboardResponse;
    const [first, second] = lbMixedBody.entries ?? [];
    check(
      "Mixed-game score leaderboard keeps receipt order and projects each score using its game",
      lbMixedRes.status === 200 && lbMixedBody.gameId === null &&
        first?.username === `alice_${suffix}` && first.gameId === "lexiduel" && first.bestScore === "Solved" &&
        second?.username === `bob_${suffix}` && second.gameId === "lexiduel" && second.bestScore === "Solved" &&
        lbMixedBody.entries.some(entry => entry.gameId !== "lexiduel" && typeof entry.bestScore === "number"),
      `status=${lbMixedRes.status}, entries=${JSON.stringify(lbMixedBody.entries)}`,
    );
  } finally {
    clearAllActiveMatchTimers();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanup();
  }

  console.log(`\nRatings DB Check: ${passed} PASS, ${failed} FAIL\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal error in ratings-db-check:", err);
  process.exit(1);
});

// Brick Breaker retains the client score submission and watchdog contract exercised here.
// Local PostgreSQL integration verification for Stage 2 match lookup & participant checks:
// T7  (3rd user GET /api/matches/:id -> 404 no data; 3rd user match:join -> rejected no data),
// T7b (unknown matchId -> 404 identical body to T7),
// T7c (unauthenticated request -> 401; forged/Bearer guest ticket -> 401),
// T13 (guest participant allowed on HTTP & socket; guest non-participant rejected),
// T17 (mid-game lookup hides opponent's submitted score; post-resolution returns result; live turn-based state),
// T18 (finished match removed from memory still fetchable by participants from DB, 404 for others).
// Runs ONLY through guarded scripts/run-regression.mjs against loopback *_test PostgreSQL.
import "./require-disposable-test-database.ts";
import { BLITZ_CHESS_AUTHORITY_VERSION as chessVersion } from "@derasarium/shared";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import express from "express";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { db, pool } from "../packages/server/src/db/client.ts";
import { matchesHistory, users } from "../packages/server/src/db/schema.ts";
import { SESSION_COOKIE_NAME, signGuestTicket, signSessionToken, verifyGuestTicket } from "../packages/server/src/auth/jwt.ts";
import { hashPassword } from "../packages/server/src/auth/password.ts";
import { attachMatchmaking, waitForMatchmakingStartup } from "../packages/server/src/matchmaking/index.ts";
import { createMatch, getActiveMatchesSummary } from "../packages/server/src/matchmaking/matches.ts";
import { matchesRouter } from "../packages/server/src/routes/matches.ts";
import type { MatchmakingSocket, MatchmakingSocketData } from "../packages/server/src/matchmaking/socketAuth.ts";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(predicate: () => boolean, timeoutMs = 4_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await sleep(20);
  }
  return predicate();
}

type TrackedClient = {
  userId: string;
  socket: ClientSocket;
  matched: Array<{ matchId: string; gameId: string; seed: number; submittedScore?: number; opponentUsername: string }>;
  matchResolved: Array<{ matchId: string; outcome: string }>;
  matchErrors: Array<{ matchId: string; code: string; message: string }>;
  turnStates: Array<{ matchId: string; yourSeat: string; activeTurn: string }>;
};

async function main() {
  const runPrefix = `pvp2_${randomUUID().slice(0, 8)}`;
  const passwordHash = await hashPassword("Stage2CheckPassword1!");
  const clients: TrackedClient[] = [];

  async function createUser(suffix: string): Promise<{ userId: string; username: string; token: string; cookie: string }> {
    const userId = `${runPrefix}_${suffix}`;
    const username = `${runPrefix}_${suffix}`.slice(0, 20);
    await db
      .insert(users)
      .values({
        id: userId,
        username,
        email: `${userId}@test.local`,
        passwordHash,
        isEmailVerified: true,
        status: "active",
      })
      .onConflictDoNothing();
    const token = signSessionToken({ sub: userId, sessionPurpose: "user" }, passwordHash);
    return { userId, username, token, cookie: `${SESSION_COOKIE_NAME}=${token}` };
  }

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use("/api/matches", matchesRouter);

  const httpServer = createServer(app);
  const ioServer = attachMatchmaking(httpServer);
  await waitForMatchmakingStartup();
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = (httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function connectSocket(auth: { token?: string; guestTicket?: string; observeOnly?: boolean; resumeControllerId?: string }, userId: string): Promise<TrackedClient> {
    const socket = ioClient(baseUrl, {
      transports: ["websocket"],
      reconnection: false,
      auth: { ...auth, chessVersion },
      extraHeaders: { origin: "http://127.0.0.1:5173" },
    });
    const tracked: TrackedClient = {
      userId,
      socket,
      matched: [],
      matchResolved: [],
      matchErrors: [],
      turnStates: [],
    };
    socket.on("matched", (p) => tracked.matched.push(p));
    socket.on("matchResolved", (p) => tracked.matchResolved.push(p));
    socket.on("match:error", (p) => tracked.matchErrors.push(p));
    socket.on("turn_match:state", (p) => tracked.turnStates.push(p));
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Socket connect timeout for ${userId}`)), 5_000);
      socket.once("connect", () => {
        clearTimeout(t);
        resolve();
      });
      socket.once("connect_error", (err) => {
        clearTimeout(t);
        reject(err);
      });
    });
    clients.push(tracked);
    return tracked;
  }

  async function fetchMatch(matchId: string, headers: Record<string, string> = {}) {
    const res = await fetch(`${baseUrl}/api/matches/${encodeURIComponent(matchId)}`, { headers });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      // non-JSON response (e.g. Express default 404 HTML on old code)
    }
    return { status: res.status, rawText, json };
  }

  try {
    const alice = await createUser("alice");
    const bob = await createUser("bob");
    const carol = await createUser("carol");

    const cAlice = await connectSocket({ token: alice.token }, alice.userId);
    const cBob = await connectSocket({ token: bob.token }, bob.userId);
    const cCarol = await connectSocket({ token: carol.token }, carol.userId);

    // Pair Alice and Bob into a real active arcade match ("brick-breaker")
    cAlice.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 0 });
    await sleep(60);
    cBob.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 0 });
    const matched = await waitUntil(() => cAlice.matched.length === 1 && cBob.matched.length === 1);
    const matchId = cAlice.matched[0]?.matchId ?? "";
    const matchSeed = cAlice.matched[0]?.seed;

    check("Setup: Alice and Bob paired into active brick-breaker match", matched && matchId.length > 0, `matchId=${matchId}`);

    // -----------------------------------------------------------------------
    // T7, T7b, T7c: Participant isolation, identical 404 body, unauth 401
    // -----------------------------------------------------------------------
    console.log("\nT7 / T7b / T7c: Participant isolation, identical 404, unauthenticated 401");
    {
      const thirdPartyHttp = await fetchMatch(matchId, { Cookie: carol.cookie });
      const unknownHttp = await fetchMatch(`${runPrefix}_does_not_exist`, { Cookie: carol.cookie });
      const unauthHttp = await fetchMatch(matchId);
      const forgedGuestHttp = await fetchMatch(matchId, { "X-Guest-Ticket": "not-a-valid-jwt" });

      const leaksMatchData =
        thirdPartyHttp.rawText.includes("brick-breaker") ||
        thirdPartyHttp.rawText.includes(alice.username) ||
        thirdPartyHttp.rawText.includes(bob.username) ||
        thirdPartyHttp.rawText.includes(String(matchSeed));

      check(
        "T7a: third user GET /api/matches/:id returns 404 with no match data",
        thirdPartyHttp.status === 404 && thirdPartyHttp.json?.error === "Match not found." && !leaksMatchData,
        `status=${thirdPartyHttp.status} body=${thirdPartyHttp.rawText.slice(0, 120)}`,
      );
      check(
        "T7b: unknown matchId returns 404 with byte-identical body to T7",
        unknownHttp.status === 404 && unknownHttp.rawText === thirdPartyHttp.rawText,
        `unknownStatus=${unknownHttp.status} unknownBody=${unknownHttp.rawText.slice(0, 80)} thirdBody=${thirdPartyHttp.rawText.slice(0, 80)}`,
      );
      check(
        "T7c: unauthenticated request returns 401; forged guest ticket returns 401",
        unauthHttp.status === 401 && forgedGuestHttp.status === 401,
        `unauth=${unauthHttp.status} forged=${forgedGuestHttp.status}`,
      );

      // Third user attempts socket match:join
      const carolMatchedBefore = cCarol.matched.length;
      const carolErrorsBefore = cCarol.matchErrors.length;
      (cCarol.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId });
      const gotMatchError = await waitUntil(() => cCarol.matchErrors.length > carolErrorsBefore, 1_000);
      await sleep(80);
      check(
        "T7d: third user socket match:join is rejected with match:error and receives no match data",
        gotMatchError && cCarol.matched.length === carolMatchedBefore,
        `errors=${cCarol.matchErrors.length} matched=${cCarol.matched.length}`,
      );

      // Participant Alice re-joining via match:join receives matched payload
      const aliceMatchedBefore = cAlice.matched.length;
      (cAlice.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId });
      const aliceRejoined = await waitUntil(() => cAlice.matched.length > aliceMatchedBefore, 1_000);
      check(
        "T7e: participant socket match:join re-emits matched payload with same matchId/seed",
        aliceRejoined &&
          cAlice.matched[cAlice.matched.length - 1]?.matchId === matchId &&
          cAlice.matched[cAlice.matched.length - 1]?.seed === matchSeed,
        `rejoined=${aliceRejoined}`,
      );
    }

    // -----------------------------------------------------------------------
    // T17: Mid-game score secrecy & post-resolution DB result + T18 DB fallback
    // -----------------------------------------------------------------------
    console.log("\nT17 & T18: Mid-game score secrecy, post-resolution result, and finished DB lookup");
    {
      // Alice submits score 777; Bob has NOT submitted yet
      cAlice.socket.emit("submitScore", { matchId, score: 777, reason: "collision" });
      await sleep(120);

      const bobMidGame = await fetchMatch(matchId, { Cookie: bob.cookie });
      const leaksAliceScore = bobMidGame.rawText.includes("777") || bobMidGame.rawText.includes("opponentScore");
      check(
        "T17a: participant mid-game GET /api/matches/:id returns 200 ACTIVE and hides opponent's submitted score",
        bobMidGame.status === 200 &&
          bobMidGame.json?.match?.matchId === matchId &&
          bobMidGame.json?.match?.gameId === "brick-breaker" &&
          bobMidGame.json?.match?.seed === matchSeed &&
          bobMidGame.json?.match?.opponentUsername === alice.username &&
          bobMidGame.json?.match?.status === "ACTIVE" &&
          bobMidGame.json?.match?.result === null &&
          !leaksAliceScore,
        `status=${bobMidGame.status} body=${bobMidGame.rawText.slice(0, 200)}`,
      );

      // An already submitted player rejoins by ID without submitting twice.
      cAlice.socket.io.engine.close();
      const waiting = await connectSocket({ token: alice.token }, alice.userId);
      waiting.socket.emit("match:join", { matchId });
      check("Submitted player can restore while awaiting the opponent",
        await waitUntil(() => waiting.matched.some(match => match.matchId === matchId && match.submittedScore === 777)));
      cBob.socket.emit("match:join", { matchId });
      check("Opponent cannot see accepted score on rejoin", await waitUntil(() => cBob.matched.length > 1) &&
        cBob.matched.every(match => match.submittedScore === undefined));
      // Bob submits score 333 -> match resolves and leaves in-memory `matches`
      cBob.socket.emit("submitScore", { matchId, score: 333, reason: "collision" });
      const resolvedBoth = await waitUntil(() => waiting.matchResolved.length === 1 && cBob.matchResolved.length === 1);
      const stillInMemory = getActiveMatchesSummary().some((m) => m.matchId === matchId);

      check(
        "T17b: match resolves and is removed from live memory",
        resolvedBoth && !stillInMemory,
        `resolved=${resolvedBoth} inMemory=${stillInMemory}`,
      );

      const aliceFinished = await fetchMatch(matchId, { Cookie: alice.cookie });
      const bobFinished = await fetchMatch(matchId, { Cookie: bob.cookie });
      const carolFinished = await fetchMatch(matchId, { Cookie: carol.cookie });
      const unknownAfter = await fetchMatch(`${runPrefix}_still_missing`, { Cookie: carol.cookie });

      check(
        "T18a: finished match (not in memory) is fetchable by Alice from DB with win result",
        aliceFinished.status === 200 &&
          aliceFinished.json?.match?.status === "COMPLETED" &&
          aliceFinished.json?.match?.result?.outcome === "win" &&
          aliceFinished.json?.match?.result?.yourScore === 777 &&
          aliceFinished.json?.match?.result?.opponentScore === 333,
        `status=${aliceFinished.status} result=${JSON.stringify(aliceFinished.json?.match?.result)}`,
      );
      check(
        "T18b: finished match (not in memory) is fetchable by Bob from DB with loss result",
        bobFinished.status === 200 &&
          bobFinished.json?.match?.status === "COMPLETED" &&
          bobFinished.json?.match?.result?.outcome === "loss" &&
          bobFinished.json?.match?.result?.yourScore === 333 &&
          bobFinished.json?.match?.result?.opponentScore === 777,
        `status=${bobFinished.status} result=${JSON.stringify(bobFinished.json?.match?.result)}`,
      );
      check(
        "T18c: finished match remains 404 with identical body for non-participant Carol",
        carolFinished.status === 404 && carolFinished.rawText === unknownAfter.rawText,
        `status=${carolFinished.status} body=${carolFinished.rawText.slice(0, 80)}`,
      );
    }

    // -----------------------------------------------------------------------
    // T17c: Live turn-based PvP match ("blitz-chess") returns turnMatchState
    // -----------------------------------------------------------------------
    console.log("\nT17c: Live turn-based match lookup returns personalized turnMatchState without resetting clocks");
    {
      const p1 = await createUser("chess1");
      const p2 = await createUser("chess2");
      const c1 = await connectSocket({ token: p1.token }, p1.userId);
      const c2 = await connectSocket({ token: p2.token }, p2.userId);

      c1.socket.emit("joinQueue", { gameId: "blitz-chess", currency: "COINS", stake: 0 });
      await sleep(60);
      c2.socket.emit("joinQueue", { gameId: "blitz-chess", currency: "COINS", stake: 0 });
      const chessMatched = await waitUntil(() => c1.matched.length === 1 && c2.matched.length === 1);
      const chessMatchId = c1.matched[0]?.matchId ?? "";

      const p1Lookup = await fetchMatch(chessMatchId, { Cookie: p1.cookie });
      const p2Lookup = await fetchMatch(chessMatchId, { Cookie: p2.cookie });
      check(
        "T17c: live blitz-chess GET /api/matches/:id returns personalized turnMatchState (p1/p2)",
        chessMatched &&
          p1Lookup.status === 200 &&
          p1Lookup.json?.match?.turnMatchState?.yourSeat === "p1" &&
          p2Lookup.status === 200 &&
          p2Lookup.json?.match?.turnMatchState?.yourSeat === "p2",
        `p1Seat=${p1Lookup.json?.match?.turnMatchState?.yourSeat} p2Seat=${p2Lookup.json?.match?.turnMatchState?.yourSeat}`,
      );

      // Rejoin via match:join on turn-based game emits matched + turn_match:state
      const turnStatesBefore = c1.turnStates.length;
      (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId: chessMatchId });
      const gotTurnState = await waitUntil(() => c1.turnStates.length > turnStatesBefore, 1_000);
      check(
        "T17d: turn-based participant match:join emits turn_match:state",
        gotTurnState && c1.turnStates[c1.turnStates.length - 1]?.matchId === chessMatchId,
        `gotTurnState=${gotTurnState}`,
      );

      // A passive homepage in another tab must never take the board.
      const replaced: string[] = [];
      c1.socket.on("match:replaced", ({ matchId }) => replaced.push(matchId));
      const observer = await connectSocket({ token: p1.token, observeOnly: true }, p1.userId);
      // Fence the connection callback with a participant lookup on the same socket.
      observer.socket.emit("match:join", { matchId: "missing" });
      await waitUntil(() => observer.matchErrors.length > 0);
      check("Passive authenticated tab leaves the board alone", observer.matchErrors.length === 1 &&
        !observer.matched.length && !observer.turnStates.length && !replaced.length);

      const device = await connectSocket({ token: p1.token }, p1.userId);
      device.socket.emit("match:join", { matchId: chessMatchId });
      check("Second device receives the same board and notifies the previous controller once",
        await waitUntil(() => device.turnStates.length > 0 && replaced.length > 0) &&
        device.turnStates[0]?.yourSeat === c1.turnStates[0]?.yourSeat && replaced.length === 1 && replaced[0] === chessMatchId);
      c1.socket.emit("turn_match:resign", { matchId: chessMatchId });
      await sleep(150);
      check("Replaced socket cannot resign for the new device",
        (await fetchMatch(chessMatchId, { Cookie: p1.cookie })).json?.match?.status === "ACTIVE");
      device.socket.emit("visibilityHidden", { matchId: chessMatchId });
      // Transport loss on both sides followed by fresh transports (network
      // change / refresh). The live runtime, seat and seed must survive.
      const priorController = device.socket.id!;
      const secondController = c2.socket.id!;
      device.socket.io.engine.close();
      c2.socket.io.engine.close();
      const [first, second] = await Promise.all([
        connectSocket({ token: p1.token }, p1.userId),
        connectSocket({ token: p2.token, resumeControllerId: secondController }, p2.userId),
      ]);
      first.socket.emit("match:join", { matchId: chessMatchId });
      second.socket.emit("match:join", { matchId: chessMatchId });
      check("Simultaneous transport loss restores both seats and original seed",
        await waitUntil(() => first.turnStates.length > 0 && second.turnStates.length > 0) &&
        [first, second].every((client, i) => client.matched[0]?.matchId === chessMatchId &&
          client.matched[0]?.seed === c1.matched[0]?.seed && client.turnStates[0]?.yourSeat === [c1,c2][i].turnStates[0]?.yourSeat));
      const retry = await connectSocket({ token: p1.token, resumeControllerId: priorController }, p1.userId);
      const notices: string[] = [];
      retry.socket.on("match:replaced", p => notices.push(p.matchId));
      retry.socket.emit("match:join", { matchId: chessMatchId });
      check("Offline retry cannot displace the newer device", await waitUntil(() => notices.includes(chessMatchId), 1000) &&
        retry.matched.length === 0 && retry.turnStates.length === 0);
      first.socket.emit("turn_match:resign", { matchId: chessMatchId });
      check("Resignation after recovery settles exactly once for both controllers",
        await waitUntil(() => first.matchResolved.length > 0 && second.matchResolved.length > 0) &&
        first.matchResolved.length === 1 && first.matchResolved[0].outcome === "loss" &&
        second.matchResolved.length === 1 && second.matchResolved[0].outcome === "win");
    }

    // -----------------------------------------------------------------------
    // T13: Guest participant allowed (HTTP + socket); guest non-participant rejected
    // -----------------------------------------------------------------------
    console.log("\nT13: Guest participant allowed; guest non-participant rejected");
    {
      const host = await createUser("host");
      const guestTicket1 = signGuestTicket();
      const guestId1 = verifyGuestTicket(guestTicket1)!;
      const guestTicket2 = signGuestTicket();
      const guestId2 = verifyGuestTicket(guestTicket2)!;

      const cHost = await connectSocket({ token: host.token }, host.userId);
      const cGuest1 = await connectSocket({ guestTicket: guestTicket1 }, guestId1);
      const cGuest2 = await connectSocket({ guestTicket: guestTicket2 }, guestId2);

      // Pair host & guest1 into a free-play brick-breaker match (guest stake=0)
      cHost.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 0 });
      await sleep(60);
      cGuest1.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 0 });
      const guestMatched = await waitUntil(() => cHost.matched.length === 1 && cGuest1.matched.length === 1);
      const guestMatchId = cGuest1.matched[0]?.matchId ?? "";

      const guestHttpHeader = await fetchMatch(guestMatchId, { "X-Guest-Ticket": guestTicket1 });
      const guestHttpAuth = await fetchMatch(guestMatchId, { Authorization: `Guest ${guestTicket1}` });
      const guestBearerSpoof = await fetchMatch(guestMatchId, { Authorization: `Bearer ${guestTicket1}` });
      const guestNonParticipantHttp = await fetchMatch(guestMatchId, { "X-Guest-Ticket": guestTicket2 });
      const unknownGuestHttp = await fetchMatch(`${runPrefix}_guest_unknown`, { "X-Guest-Ticket": guestTicket2 });

      check(
        "T13a: guest participant GET /api/matches/:id allowed via X-Guest-Ticket and Authorization: Guest",
        guestMatched &&
          guestHttpHeader.status === 200 &&
          guestHttpHeader.json?.match?.matchId === guestMatchId &&
          guestHttpAuth.status === 200 &&
          guestHttpAuth.json?.match?.matchId === guestMatchId,
        `xHeader=${guestHttpHeader.status} authGuest=${guestHttpAuth.status}`,
      );
      check(
        "T13b: guest ticket cannot authenticate as Authorization: Bearer (returns 401)",
        guestBearerSpoof.status === 401,
        `status=${guestBearerSpoof.status}`,
      );
      check(
        "T13c: guest non-participant GET /api/matches/:id returns 404 identical to unknown match",
        guestNonParticipantHttp.status === 404 && guestNonParticipantHttp.rawText === unknownGuestHttp.rawText,
        `status=${guestNonParticipantHttp.status} body=${guestNonParticipantHttp.rawText.slice(0, 80)}`,
      );

      // Guest participant socket match:join allowed
      const g1MatchedBefore = cGuest1.matched.length;
      (cGuest1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId: guestMatchId });
      const g1Rejoined = await waitUntil(() => cGuest1.matched.length > g1MatchedBefore, 1_000);
      check(
        "T13d: guest participant socket match:join succeeds and re-emits matched",
        g1Rejoined && cGuest1.matched[cGuest1.matched.length - 1]?.matchId === guestMatchId,
        `rejoined=${g1Rejoined}`,
      );

      // Guest non-participant socket match:join rejected
      const g2ErrorsBefore = cGuest2.matchErrors.length;
      const g2MatchedBefore = cGuest2.matched.length;
      (cGuest2.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId: guestMatchId });
      const g2Rejected = await waitUntil(() => cGuest2.matchErrors.length > g2ErrorsBefore, 1_000);
      await sleep(80);
      check(
        "T13e: guest non-participant socket match:join is rejected with match:error and no match data",
        g2Rejected && cGuest2.matched.length === g2MatchedBefore,
        `rejected=${g2Rejected} matched=${cGuest2.matched.length}`,
      );

      // Clean up guest match cleanly
      cHost.socket.emit("submitScore", { matchId: guestMatchId, score: 50, reason: "done" });
      cGuest1.socket.emit("submitScore", { matchId: guestMatchId, score: 40, reason: "done" });
      await waitUntil(() => cHost.matchResolved.length === 1, 2_000);
    }

    // -----------------------------------------------------------------------
    // T31: GET /api/matches/history maps ABORTED/VOIDED/INTERRUPTED to "void"
    //      while preserving win, loss, and draw for normal matches
    // -----------------------------------------------------------------------
    console.log("\nT31: GET /api/matches/history outcome mapping (void vs win/loss/draw)");
    {
      const h1 = await createUser("hist1");
      const h2 = await createUser("hist2");
      const now = Date.now();
      const rowsToInsert = [
        { id: `${runPrefix}_h_aborted`, status: "ABORTED", winnerId: null, scoreP1: 0, scoreP2: 0, offsetMs: 1000 },
        { id: `${runPrefix}_h_voided`, status: "VOIDED", winnerId: null, scoreP1: 0, scoreP2: 0, offsetMs: 2000 },
        { id: `${runPrefix}_h_interrupted`, status: "INTERRUPTED", winnerId: null, scoreP1: 0, scoreP2: 0, offsetMs: 3000 },
        { id: `${runPrefix}_h_win`, status: "COMPLETED", winnerId: h1.userId, scoreP1: 120, scoreP2: 50, offsetMs: 4000 },
        { id: `${runPrefix}_h_loss`, status: "COMPLETED", winnerId: h2.userId, scoreP1: 30, scoreP2: 90, offsetMs: 5000 },
        { id: `${runPrefix}_h_draw`, status: "DRAW", winnerId: null, scoreP1: 80, scoreP2: 80, offsetMs: 6000 },
      ];
      for (const r of rowsToInsert) {
        await db.insert(matchesHistory).values({
          id: r.id,
          gameId: "neon-snake",
          player1Id: h1.userId,
          player2Id: h2.userId,
          winnerId: r.winnerId,
          currency: "COINS",
          stake: 10,
          seed: 4242,
          scoreP1: r.scoreP1,
          scoreP2: r.scoreP2,
          status: r.status,
          createdAt: new Date(now + r.offsetMs),
        });
      }

      const histRes = await fetch(`${baseUrl}/api/matches/history`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${h1.token}` },
      });
      const histJson = (await histRes.json()) as { matches?: Array<{ id: string; outcome: string }> };
      const byId = new Map((histJson.matches ?? []).map((m) => [m.id, m.outcome]));

      check(
        "T31a: /api/matches/history returns outcome='void' for ABORTED, VOIDED, and INTERRUPTED",
        histRes.status === 200 &&
          byId.get(`${runPrefix}_h_aborted`) === "void" &&
          byId.get(`${runPrefix}_h_voided`) === "void" &&
          byId.get(`${runPrefix}_h_interrupted`) === "void",
        `status=${histRes.status} aborted=${byId.get(`${runPrefix}_h_aborted`)} voided=${byId.get(`${runPrefix}_h_voided`)} interrupted=${byId.get(`${runPrefix}_h_interrupted`)}`,
      );
      check(
        "T31b: /api/matches/history still returns win, loss, and draw correctly for normal matches",
        histRes.status === 200 &&
          byId.get(`${runPrefix}_h_win`) === "win" &&
          byId.get(`${runPrefix}_h_loss`) === "loss" &&
          byId.get(`${runPrefix}_h_draw`) === "draw",
        `win=${byId.get(`${runPrefix}_h_win`)} loss=${byId.get(`${runPrefix}_h_loss`)} draw=${byId.get(`${runPrefix}_h_draw`)}`,
      );
    }

    // Keep createMatch import unused warning clean by confirming type compatibility
    void (createMatch as (
      g: string,
      a: { socket: MatchmakingSocket; userId: string; username: string; currency: "COINS"; stake: number },
      b: { socket: MatchmakingSocket; userId: string; username: string; currency: "COINS"; stake: number },
      s: number,
    ) => Promise<string | null>);
    void ({} as MatchmakingSocketData);
  } finally {
    for (const c of clients) {
      c.socket.disconnect();
    }
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await pool.end();
  }

  console.log(`\nStage 2 Match Lookup DB Safety: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => {});
  process.exit(1);
});

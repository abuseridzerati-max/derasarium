// Brick Breaker retains the client score submission and watchdog contract exercised here.
// Local PostgreSQL integration verification for Stage 4b no-show abort, disconnect precedence,
// arcade stuck-match watchdog, presence ack, capability exemption, and settlement races:
// T8  (no-show abort -> ABORTED / VOIDED, 1 settlement, 2 stake_refund rows, balances restored, void + reason),
// T8b (concurrent/duplicate abort triggers -> still 1 settlement & 1 refund per player),
// T15 (unready player disconnect past grace -> ABORTED + refund; control: ready player disconnect -> forfeit win),
// T16 (both present before timer -> no abort, timer cleared; late callback after both joined -> no-op),
// T23 (legacy socket without readyAck is exempt from no-show abort),
// T24 (after abort, both users can joinQueue immediately; matches/socketToMatch/inFlight/timers clean),
// T25 (abort racing concurrent submitScore in both orders -> 1 settlement, Coins strictly conserved),
// T26 (abort racing disconnect forfeit in both orders -> 1 settlement, Coins strictly conserved),
// T27 (arcade watchdog: nobody submits -> ABORTED/VOIDED + refund; 1st submit cancels; turn-based has no watchdog; race with 1st submit),
// T28 (match:ready does NOT re-emit matched; match:join counts as presence),
// T30 (unref'd timers allow prompt exit without hanging).
// Runs ONLY through guarded scripts/run-regression.mjs against loopback *_test PostgreSQL.
import "./require-disposable-test-database.ts";

import {TowerDuel} from "../packages/server/src/matchmaking/towerDuel.ts";
import {CONNECT_4_AUTHORITY_VERSION,CHECKERS_AUTHORITY_VERSION,BLITZ_CHESS_AUTHORITY_VERSION,type TurnMatchEndedPayload,type TurnMatchStatePayload,MEMORY_HEIST_AUTHORITY_VERSION,STACK_DUEL_VERSION,type AuthoritySnapshot} from "@derasarium/shared";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { db, pool } from "../packages/server/src/db/client.ts";
import { ledgerEntries, matchesHistory, matchSettlements, users } from "../packages/server/src/db/schema.ts";
import { signSessionToken } from "../packages/server/src/auth/jwt.ts";
import { hashPassword } from "../packages/server/src/auth/password.ts";
import { attachMatchmaking, waitForMatchmakingStartup } from "../packages/server/src/matchmaking/index.ts";
import * as matchesMod from "../packages/server/src/matchmaking/matches.ts";
import * as queueMod from "../packages/server/src/matchmaking/queue.ts";
import { getBalances } from "../packages/server/src/wallet/ledger.ts";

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
  username: string;
  socket: ClientSocket;
  matched: Array<{ matchId: string; gameId: string; seed: number; opponentUsername: string }>;
  resolved: Array<{ matchId: string; outcome: string; canRematch: boolean; reason?: string; abortCode?: string }>;
  queueErrors: Array<{ message: string }>;
};

async function runT30UnrefChild(): Promise<void> {
  matchesMod.configureMatchTimersForTests({ noShowAbortMs: 60_000, arcadeWatchdogMs: 600_000 });
  const id1 = `t30_unref_${randomUUID().slice(0, 8)}_a`;
  const id2 = `t30_unref_${randomUUID().slice(0, 8)}_b`;
  const mkSocket = (userId: string, username: string) =>
    ({
      id: userId,
      connected: true,
      data: { userId, username, isGuest: false, readyAck: true },
      emit() { },
    }) as any;
  const res = await matchesMod.createMatchForQueue(
    "brick-breaker",
    { socket: mkSocket(id1, "t30a"), userId: id1, username: "t30a", currency: "COINS", stake: 0 },
    { socket: mkSocket(id2, "t30b"), userId: id2, username: "t30b", currency: "COINS", stake: 0 },
    123456,
  );
  const dbg = res.matchId ? matchesMod.getMatchDebugStateForTests(res.matchId) : null;
  if (!dbg || !dbg.hasNoShowTimer || !dbg.hasWatchdogTimer) {
    console.error("TIMERS_NOT_ARMED", JSON.stringify(dbg));
    process.exit(2);
  }
  // Close ONLY the DB pool — deliberately do NOT clear match timers and do NOT call process.exit().
  // If noShowTimer or watchdogTimer is NOT unref'd, Node will stay alive for 60s+ and get killed by parent.
  await pool.end();
  console.log("NATURAL_EXIT_READY");
}

async function main() {
  if (process.argv.includes("--t30-unref-child")) {
    await runT30UnrefChild();
    return;
  }
  const mod = matchesMod as Record<string, unknown>;
  const configureTimers = mod.configureMatchTimersForTests as
    | ((opts: { noShowAbortMs?: number | null; arcadeWatchdogMs?: number | null; reconnectGraceMs?: number | null }) => void)
    | undefined;
  const triggerNoShowAbort = mod.triggerNoShowAbort as ((matchId: string) => Promise<void>) | undefined;
  const triggerWatchdogAbort = mod.triggerWatchdogAbort as ((matchId: string) => Promise<void>) | undefined;
  const getMatchDebugState = mod.getMatchDebugStateForTests as
    | ((matchId: string) => {
      inMatches: boolean;
      socketBindings: number;
      inFlight: boolean;
      hasNoShowTimer: boolean;
      hasWatchdogTimer: boolean;
    })
    | undefined;

  const runPrefix = `pvp4_${randomUUID().slice(0, 8)}`;
  const passwordHash = await hashPassword("Stage4CheckPassword1!");
  const clients: TrackedClient[] = [];
  let userSeq = 0;

  async function createUser(suffix: string, coins: number): Promise<{ userId: string; username: string; token: string }> {
    userSeq++;
    const userId = `${runPrefix}_${suffix}`;
    const username = `p4_${runPrefix.slice(-5)}_${userSeq}`;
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
    if (coins > 0) {
      await db
        .insert(ledgerEntries)
        .values({
          id: randomUUID(),
          userId,
          currency: "COINS",
          amount: coins,
          reason: `test_seed:${userId}`,
        })
        .onConflictDoNothing();
    }
    const token = signSessionToken({ sub: userId, sessionPurpose: "user" }, passwordHash);
    return { userId, username, token };
  }

  const httpServer = createServer();
  const ioServer = attachMatchmaking(httpServer);
  await waitForMatchmakingStartup();
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = (httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function connectUser(
    user: { userId: string; username: string; token: string },
    opts: { readyAck?: boolean; heistVersion?: string; legacyChess?: boolean; legacyCheckers?: boolean; legacyConnect?: boolean } = {},
  ): Promise<TrackedClient> {
    const auth: Record<string, unknown> = { token: user.token, connectVersion: opts.legacyConnect ? undefined : CONNECT_4_AUTHORITY_VERSION, checkersVersion: opts.legacyCheckers ? undefined : CHECKERS_AUTHORITY_VERSION, chessVersion: opts.legacyChess ? undefined : BLITZ_CHESS_AUTHORITY_VERSION, heistVersion: opts.heistVersion };
    if (opts.readyAck !== undefined) auth.readyAck = opts.readyAck;
    const socket = ioClient(baseUrl, {
      transports: ["websocket"],
      reconnection: false,
      auth,
      extraHeaders: { origin: "http://127.0.0.1:5173" },
    });
    const tracked: TrackedClient = {
      userId: user.userId,
      username: user.username,
      socket,
      matched: [],
      resolved: [],
      queueErrors: [],
    };
    socket.on("matched", (p) => tracked.matched.push(p));
    socket.on("matchResolved", (p) => tracked.resolved.push(p));
    socket.on("queueError", (p) => tracked.queueErrors.push(p));
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Socket connect timeout for ${user.userId}`)), 5_000);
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

  async function pairViaQueue(
    c1: TrackedClient,
    c2: TrackedClient,
    gameId: string,
    stake: number,
  ): Promise<string> {
    const m1Before = c1.matched.length;
    const m2Before = c2.matched.length;
    c1.socket.emit("joinQueue", { gameId, currency: "COINS", stake });
    await waitUntil(() => queueMod.getPublicQueueState().some((e) => e.userId === c1.userId));
    c2.socket.emit("joinQueue", { gameId, currency: "COINS", stake });
    const ok = await waitUntil(() => c1.matched.length > m1Before && c2.matched.length > m2Before);
    return ok ? c1.matched[c1.matched.length - 1].matchId : "";
  }

  try {
    // -----------------------------------------------------------------------
    // T8 & T24: No-show abort + refund + immediate lockout cleanup
    // -----------------------------------------------------------------------
    console.log("\nT8 & T24: No-show abort, refund, void messaging, and immediate re-queue cleanup");
    {
      configureTimers?.({ noShowAbortMs: 180, arcadeWatchdogMs: null, reconnectGraceMs: null });
      const u1 = await createUser("t8a", 100);
      const u2 = await createUser("t8b", 100);
      const c1 = await connectUser(u1, { readyAck: true });
      const c2 = await connectUser(u2, { readyAck: true });

      const matchId = await pairViaQueue(c1, c2, "brick-breaker", 25);
      // Only c1 sends match:ready; c2 never becomes present
      (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId });

      const aborted = await waitUntil(() => c1.resolved.length === 1 && c2.resolved.length === 1, 1_500);
      const row = matchId
        ? await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, matchId) })
        : undefined;
      const settlements = matchId
        ? await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, matchId))
        : [];
      const refundRows = matchId
        ? await db.select().from(ledgerEntries).where(eq(ledgerEntries.reason, `stake_refund:${matchId}`))
        : [];
      const b1 = await getBalances(u1.userId);
      const b2 = await getBalances(u2.userId);

      check(
        "T8a: ack-capable no-show triggers ABORTED/VOIDED with 1 settlement and 2 stake_refund rows",
        aborted &&
        row?.status === "ABORTED" &&
        settlements.length === 1 &&
        settlements[0].status === "VOIDED" &&
        refundRows.length === 2,
        `aborted=${aborted} status=${row?.status} settlements=${settlements.length} refunds=${refundRows.length}`,
      );
      check(
        "T8b-msg: both players receive matchResolved outcome=void, canRematch=false, non-empty reason, and full balance restored",
        aborted &&
        c1.resolved[0]?.outcome === "void" &&
        c2.resolved[0]?.outcome === "void" &&
        c1.resolved[0]?.canRematch === false &&
        typeof c1.resolved[0]?.reason === "string" &&
        c1.resolved[0].reason.length > 0 &&
        b1.coins === 100 &&
        b2.coins === 100,
        `r1=${JSON.stringify(c1.resolved[0])} b1=${b1.coins} b2=${b2.coins}`,
      );
      check(
        "T33a: no-show abort sends abortCode='no_show' and preserves English reason",
        aborted &&
        c1.resolved[0]?.abortCode === "no_show" &&
        c2.resolved[0]?.abortCode === "no_show" &&
        typeof c1.resolved[0]?.reason === "string" &&
        c1.resolved[0].reason.includes("Match cancelled"),
        `r1=${JSON.stringify(c1.resolved[0])} r2=${JSON.stringify(c2.resolved[0])}`,
      );

      // T8b: calling triggerNoShowAbort concurrently / twice after abort leaves exactly 1 settlement & balance=100
      if (triggerNoShowAbort && matchId) {
        await Promise.all([triggerNoShowAbort(matchId), triggerNoShowAbort(matchId)]);
      }
      const settlementsAfter = matchId
        ? await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, matchId))
        : [];
      const b1After = await getBalances(u1.userId);
      const b2After = await getBalances(u2.userId);
      check(
        "T8b: duplicate/concurrent abort triggers never double-refund",
        Boolean(triggerNoShowAbort) && settlementsAfter.length === 1 && b1After.coins === 100 && b2After.coins === 100,
        `settlements=${settlementsAfter.length} b1=${b1After.coins} b2=${b2After.coins}`,
      );

      // T24: after abort, both users can joinQueue immediately and all in-memory structures are clean
      const debug = getMatchDebugState ? getMatchDebugState(matchId) : null;
      const err1Before = c1.queueErrors.length;
      const err2Before = c2.queueErrors.length;
      // This fixture exercises the generic arcade client-submit path.
      c1.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 10 });
      const c1Requeued = await waitUntil(() => queueMod.getPublicQueueState().some((e) => e.userId === u1.userId), 1_000);
      c2.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 10 });
      const pairedAgain = await waitUntil(() => c1.matched.length === 2 && c2.matched.length === 2, 1_500);
      // Mark both present & clean up the second match
      if (pairedAgain) {
        const secondId = c1.matched[1].matchId;
        (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId: secondId });
        (c2.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId: secondId });
        c1.socket.emit("submitScore", { matchId: secondId, score: 10, reason: "done" });
        c2.socket.emit("submitScore", { matchId: secondId, score: 5, reason: "done" });
        await waitUntil(() => c1.resolved.length === 2, 1_500);
      }

      check(
        "T24: after abort, matches/socketToMatch/inFlight/timers are clean and both users can immediately re-queue & pair",
        Boolean(debug) &&
        !debug!.inMatches &&
        debug!.socketBindings === 0 &&
        !debug!.inFlight &&
        !debug!.hasNoShowTimer &&
        !debug!.hasWatchdogTimer &&
        c1Requeued &&
        pairedAgain &&
        c1.queueErrors.length === err1Before &&
        c2.queueErrors.length === err2Before,
        `debug=${JSON.stringify(debug)} requeued=${c1Requeued} pairedAgain=${pairedAgain}`,
      );
    }

    // -----------------------------------------------------------------------
    // T15: Unready player disconnect past grace -> ABORT + refund; Control: ready disconnect -> forfeit win
    // -----------------------------------------------------------------------
    console.log("\nT15: Disconnect precedence (unready -> abort/refund; both ready -> forfeit win)");
    {
      configureTimers?.({ noShowAbortMs: 2_000, arcadeWatchdogMs: null, reconnectGraceMs: 120 });
      const u1 = await createUser("t15a", 100);
      const u2 = await createUser("t15b", 100);
      const c1 = await connectUser(u1, { readyAck: true });
      const c2 = await connectUser(u2, { readyAck: true });

      const matchId = await pairViaQueue(c1, c2, "brick-breaker", 20);
      (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId });
      await sleep(30);
      // c2 NEVER sends match:ready and disconnects; should abort in ~120ms (NOT wait 2000ms, NOT forfeit win)
      const startedDc = Date.now();
      c2.socket.disconnect();
      const gotAbort = await waitUntil(() => c1.resolved.length === 1, 1_000);
      const elapsedMs = Date.now() - startedDc;
      const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, matchId) });
      const b1 = await getBalances(u1.userId);
      const b2 = await getBalances(u2.userId);

      check(
        "T15a: unready player disconnect past grace aborts & refunds immediately (not forfeit win, not waiting for 20s)",
        gotAbort &&
        elapsedMs < 1_500 &&
        c1.resolved[0]?.outcome === "void" &&
        row?.status === "ABORTED" &&
        b1.coins === 100 &&
        b2.coins === 100,
        `gotAbort=${gotAbort} elapsedMs=${elapsedMs} outcome=${c1.resolved[0]?.outcome} status=${row?.status} b1=${b1.coins} b2=${b2.coins}`,
      );
      check(
        "T33b: unready disconnect abort sends abortCode='unready_disconnect' and preserves English reason",
        gotAbort &&
        c1.resolved[0]?.abortCode === "unready_disconnect" &&
        typeof c1.resolved[0]?.reason === "string" &&
        c1.resolved[0].reason.includes("Match cancelled"),
        `r1=${JSON.stringify(c1.resolved[0])}`,
      );

      // Control: BOTH players send match:ready, THEN c4 disconnects -> c3 wins by forfeit!
      const u3 = await createUser("t15c", 100);
      const u4 = await createUser("t15d", 100);
      const c3 = await connectUser(u3, { readyAck: true });
      const c4 = await connectUser(u4, { readyAck: true });

      const controlId = await pairViaQueue(c3, c4, "brick-breaker", 20);
      (c3.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId: controlId });
      (c4.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId: controlId });
      await sleep(40);
      c4.socket.disconnect();
      const gotForfeit = await waitUntil(() => c3.resolved.length === 1, 1_000);
      const b3 = await getBalances(u3.userId);
      const b4 = await getBalances(u4.userId);

      check(
        "T15b (control): after both are present, disconnect still awards survivor forfeit win (+stake)",
        gotForfeit && c3.resolved[0]?.outcome === "win" && b3.coins === 120 && b4.coins === 80,
        `gotForfeit=${gotForfeit} outcome=${c3.resolved[0]?.outcome} b3=${b3.coins} b4=${b4.coins}`,
      );
    }

    // -----------------------------------------------------------------------
    // Both ready, both transports gone before either timer fires. Keep
    // the established first-timeout rule and check the durable ledger.
    {
      configureTimers?.({ noShowAbortMs: 2000, arcadeWatchdogMs: null, reconnectGraceMs: 300 });
      const a = await createUser("bothA", 100);
      const b = await createUser("bothB", 100);
      const left = await connectUser(a, { readyAck: true });
      const right = await connectUser(b, { readyAck: true });
      const id = await pairViaQueue(left, right, "brick-breaker", 20);
      left.socket.emit("match:ready", { matchId: id });
      right.socket.emit("match:ready", { matchId: id });
      const ready = await waitUntil(() => matchesMod.getMatchDebugStateForTests(id).joinedCount === 2);
      left.socket.disconnect();
      await sleep(35);
      right.socket.disconnect();
      await waitUntil(() => !matchesMod.getMatchDebugStateForTests(id).inMatches);
      await sleep(350);
      const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, id) });
      const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, id));
      const paid = await db.select().from(ledgerEntries).where(eq(ledgerEntries.reason, "stake_payout:" + id));
      check("Both offline past grace: first timeout forfeits once and Coins are conserved",
        ready && row?.status === "DISCONNECTED" && row.winnerId === b.userId &&
        settlements.length === 1 && settlements[0].status === "PAYOUT" &&
        paid.length === 1 && paid[0].userId === b.userId && paid[0].amount === 40 &&
        (await getBalances(a.userId)).coins === 80 && (await getBalances(b.userId)).coins === 120);
    }

    for (const reason of ["checkmate", "draw", "disconnect"] as const) {
      configureTimers?.({ noShowAbortMs: 5000, arcadeWatchdogMs: null, reconnectGraceMs: 350 });
      const a = await createUser("chessA" + reason, 100);
      const b = await createUser("chessB" + reason, 100);
      if (reason === "checkmate") {
        const old = await connectUser(a, { legacyChess: true });
        old.socket.emit("joinQueue", { gameId: "blitz-chess", currency: "COINS", stake: 20 });
        check("Legacy chess client cannot enter escrow", await waitUntil(() => old.queueErrors.length > 0) &&
          (await getBalances(a.userId)).coins === 100);
        old.socket.disconnect();
      }
      const left = await connectUser(a, { readyAck: true });
      const right = await connectUser(b, { readyAck: true });
      const states: TurnMatchStatePayload[] = [];
      const ends: TurnMatchEndedPayload[] = [];
      left.socket.on("turn_match:state", frame => states.push(frame));
      const id = await pairViaQueue(left, right, "blitz-chess", 20);
      await waitUntil(() => states.length > 0);
      const [white, black] = states[0]?.yourSeat === "p1" ? [left, right] : [right, left];
      black.socket.on("turn_match:ended", e => ends.push(e));
      for (const client of [white, black]) {
        client.socket.emit("match:ready", { matchId: id });
        client.socket.emit("submitScore", { matchId: id, score: 999, reason: "done" });
      }
      const ready = await waitUntil(() => matchesMod.getMatchDebugStateForTests(id).joinedCount === 2);
      const play = (client: TrackedClient, ply: number, move: Record<string, unknown>) =>
        client.socket.emit("turn_match:move", { matchId: id, move: { ply, ...move } });
      if (reason === "disconnect") white.socket.disconnect();
      else {
        play(white, 0, { from: "f2", to: "f3" });
        await waitUntil(() => states.at(-1)?.turnNumber === 1);
        if (reason === "draw") {
          play(white, 1, { draw: "offer" });
          await waitUntil(() => states.at(-1)?.chess?.drawOffer === "p1");
          play(black, 1, { draw: "accept" });
        } else {
          play(black, 1, { from: "e7", to: "e5" });
          await waitUntil(() => states.at(-1)?.turnNumber === 2);
          play(white, 2, { from: "g2", to: "g4" });
          await waitUntil(() => states.at(-1)?.turnNumber === 3);
          play(black, 3, { from: "d8", to: "h4" });
        }
      }
      await waitUntil(() => black.resolved.length > 0);
      const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, id) });
      const ledger = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, id));
      const draw = reason === "draw";
      check("Chess " + reason + " ignores client scores and settles exactly once",
        ready && states[0]?.chess?.initialMs === 180000 && ends.length === 1 && ends[0].reason === reason &&
        black.resolved[0]?.outcome === (draw ? "draw" : "win") &&
        (reason !== "disconnect" || row?.status === "DISCONNECTED") &&
        (draw ? row?.status === "DRAW" : row?.winnerId === black.userId) && ledger.length === 1 &&
        (await getBalances(white.userId)).coins === (draw ? 100 : 80) &&
        (await getBalances(black.userId)).coins === (draw ? 100 : 120));
    }

    // The winner drops transport just before the opponent resigns. The
    // disconnect grace expires between the failed write and its retry.
    for (const game of ['blitz-chess', 'checkers', 'connect-4']) {
      configureTimers?.({ noShowAbortMs: 5000, arcadeWatchdogMs: null, reconnectGraceMs: 450 });
      const a = await createUser(game + "RetryA", 100);
      if (game === "checkers" || game === "connect-4") {
        const old = await connectUser(a, { legacyCheckers: true, legacyConnect: true });
        old.socket.emit("joinQueue", { gameId: game, currency: "COINS", stake: 20 });
        check(game + " outdated client rejected before escrow", await waitUntil(() => old.queueErrors.length > 0) &&
          !old.matched.length && (await getBalances(a.userId)).coins === 100);
        old.socket.disconnect();
      }
      const b = await createUser(game + "RetryB", 100);
      const left = await connectUser(a, { readyAck: true });
      const right = await connectUser(b, { readyAck: true });
      const states: TurnMatchStatePayload[] = [];
      left.socket.on("turn_match:state", frame => states.push(frame));
      const id = await pairViaQueue(left, right, game, 20);
      await waitUntil(() => states.length > 0);
      const [white, black] = states[0]?.yourSeat === "p1" ? [left, right] : [right, left];
      const ends: TurnMatchEndedPayload[] = [];
      black.socket.on("turn_match:ended", e => ends.push(e));
      for (const client of [white, black]) client.socket.emit("match:ready", { matchId: id });
      const ready = await waitUntil(() => matchesMod.getMatchDebugStateForTests(id).joinedCount === 2);
      const attempts: number[] = [];
      matchesMod.configureTerminalResolutionRetryForTests({
        retryDelayMs: 1000,
        failureInjector: (mid, attempt) => {
          if (mid !== id) return;
          attempts.push(Date.now());
          if (attempt === 1) throw Object.assign(new Error("transient chess settlement failure"), { code: "08006" });
        },
      });
      try {
        white.socket.disconnect();
        await sleep(75);
        black.socket.emit("turn_match:resign", { matchId: id });
        await waitUntil(() => black.resolved.length > 0);
        const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, id) });
        const ledger = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, id));
        check(game + " settlement retry preserves resignation through a pending disconnect",
          ready && attempts.length === 2 && attempts[1] - attempts[0] >= 900 &&
          ends.length === 1 && ends[0].winnerSeat === "p1" && ends[0].reason === "resignation" &&
          black.resolved.length === 1 && black.resolved[0].outcome === "loss" &&
          row?.status === "COMPLETED" && row.winnerId === white.userId && ledger.length === 1 &&
          ledger[0].status === "PAYOUT" && (await getBalances(white.userId)).coins === 120 &&
          (await getBalances(black.userId)).coins === 80,
          "status=" + row?.status + " outcome=" + black.resolved[0]?.outcome + " attempts=" + attempts.length);
      } finally {
        matchesMod.configureTerminalResolutionRetryForTests({ failureInjector: null, retryDelayMs: null });
      }
    }

    // Memory Heist uses the same durable disconnect and escrow path even
    // during its initial countdown. Client-submitted scores cannot settle it.
    {
      configureTimers?.({ noShowAbortMs: 5000, arcadeWatchdogMs: null, reconnectGraceMs: 350 });
      const a = await createUser("heistA", 100);
      const b = await createUser("heistB", 100);
      const left = await connectUser(a, { readyAck: true, heistVersion: MEMORY_HEIST_AUTHORITY_VERSION });
      const legacy = await connectUser(b, { readyAck: true });
      const request = { gameId: "memory-heist", currency: "COINS" as const, stake: 20 };
      left.socket.emit("joinQueue", request);
      await waitUntil(() => queueMod.getPublicQueueState().some(e => e.userId === a.userId));
      legacy.socket.emit("joinQueue", request);
      const blocked = await waitUntil(() => legacy.queueErrors.length > 0);
      check("Legacy Heist tab is rejected before escrow against a current player",
        blocked && !legacy.matched.length && !left.matched.length &&
        (await getBalances(a.userId)).coins === 100 && (await getBalances(b.userId)).coins === 100);
      left.socket.emit("cancelQueue");
      await waitUntil(() => !queueMod.getPublicQueueState().some(e => e.userId === a.userId));
      legacy.socket.disconnect();
      const right = await connectUser(b, { readyAck: true, heistVersion: MEMORY_HEIST_AUTHORITY_VERSION });
      const id = await pairViaQueue(left, right, "memory-heist", 20);
      const oldTab = await connectUser(b, { readyAck: true });
      const errors: string[] = [];
      oldTab.socket.on("match:error", e => errors.push(e.code));
      oldTab.socket.emit("match:join", { matchId:id });
      check("Legacy Heist tab cannot replace a compatible player", await waitUntil(()=>errors.length > 0) && !oldTab.matched.length);
      oldTab.socket.disconnect();
      const ends: Array<{ winnerSeat: string; reason: string; p2: { totalRounds: number } }> = [];
      right.socket.on("memory_heist:ended", payload => ends.push(payload));
      for (const client of [left, right]) {
        client.socket.emit("match:ready", { matchId:id });
        client.socket.emit("submitScore", { matchId:id, score:999999, reason:"done" });
      }
      const ready = await waitUntil(() => matchesMod.getMatchDebugStateForTests(id).joinedCount === 2);
      left.socket.disconnect();
      await waitUntil(() => right.resolved.length > 0);
      const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, id) });
      const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, id));
      check("Heist disconnect matches server winner, durable status and one Coins payout",
        ready && ends.length === 1 && ends[0].reason === "disconnect" && ends[0].p2.totalRounds === 10 &&
        ends[0].winnerSeat === (row?.player1Id === b.userId ? "p1" : "p2") &&
        right.resolved[0]?.outcome === "win" && row?.status === "DISCONNECTED" && row.winnerId === b.userId &&
        settlements.length === 1 && settlements[0].status === "PAYOUT" &&
        (await getBalances(a.userId)).coins === 80 && (await getBalances(b.userId)).coins === 120);
    }

    // Advance only the Tower simulation clock. The socket grace clock stays real.
    for (const reconnect of [false,true]) {
      configureTimers?.({ noShowAbortMs: 5000, arcadeWatchdogMs: null, reconnectGraceMs: 1400 });
      const a = await createUser("towerA"+Number(reconnect), 100);
      const b = await createUser("towerB"+Number(reconnect), 100);
      const left = await connectUser(a,{readyAck:true});
      const right = await connectUser(b,{readyAck:true});
      let started = false;
      let shift = 0;
      let terminal = false;
      const original = TowerDuel.prototype.advance;
      TowerDuel.prototype.advance = function(now = performance.now()) {
        const frame = original.call(this,now+shift);
        if(frame && !frame.timeout && frame.done) terminal = true;
        return frame;
      };
      try {
        for(const c of [left,right]){
          let seq=0;
          c.socket.on("prism:frame",(f:AuthoritySnapshot)=>{
            if(f.startAt!==null){started=true;return}
            c.socket.emit("prism:input",{sessionId:f.sessionId,instanceId:f.sessionId,matchId:f.sessionId,
              gameId:"stack-tower",version:STACK_DUEL_VERSION,nonce:"",epoch:f.epoch,seq:++seq,snapshot:f.seq});
          });
        }
        const id=await pairViaQueue(left,right,"stack-tower",20);
        for(const c of [left,right])c.socket.emit("match:ready",{matchId:id});
        const ready=await waitUntil(()=>started&&matchesMod.getMatchDebugStateForTests(id).joinedCount===2);
        left.socket.disconnect();
        await sleep(120);
        shift=25000;
        const ended=await waitUntil(()=>terminal,500);
        await sleep(160);
        const held=right.resolved.length===0&&matchesMod.getMatchDebugStateForTests(id).inMatches;
        const back=reconnect?await connectUser(a,{readyAck:true}):null;
        await waitUntil(()=>right.resolved.length===1&&(!back||back.resolved.length===1));
        const row=await db.query.matchesHistory.findFirst({where:eq(matchesHistory.id,id)});
        const settlements=await db.select().from(matchSettlements).where(eq(matchSettlements.matchId,id));
        const expected=reconnect?"draw":"win";
        check("Tower inactivity during disconnect waits for "+(reconnect?"rebind":"forfeit"),
          ready&&ended&&held&&right.resolved[0]?.outcome===expected&&
          (!back||back.resolved[0]?.outcome==="draw")&&row?.status===(reconnect?"DRAW":"DISCONNECTED")&&
          settlements.length===1&&(await getBalances(b.userId)).coins===(reconnect?100:120),
          "ready="+ready+" terminal="+ended+" held="+held+" status="+row?.status+" outcomes="+right.resolved[0]?.outcome+"/"+back?.resolved[0]?.outcome+" settlements="+settlements.length+" balance="+(await getBalances(b.userId)).coins);
      } finally {
        TowerDuel.prototype.advance=original;
      }
    }

    // T16 & T28: Both join before timer -> no abort, timer cleared; match:ready no loop; match:join counts as presence
    // -----------------------------------------------------------------------
    console.log("\nT16 & T28: Presence cancels no-show timer, match:ready causes no loop, match:join counts as presence");
    {
      configureTimers?.({ noShowAbortMs: 400, arcadeWatchdogMs: null, reconnectGraceMs: null });
      const u1 = await createUser("t16a", 100);
      const u2 = await createUser("t16b", 100);
      const c1 = await connectUser(u1, { readyAck: true });
      const c2 = await connectUser(u2, { readyAck: true });

      const matchId = await pairViaQueue(c1, c2, "brick-breaker", 15);
      const c1MatchedCountBeforeReady = c1.matched.length;
      // c1 confirms via match:ready (silent — must NOT re-emit matched), c2 confirms via match:join
      (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId });
      (c2.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:join", { matchId });
      // Check STRICTLY BEFORE the 400ms deadline so an uncleared timer cannot mask itself by firing first
      await sleep(60);
      const debugBeforeDeadline = getMatchDebugState ? getMatchDebugState(matchId) : null;

      await sleep(420); // now past 400ms noShowAbortMs
      // Explicitly invoke triggerNoShowAbort and wait for any wrongly emitted event before asserting
      if (triggerNoShowAbort) await triggerNoShowAbort(matchId);
      await sleep(50);
      const debugAfterLateTrigger = getMatchDebugState ? getMatchDebugState(matchId) : null;

      check(
        "T16: both present clears timer BEFORE deadline; match stays ACTIVE past deadline and late abort callback is no-op",
        Boolean(debugBeforeDeadline) &&
        debugBeforeDeadline!.inMatches &&
        !debugBeforeDeadline!.hasNoShowTimer &&
        Boolean(debugAfterLateTrigger) &&
        debugAfterLateTrigger!.inMatches &&
        c1.resolved.length === 0 &&
        c2.resolved.length === 0,
        `before=${JSON.stringify(debugBeforeDeadline)} after=${JSON.stringify(debugAfterLateTrigger)} resolved=${c1.resolved.length}/${c2.resolved.length}`,
      );
      check(
        "T28: match:ready does NOT re-emit matched (no loop) and match:join counted as presence",
        c1.matched.length === c1MatchedCountBeforeReady && c2.matched.length === 2,
        `c1Matched=${c1.matched.length} c2Matched=${c2.matched.length}`,
      );

      // Finish cleanly
      c1.socket.emit("submitScore", { matchId, score: 50, reason: "done" });
      c2.socket.emit("submitScore", { matchId, score: 40, reason: "done" });
      await waitUntil(() => c1.resolved.length === 1, 1_500);
    }

    // -----------------------------------------------------------------------
    // T23: Legacy socket without readyAck is exempt from no-show abort
    // -----------------------------------------------------------------------
    console.log("\nT23: Socket without readyAck flag is exempt from no-show abort");
    {
      configureTimers?.({ noShowAbortMs: 150, arcadeWatchdogMs: null, reconnectGraceMs: null });
      const u1 = await createUser("t23a", 100);
      const u2 = await createUser("t23b", 100);
      const c1 = await connectUser(u1); // NO readyAck flag
      const c2 = await connectUser(u2); // NO readyAck flag

      const matchId = await pairViaQueue(c1, c2, "brick-breaker", 10);
      // Neither ever sends match:ready or match:join
      await sleep(260);
      const debug = getMatchDebugState ? getMatchDebugState(matchId) : null;
      check(
        "T23: legacy sockets without readyAck are never aborted by no-show rule",
        Boolean(debug) && debug!.inMatches && !debug!.hasNoShowTimer && c1.resolved.length === 0,
        `debug=${JSON.stringify(debug)} resolved=${c1.resolved.length}`,
      );
      c1.socket.emit("submitScore", { matchId, score: 10, reason: "done" });
      c2.socket.emit("submitScore", { matchId, score: 20, reason: "done" });
      await waitUntil(() => c1.resolved.length === 1, 1_500);
    }

    // -----------------------------------------------------------------------
    // T25: Abort racing concurrent submitScore (both orders) -> 1 settlement, Coins conserved
    // -----------------------------------------------------------------------
    console.log("\nT25: Abort racing concurrent submitScore (both orders)");
    {
      configureTimers?.({ noShowAbortMs: 5_000, arcadeWatchdogMs: null, reconnectGraceMs: null });
      for (const order of ["abort-first", "submit-first"] as const) {
        const u1 = await createUser(`t25_${order}_a`, 100);
        const u2 = await createUser(`t25_${order}_b`, 100);
        const c1 = await connectUser(u1, { readyAck: true });
        const c2 = await connectUser(u2, { readyAck: true });

        const matchId = await pairViaQueue(c1, c2, "brick-breaker", 30);
        // Only u1 ready so triggerNoShowAbort is eligible to race
        (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId });
        await sleep(20);
        // u1 submits first score so u2's submitScore will immediately trigger emitResolved
        c1.socket.emit("submitScore", { matchId, score: 90, reason: "done" });
        await sleep(30);

        if (order === "abort-first") {
          const pAbort = triggerNoShowAbort ? triggerNoShowAbort(matchId) : Promise.resolve();
          c2.socket.emit("submitScore", { matchId, score: 10, reason: "done" });
          await pAbort;
        } else {
          c2.socket.emit("submitScore", { matchId, score: 10, reason: "done" });
          if (triggerNoShowAbort) await triggerNoShowAbort(matchId);
        }

        const done = await waitUntil(() => c1.resolved.length === 1, 2_000);
        await sleep(80);
        const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, matchId));
        const b1 = await getBalances(u1.userId);
        const b2 = await getBalances(u2.userId);
        const totalCoins = b1.coins + b2.coins;

        check(
          `T25 (${order}): exactly 1 settlement and Coins strictly conserved (total=200)`,
          Boolean(triggerNoShowAbort) && done && settlements.length === 1 && totalCoins === 200,
          `done=${done} settlements=${settlements.length} status=${settlements[0]?.status} total=${totalCoins}`,
        );
      }
    }

    // -----------------------------------------------------------------------
    // T26: Abort racing disconnect forfeit (both orders) -> 1 settlement, Coins conserved
    // -----------------------------------------------------------------------
    console.log("\nT26: Abort racing disconnect forfeit (both orders)");
    {
      configureTimers?.({ noShowAbortMs: 5_000, arcadeWatchdogMs: null, reconnectGraceMs: 10 });
      for (const order of ["abort-first", "disconnect-first"] as const) {
        const u1 = await createUser(`t26_${order}_a`, 100);
        const u2 = await createUser(`t26_${order}_b`, 100);
        const c1 = await connectUser(u1, { readyAck: true });
        const c2 = await connectUser(u2, { readyAck: true });

        const matchId = await pairViaQueue(c1, c2, "brick-breaker", 30);
        (c1.socket as unknown as { emit: (e: string, p: unknown) => void }).emit("match:ready", { matchId });
        await sleep(20);

        if (order === "abort-first") {
          const pAbort = triggerNoShowAbort ? triggerNoShowAbort(matchId) : Promise.resolve();
          c2.socket.disconnect();
          await pAbort;
        } else {
          c2.socket.disconnect();
          if (triggerNoShowAbort) await triggerNoShowAbort(matchId);
        }

        const done = await waitUntil(() => c1.resolved.length === 1, 2_000);
        await sleep(80);
        const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, matchId));
        const b1 = await getBalances(u1.userId);
        const b2 = await getBalances(u2.userId);
        const totalCoins = b1.coins + b2.coins;

        check(
          `T26 (${order}): exactly 1 settlement and Coins strictly conserved (total=200)`,
          Boolean(triggerNoShowAbort) && done && settlements.length === 1 && totalCoins === 200,
          `done=${done} settlements=${settlements.length} status=${settlements[0]?.status} total=${totalCoins}`,
        );
      }
    }

    // -----------------------------------------------------------------------
    // T27: Stuck-match watchdog (arcade only, cancelled on 1st submit, race-safe)
    // -----------------------------------------------------------------------
    console.log("\nT27: Arcade stuck-match watchdog");
    {
      // T27a: nobody submits -> void & refund at shortened watchdog TTL
      configureTimers?.({ noShowAbortMs: null, arcadeWatchdogMs: 180, reconnectGraceMs: null });
      const u1 = await createUser("t27a", 100);
      const u2 = await createUser("t27b", 100);
      const c1 = await connectUser(u1);
      const c2 = await connectUser(u2);

      const m1 = await pairViaQueue(c1, c2, "brick-breaker", 20);
      const watchdogFired = await waitUntil(() => c1.resolved.length === 1 && c2.resolved.length === 1, 1_500);
      const row1 = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, m1) });
      const settlements1 = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, m1));
      const b1 = await getBalances(u1.userId);
      const b2 = await getBalances(u2.userId);

      check(
        "T27a: arcade watchdog aborts & refunds when neither player submits",
        watchdogFired &&
        row1?.status === "ABORTED" &&
        settlements1.length === 1 &&
        settlements1[0].status === "VOIDED" &&
        c1.resolved[0]?.outcome === "void" &&
        b1.coins === 100 &&
        b2.coins === 100,
        `fired=${watchdogFired} status=${row1?.status} settlements=${settlements1.length} b1=${b1.coins} b2=${b2.coins}`,
      );
      check(
        "T33c: arcade watchdog abort sends abortCode='watchdog' and preserves English reason",
        watchdogFired &&
        c1.resolved[0]?.abortCode === "watchdog" &&
        c2.resolved[0]?.abortCode === "watchdog" &&
        typeof c1.resolved[0]?.reason === "string" &&
        c1.resolved[0].reason.includes("Match cancelled"),
        `r1=${JSON.stringify(c1.resolved[0])} r2=${JSON.stringify(c2.resolved[0])}`,
      );

      // T27b: first submitScore cancels watchdog (match does NOT abort at 180ms)
      configureTimers?.({ noShowAbortMs: null, arcadeWatchdogMs: 180, reconnectGraceMs: null });
      const u3 = await createUser("t27c", 100);
      const u4 = await createUser("t27d", 100);
      const c3 = await connectUser(u3);
      const c4 = await connectUser(u4);

      const m2 = await pairViaQueue(c3, c4, "brick-breaker", 20);
      c3.socket.emit("submitScore", { matchId: m2, score: 120, reason: "collision" });
      await sleep(280); // past 180ms watchdog
      const debug2 = getMatchDebugState ? getMatchDebugState(m2) : null;
      check(
        "T27b: first submitScore cancels arcade watchdog (existing 120s forfeit rule stays active)",
        Boolean(debug2) && debug2!.inMatches && !debug2!.hasWatchdogTimer && c3.resolved.length === 0,
        `debug=${JSON.stringify(debug2)} resolved=${c3.resolved.length}`,
      );
      c4.socket.emit("submitScore", { matchId: m2, score: 40, reason: "collision" });
      await waitUntil(() => c3.resolved.length === 1, 1_500);

      // T27c: turn-based match ("blitz-chess") gets NO watchdog
      const u5 = await createUser("t27e", 100);
      const u6 = await createUser("t27f", 100);
      const c5 = await connectUser(u5);
      const c6 = await connectUser(u6);

      const m3 = await pairViaQueue(c5, c6, "blitz-chess", 10);
      await sleep(260); // past 180ms arcade watchdog
      const debug3 = getMatchDebugState ? getMatchDebugState(m3) : null;
      check(
        "T27c: turn-based match (blitz-chess) gets NO arcade watchdog",
        Boolean(debug3) && debug3!.inMatches && !debug3!.hasWatchdogTimer && c5.resolved.length === 0,
        `debug=${JSON.stringify(debug3)} resolved=${c5.resolved.length}`,
      );
      c5.socket.emit("turn_match:resign", { matchId: m3 });
      await waitUntil(() => c5.resolved.length === 1, 1_500);

      // T27d: watchdog racing 1st + 2nd submitScore -> exactly 1 settlement & Coins conserved
      configureTimers?.({ noShowAbortMs: null, arcadeWatchdogMs: 5_000, reconnectGraceMs: null });
      const u7 = await createUser("t27g", 100);
      const u8 = await createUser("t27h", 100);
      const c7 = await connectUser(u7);
      const c8 = await connectUser(u8);
      const m4 = await pairViaQueue(c7, c8, "brick-breaker", 25);

      const pWatchdog = triggerWatchdogAbort ? triggerWatchdogAbort(m4) : Promise.resolve();
      c7.socket.emit("submitScore", { matchId: m4, score: 100, reason: "done" });
      c8.socket.emit("submitScore", { matchId: m4, score: 50, reason: "done" });
      await pWatchdog;
      const done4 = await waitUntil(() => c7.resolved.length === 1, 2_000);
      await sleep(80);
      const settlements4 = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, m4));
      const b7 = await getBalances(u7.userId);
      const b8 = await getBalances(u8.userId);

      check(
        "T27d: watchdog racing submitScore leaves exactly 1 settlement and conserves Coins (total=200)",
        Boolean(triggerWatchdogAbort) && done4 && settlements4.length === 1 && b7.coins + b8.coins === 200,
        `done=${done4} settlements=${settlements4.length} total=${b7.coins + b8.coins}`,
      );
    }

    // -----------------------------------------------------------------------
    // T8c: Transient DB error during abort keeps match in memory and retries
    // -----------------------------------------------------------------------
    console.log("\nT8c: Transient DB failure during abort retries and settles cleanly");
    {
      configureTimers?.({ noShowAbortMs: 140, arcadeWatchdogMs: null, reconnectGraceMs: null });
      let injectedAttempts = 0;
      matchesMod.configureTerminalResolutionRetryForTests({
        retryDelayMs: 50,
        failureInjector: (_mid, attempt) => {
          injectedAttempts = attempt;
          if (attempt === 1) {
            const err = Object.assign(new Error("simulated transient db error"), { code: "08006" });
            throw err;
          }
        },
      });
      try {
        const u1 = await createUser("t8ca", 100);
        const u2 = await createUser("t8cb", 100);
        const c1 = await connectUser(u1, { readyAck: true });
        const c2 = await connectUser(u2, { readyAck: true });
        const retryMatchId = await pairViaQueue(c1, c2, "brick-breaker", 25);
        const resolvedAfterRetry = await waitUntil(() => c1.resolved.length === 1 && c2.resolved.length === 1, 2_000);
        const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, retryMatchId));
        const b1 = await getBalances(u1.userId);
        const b2 = await getBalances(u2.userId);
        check(
          "T8c: abort keeps match in memory on transient DB error, retries, and commits 1 VOIDED settlement with full refund",
          resolvedAfterRetry &&
          injectedAttempts >= 2 &&
          settlements.length === 1 &&
          settlements[0].status === "VOIDED" &&
          c1.resolved[0]?.outcome === "void" &&
          b1.coins === 100 &&
          b2.coins === 100,
          `resolved=${resolvedAfterRetry} attempts=${injectedAttempts} settlements=${settlements.length} b1=${b1.coins} b2=${b2.coins}`,
        );
      } finally {
        matchesMod.configureTerminalResolutionRetryForTests({ failureInjector: null, retryDelayMs: null });
      }
    }

    // -----------------------------------------------------------------------
    // T8d: FOR UPDATE status guard blocks abort when DB row is already terminal
    // -----------------------------------------------------------------------
    console.log("\nT8d: FOR UPDATE terminal status guard prevents duplicate settlement/overwrite");
    {
      configureTimers?.({ noShowAbortMs: 5_000, arcadeWatchdogMs: null, reconnectGraceMs: null });
      const u1 = await createUser("t8da", 100);
      const u2 = await createUser("t8db", 100);
      const c1 = await connectUser(u1, { readyAck: true });
      const c2 = await connectUser(u2, { readyAck: true });
      const mId = await pairViaQueue(c1, c2, "brick-breaker", 20);

      // Simulate an already-committed terminal status in DB while memory still holds the match
      await db.update(matchesHistory).set({ status: "COMPLETED" }).where(eq(matchesHistory.id, mId));
      if (triggerNoShowAbort) await triggerNoShowAbort(mId);
      await sleep(60);

      const row = await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, mId) });
      const settlements = await db.select().from(matchSettlements).where(eq(matchSettlements.matchId, mId));
      check(
        "T8d: FOR UPDATE status guard turns abort into no-op when DB row is already terminal",
        row?.status === "COMPLETED" && settlements.length === 0 && c1.resolved.length === 0 && c2.resolved.length === 0,
        `status=${row?.status} settlements=${settlements.length} resolved=${c1.resolved.length}/${c2.resolved.length}`,
      );
    }

    // -----------------------------------------------------------------------
    // T30: Unref'd timers allow natural Node event-loop exit without process.exit()
    // -----------------------------------------------------------------------
    console.log("\nT30: Active abort/watchdog timers are unref'd (natural process exit without clearing timers)");
    {
      const selfFile = fileURLToPath(import.meta.url);
      const result = await new Promise<{ exitedNaturally: boolean; exitCode: number | null; elapsedMs: number; output: string }>((resolve) => {
        const started = Date.now();
        const child = spawn(process.execPath, ["--import", "tsx", selfFile, "--t30-unref-child"], {
          cwd: process.cwd(),
          env: {
            ...process.env,
            DATABASE_URL: "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable",
          },
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let timedOut = false;
        child.stdout.on("data", (d) => { out += String(d); });
        child.stderr.on("data", (d) => { out += String(d); });
        const killTimer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, 5_500);
        child.on("close", (code) => {
          clearTimeout(killTimer);
          resolve({ exitedNaturally: !timedOut, exitCode: code, elapsedMs: Date.now() - started, output: out.trim() });
        });
      });

      check(
        "T30: active match armed unref'd noShowTimer and watchdogTimer (child exits naturally without clearing timers)",
        result.exitedNaturally && result.exitCode === 0 && result.output.includes("NATURAL_EXIT_READY"),
        `exitedNaturally=${result.exitedNaturally} code=${result.exitCode} elapsedMs=${result.elapsedMs} output=${result.output.slice(-200)}`,
      );
    }
  } finally {
    configureTimers?.({ noShowAbortMs: null, arcadeWatchdogMs: null, reconnectGraceMs: null });
    for (const c of clients) {
      c.socket.disconnect();
    }
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await pool.end();
  }

  console.log(`\nStage 4 Abort & Watchdog DB Safety: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => { });
  process.exit(1);
});

// Brick Breaker retains the client score submission and watchdog contract exercised here.
// Local PostgreSQL integration verification for Stage 1 casual 1v1 PvP match creation & escrow safety:
// T3 (2 players -> 1 DB match record, both removed from queue),
// T5 (idempotent createMatch retry via requestedMatchId -> escrow deducted once per player),
// T6 (restart: seeks cleared, no Coins held for seeks, ACTIVE match refunded once by recoverOrphanMatches),
// T10 (underfunded opponent -> valid player stays queued & loses nothing; error ONLY to underfunded player).
// Runs ONLY through guarded scripts/run-regression.mjs against loopback *_test PostgreSQL.
import "./require-disposable-test-database.ts";
import { BLITZ_CHESS_AUTHORITY_VERSION as chessVersion } from "@derasarium/shared";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { db, pool } from "../packages/server/src/db/client.ts";
import { ledgerEntries, matchesHistory, matchSettlements, users } from "../packages/server/src/db/schema.ts";
import { signSessionToken } from "../packages/server/src/auth/jwt.ts";
import { hashPassword } from "../packages/server/src/auth/password.ts";
import { attachMatchmaking, waitForMatchmakingStartup } from "../packages/server/src/matchmaking/index.ts";
import { createMatch, recoverOrphanMatches } from "../packages/server/src/matchmaking/matches.ts";
import * as queue from "../packages/server/src/matchmaking/queue.ts";
import type { MatchmakingSocket, MatchmakingSocketData } from "../packages/server/src/matchmaking/socketAuth.ts";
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

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await sleep(20);
  }
  return predicate();
}

type FakeEmitted = { event: string; payload: unknown };
function fakeSocket(userId: string, username: string): MatchmakingSocket & { emitted: FakeEmitted[] } {
  const emitted: FakeEmitted[] = [];
  return {
    id: `fake_${randomUUID()}`,
    handshake: { auth: { chessVersion } },
    connected: true,
    data: { userId, username, isGuest: false } as MatchmakingSocketData,
    emit(event: string, payload: unknown) {
      emitted.push({ event, payload });
      return true;
    },
    emitted,
  } as unknown as MatchmakingSocket & { emitted: FakeEmitted[] };
}

type TrackedClient = {
  userId: string;
  username: string;
  socket: ClientSocket;
  matched: Array<{ matchId: string; gameId: string; seed: number; opponentUsername: string }>;
  queueErrors: Array<{ message: string }>;
};

async function main() {
  const runPrefix = `pvp1_${randomUUID().slice(0, 8)}`;
  const passwordHash = await hashPassword("Stage1CheckPassword1!");
  const clients: TrackedClient[] = [];

  async function createUserWithCoins(suffix: string, coins: number): Promise<{ userId: string; username: string; token: string }> {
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
  const serverUrl = `http://127.0.0.1:${port}`;

  async function connectUser(user: { userId: string; username: string; token: string }): Promise<TrackedClient> {
    const socket = ioClient(serverUrl, {
      transports: ["websocket"],
      reconnection: false,
      auth: { token: user.token, chessVersion },
      extraHeaders: { origin: "http://127.0.0.1:5173" },
    });
    const tracked: TrackedClient = {
      userId: user.userId,
      username: user.username,
      socket,
      matched: [],
      queueErrors: [],
    };
    socket.on("matched", (payload) => tracked.matched.push(payload));
    socket.on("queueError", (payload) => tracked.queueErrors.push(payload));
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

  function clearQueueState(): void {
    const mod = queue as Record<string, unknown>;
    if (typeof mod.clearAllSeeks === "function") {
      (mod.clearAllSeeks as () => void)();
    }
  }

  try {
    // -----------------------------------------------------------------------
    // T3: Two matching funded players -> 1 DB match record, both removed from queue
    // -----------------------------------------------------------------------
    console.log("\nT3: Two matching players -> 1 DB match record, both removed from queue");
    {
      const u1 = await createUserWithCoins("t3a", 100);
      const u2 = await createUserWithCoins("t3b", 100);
      const c1 = await connectUser(u1);
      const c2 = await connectUser(u2);

      c1.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 10 });
      await waitUntil(() => queue.getPublicQueueState().some((e) => e.userId === u1.userId));
      c2.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 10 });

      const bothMatched = await waitUntil(() => c1.matched.length === 1 && c2.matched.length === 1);
      const matchId = c1.matched[0]?.matchId ?? "";
      const historyRows = matchId
        ? await db.select().from(matchesHistory).where(eq(matchesHistory.id, matchId))
        : [];
      const escrowRows = matchId
        ? await db.select().from(ledgerEntries).where(eq(ledgerEntries.reason, `stake_escrow:${matchId}`))
        : [];
      const b1 = await getBalances(u1.userId);
      const b2 = await getBalances(u2.userId);
      const remainingQueue = queue
        .getPublicQueueState()
        .filter((e) => e.userId === u1.userId || e.userId === u2.userId);

      check(
        "T3a: both players receive matched with the same matchId",
        bothMatched && matchId.length > 0 && c2.matched[0]?.matchId === matchId,
        `c1=${c1.matched.length} c2=${c2.matched.length}`,
      );
      check(
        "T3b: exactly 1 ACTIVE DB match row created and both players removed from queue",
        historyRows.length === 1 && historyRows[0].status === "ACTIVE" && remainingQueue.length === 0,
        `rows=${historyRows.length} status=${historyRows[0]?.status} remaining=${remainingQueue.length}`,
      );
      check(
        "T3c: escrow debited once per player (-10 Coins each)",
        escrowRows.length === 2 && b1.coins === 90 && b2.coins === 90,
        `escrowRows=${escrowRows.length} b1=${b1.coins} b2=${b2.coins}`,
      );

      // End-to-end Socket.IO T2 check: active match player cannot joinQueue
      const errorsBefore = c1.queueErrors.length;
      c1.socket.emit("joinQueue", { gameId: "blitz-chess", currency: "COINS", stake: 0 });
      const rejected = await waitUntil(() => c1.queueErrors.length > errorsBefore, 1_000);
      const stillNotQueued = !queue.getPublicQueueState().some((e) => e.userId === u1.userId);
      check(
        "T3d (e2e T2): user in ACTIVE match is rejected on joinQueue over Socket.IO",
        rejected && stillNotQueued,
        `rejected=${rejected} notQueued=${stillNotQueued}`,
      );

      // End-to-end Socket.IO T11 check: cancelQueue event removes seek
      const uCancel = await createUserWithCoins("t3c", 50);
      const cCancel = await connectUser(uCancel);
      cCancel.socket.emit("joinQueue", { gameId: "blitz-chess", currency: "COINS", stake: 5 });
      const entered = await waitUntil(() => queue.getPublicQueueState().some((e) => e.userId === uCancel.userId));
      (cCancel.socket as unknown as { emit: (e: string) => void }).emit("cancelQueue");
      const left = await waitUntil(() => !queue.getPublicQueueState().some((e) => e.userId === uCancel.userId), 1_000);
      check(
        "T3e (e2e T11): cancelQueue socket event removes active seek",
        entered && left,
        `entered=${entered} left=${left}`,
      );

      // Clean up T3 active match so it doesn't interfere with T6 orphan recovery count
      c1.socket.emit("submitScore", { matchId, score: 100, reason: "done" });
      c2.socket.emit("submitScore", { matchId, score: 50, reason: "done" });
      await sleep(200);
    }

    // -----------------------------------------------------------------------
    // T5: Idempotent createMatch retry via requestedMatchId -> escrow once
    // -----------------------------------------------------------------------
    console.log("\nT5: Idempotent createMatch retry via requestedMatchId");
    {
      const u1 = await createUserWithCoins("t5a", 100);
      const u2 = await createUserWithCoins("t5b", 100);
      const s1 = fakeSocket(u1.userId, u1.username);
      const s2 = fakeSocket(u2.userId, u2.username);
      const fixedId = `${runPrefix}_idempotent_${randomUUID().slice(0, 8)}`;

      const first = await createMatch(
        "blitz-chess",
        { socket: s1, userId: u1.userId, username: u1.username, currency: "COINS", stake: 25 },
        { socket: s2, userId: u2.userId, username: u2.username, currency: "COINS", stake: 25 },
        123456,
        fixedId,
      );
      const retry = await createMatch(
        "blitz-chess",
        { socket: s1, userId: u1.userId, username: u1.username, currency: "COINS", stake: 25 },
        { socket: s2, userId: u2.userId, username: u2.username, currency: "COINS", stake: 25 },
        123456,
        fixedId,
      );

      const escrowRows = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.reason, `stake_escrow:${fixedId}`));
      const b1 = await getBalances(u1.userId);
      const b2 = await getBalances(u2.userId);
      const s1MatchedCount = s1.emitted.filter((e) => e.event === "matched").length;
      const s2MatchedCount = s2.emitted.filter((e) => e.event === "matched").length;

      check(
        "T5a: sequential retry with same requestedMatchId is idempotent (escrow once, 1 matched event)",
        first === fixedId &&
          retry === null &&
          escrowRows.length === 2 &&
          b1.coins === 75 &&
          b2.coins === 75 &&
          s1MatchedCount === 1 &&
          s2MatchedCount === 1,
        `first=${first} retry=${retry} escrowRows=${escrowRows.length} b1=${b1.coins} b2=${b2.coins} matched=${s1MatchedCount}/${s2MatchedCount}`,
      );

      // Concurrent retry with identical requestedMatchId
      const u3 = await createUserWithCoins("t5c", 100);
      const u4 = await createUserWithCoins("t5d", 100);
      const s3 = fakeSocket(u3.userId, u3.username);
      const s4 = fakeSocket(u4.userId, u4.username);
      const fixedId2 = `${runPrefix}_idemp_conc_${randomUUID().slice(0, 8)}`;

      const [rA, rB] = await Promise.all([
        createMatch(
          "brick-breaker",
          { socket: s3, userId: u3.userId, username: u3.username, currency: "COINS", stake: 25 },
          { socket: s4, userId: u4.userId, username: u4.username, currency: "COINS", stake: 25 },
          654321,
          fixedId2,
        ),
        createMatch(
          "brick-breaker",
          { socket: s3, userId: u3.userId, username: u3.username, currency: "COINS", stake: 25 },
          { socket: s4, userId: u4.userId, username: u4.username, currency: "COINS", stake: 25 },
          654321,
          fixedId2,
        ),
      ]);
      const escrowRows2 = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.reason, `stake_escrow:${fixedId2}`));
      const b3 = await getBalances(u3.userId);
      const b4 = await getBalances(u4.userId);
      const winners = [rA, rB].filter((id) => id === fixedId2);

      check(
        "T5b: concurrent retry with same requestedMatchId creates 1 match and escrows exactly once",
        winners.length === 1 && escrowRows2.length === 2 && b3.coins === 75 && b4.coins === 75,
        `results=[${rA},${rB}] escrowRows=${escrowRows2.length} b3=${b3.coins} b4=${b4.coins}`,
      );
    }

    // -----------------------------------------------------------------------
    // T6: Restart behavior — seeks gone, no Coins held for seeks, ACTIVE refunded once
    // -----------------------------------------------------------------------
    console.log("\nT6: Restart behavior — seeks cleared & ACTIVE match refunded once");
    {
      const seeker = await createUserWithCoins("t6_seek", 100);
      const r1 = await createUserWithCoins("t6_r1", 100);
      const r2 = await createUserWithCoins("t6_r2", 100);

      const cSeeker = await connectUser(seeker);
      cSeeker.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 20 });
      await waitUntil(() => queue.getPublicQueueState().some((e) => e.userId === seeker.userId));
      const seekerBalanceWhileQueued = await getBalances(seeker.userId);
      check(
        "T6a: waiting seek holds 0 Coins in ledger",
        seekerBalanceWhileQueued.coins === 100,
        `balance=${seekerBalanceWhileQueued.coins}`,
      );

      const sR1 = fakeSocket(r1.userId, r1.username);
      const sR2 = fakeSocket(r2.userId, r2.username);
      const activeId = await createMatch(
        "brick-breaker",
        { socket: sR1, userId: r1.userId, username: r1.username, currency: "COINS", stake: 30 },
        { socket: sR2, userId: r2.userId, username: r2.username, currency: "COINS", stake: 30 },
        777777,
      );
      const r1BeforeRecover = await getBalances(r1.userId);
      const r2BeforeRecover = await getBalances(r2.userId);

      // Simulate restart: in-memory seeks cleared + recoverOrphanMatches() runs on boot
      clearQueueState();
      const recoveredFirst = await recoverOrphanMatches();
      const recoveredSecond = await recoverOrphanMatches();

      const matchRow = activeId
        ? await db.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, activeId) })
        : undefined;
      const settlementRow = activeId
        ? await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, activeId) })
        : undefined;
      const r1After = await getBalances(r1.userId);
      const r2After = await getBalances(r2.userId);
      const seekerAfter = await getBalances(seeker.userId);

      check(
        "T6b: restart refunds ACTIVE match once via recoverOrphanMatches and marks INTERRUPTED/VOIDED",
        Boolean(activeId) &&
          r1BeforeRecover.coins === 70 &&
          r2BeforeRecover.coins === 70 &&
          recoveredFirst >= 1 &&
          recoveredSecond === 0 &&
          matchRow?.status === "INTERRUPTED" &&
          settlementRow?.status === "VOIDED" &&
          r1After.coins === 100 &&
          r2After.coins === 100 &&
          seekerAfter.coins === 100,
        `rec1=${recoveredFirst} rec2=${recoveredSecond} status=${matchRow?.status} settlement=${settlementRow?.status} r1=${r1After.coins} r2=${r2After.coins}`,
      );
    }

    // -----------------------------------------------------------------------
    // T10: Underfunded opponent -> valid player stays queued & loses nothing;
    //      queueError sent ONLY to underfunded player (tested in both seat orders)
    // -----------------------------------------------------------------------
    console.log("\nT10: Underfunded player rejected; funded player stays queued & error-free");
    {
      // Order A: Funded queues first (Player 1), Broke queues second (Player 2)
      const funded1 = await createUserWithCoins("t10_f1", 100);
      const broke1 = await createUserWithCoins("t10_b1", 0);
      const funded2 = await createUserWithCoins("t10_f2", 100);

      const cFunded1 = await connectUser(funded1);
      const cBroke1 = await connectUser(broke1);
      const cFunded2 = await connectUser(funded2);

      cFunded1.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 50 });
      await waitUntil(() => queue.getPublicQueueState().some((e) => e.userId === funded1.userId));

      cBroke1.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 50 });
      const brokeGotError = await waitUntil(() => cBroke1.queueErrors.length > 0, 2_000);
      await sleep(150);

      const funded1BalanceAfterFail = await getBalances(funded1.userId);
      const broke1BalanceAfterFail = await getBalances(broke1.userId);
      const queueAfterFail = queue.getPublicQueueState();
      const funded1StillQueued = queueAfterFail.some(
        (e) => e.userId === funded1.userId && e.gameId === "brick-breaker" && e.stake === 50,
      );
      const broke1InQueue = queueAfterFail.some((e) => e.userId === broke1.userId);

      check(
        "T10a: underfunded player (P2) receives queueError; funded player (P1) receives NO queueError",
        brokeGotError && cFunded1.queueErrors.length === 0,
        `brokeErrors=${cBroke1.queueErrors.length} fundedErrors=${cFunded1.queueErrors.length}`,
      );
      check(
        "T10b: funded player (P1) stays queued and loses 0 Coins; underfunded player (P2) is not queued",
        funded1StillQueued &&
          !broke1InQueue &&
          cFunded1.matched.length === 0 &&
          funded1BalanceAfterFail.coins === 100 &&
          broke1BalanceAfterFail.coins === 0,
        `fundedQueued=${funded1StillQueued} brokeQueued=${broke1InQueue} fundedCoins=${funded1BalanceAfterFail.coins}`,
      );

      // Now a second funded player joins -> should immediately match with still-queued funded1!
      cFunded2.socket.emit("joinQueue", { gameId: "brick-breaker", currency: "COINS", stake: 50 });
      const matchedFollowup = await waitUntil(() => cFunded1.matched.length === 1 && cFunded2.matched.length === 1, 2_000);
      const f1AfterMatch = await getBalances(funded1.userId);
      const f2AfterMatch = await getBalances(funded2.userId);
      check(
        "T10c: still-queued funded player (P1) pairs cleanly with next funded player",
        matchedFollowup &&
          cFunded1.matched[0]?.matchId === cFunded2.matched[0]?.matchId &&
          f1AfterMatch.coins === 50 &&
          f2AfterMatch.coins === 50,
        `matched=${matchedFollowup} f1=${f1AfterMatch.coins} f2=${f2AfterMatch.coins}`,
      );

      // Order B: Broke queues first (Player 1), Funded queues second (Player 2)
      const broke2 = await createUserWithCoins("t10_b2", 0);
      const funded3 = await createUserWithCoins("t10_f3", 100);
      const cBroke2 = await connectUser(broke2);
      const cFunded3 = await connectUser(funded3);

      cBroke2.socket.emit("joinQueue", { gameId: "stack-tower", currency: "COINS", stake: 50 });
      await waitUntil(() => queue.getPublicQueueState().some((e) => e.userId === broke2.userId));
      cFunded3.socket.emit("joinQueue", { gameId: "stack-tower", currency: "COINS", stake: 50 });

      const broke2GotError = await waitUntil(() => cBroke2.queueErrors.length > 0, 2_000);
      await sleep(150);
      const f3Balance = await getBalances(funded3.userId);
      const qAfterB = queue.getPublicQueueState();
      const funded3StillQueued = qAfterB.some(
        (e) => e.userId === funded3.userId && e.gameId === "stack-tower" && e.stake === 50,
      );
      const broke2StillQueued = qAfterB.some((e) => e.userId === broke2.userId);

      check(
        "T10d: reversed seat order (P1 underfunded, P2 funded) re-enqueues ONLY funded P2 and errors ONLY broke P1",
        broke2GotError &&
          cFunded3.queueErrors.length === 0 &&
          funded3StillQueued &&
          !broke2StillQueued &&
          f3Balance.coins === 100,
        `broke2Err=${cBroke2.queueErrors.length} f3Err=${cFunded3.queueErrors.length} f3Queued=${funded3StillQueued} b2Queued=${broke2StillQueued} f3Coins=${f3Balance.coins}`,
      );
    }
  } finally {
    for (const c of clients) {
      c.socket.disconnect();
    }
    clearQueueState();
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await pool.end();
  }

  console.log(`\nStage 1 Match Creation DB Safety: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => {});
  process.exit(1);
});

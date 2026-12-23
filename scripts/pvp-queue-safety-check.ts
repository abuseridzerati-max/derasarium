// DB-free verification for Stage 1 casual 1v1 PvP queue & pairing safety:
// T1 (double Play / cross-bucket single seek), T2 (active/in-flight match guard),
// T4 (concurrent pairing lock with 3 players), T11 (cancelQueue), T12 (seek TTL expiry).
// Deliberately imports NO database modules and uses only games in GAME_MANIFESTS.
import * as queue from "../packages/server/src/matchmaking/queue.ts";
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

type Emitted = { event: string; payload: unknown };
type FakeSocket = MatchmakingSocket & { emitted: Emitted[] };

let nextSocketSeq = 1;
const createdSockets: FakeSocket[] = [];
function fakeSocket(userId: string, username: string, isGuest = false): FakeSocket {
  const emitted: Emitted[] = [];
  const socket = {
    id: `sock_${nextSocketSeq++}`,
    connected: true,
    data: { userId, username, isGuest } as MatchmakingSocketData,
    emit(event: string, payload: unknown) {
      emitted.push({ event, payload });
      return true;
    },
    emitted,
  };
  const fake = socket as unknown as FakeSocket;
  createdSockets.push(fake);
  return fake;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type JoinDeps = {
  isUserBusy?: (userId: string) => boolean;
  launchMatch?: (
    gameId: string,
    a: queue.QueueEntry,
    b: queue.QueueEntry,
  ) => Promise<{ matchId: string | null; insufficientUserIds?: string[] }>;
  clearPendingInvites?: (a: MatchmakingSocket, b: MatchmakingSocket) => void;
};

// Calls Stage 1 handleJoinQueue when present; falls back to legacy enqueue+tryPair
// so the test can run against unmodified code and demonstrate pre-fix failures.
async function runJoinQueue(
  socket: FakeSocket,
  payload: { gameId: string; currency?: "COINS"; stake?: number },
  deps: JoinDeps = {},
): Promise<void> {
  const mod = queue as Record<string, unknown>;
  if (typeof mod.handleJoinQueue === "function") {
    await (mod.handleJoinQueue as (s: MatchmakingSocket, p: unknown, d?: JoinDeps) => Promise<void>)(
      socket,
      payload,
      deps,
    );
    return;
  }

  // Legacy path mirroring pre-Stage-1 packages/server/src/matchmaking/index.ts:123-129
  const currency = payload.currency ?? "COINS";
  const stake = payload.stake ?? 0;
  queue.enqueue(payload.gameId, socket, currency, stake);
  const pair = queue.tryPair(payload.gameId, currency, stake);
  if (pair && deps.launchMatch) {
    await deps.launchMatch(payload.gameId, pair[0], pair[1]);
  }
}

function clearQueueState(): void {
  const mod = queue as Record<string, unknown>;
  if (typeof mod.clearAllSeeks === "function") {
    (mod.clearAllSeeks as () => void)();
    return;
  }
  for (const s of createdSockets) {
    queue.removeFromQueue(s);
  }
}

async function main() {
  const mod = queue as Record<string, unknown>;

  // -------------------------------------------------------------------------
  // T1: One active seek per user across ALL buckets
  // -------------------------------------------------------------------------
  console.log("\nT1: One active seek per user across all buckets");
  {
    clearQueueState();
    const u1 = fakeSocket("t1_user", "PlayerT1");
    await runJoinQueue(u1, { gameId: "space-blaster", currency: "COINS", stake: 0 });
    await runJoinQueue(u1, { gameId: "space-blaster", currency: "COINS", stake: 0 });
    const afterSameBucket = queue.getPublicQueueState().filter((e) => e.userId === "t1_user");
    check(
      "T1a: same user + same bucket keeps exactly 1 seek (dedup/replace preserved)",
      afterSameBucket.length === 1 && afterSameBucket[0].gameId === "space-blaster" && afterSameBucket[0].stake === 0,
      `seeks=${afterSameBucket.length}`,
    );

    const errorsBefore = u1.emitted.filter((e) => e.event === "queueError").length;
    await runJoinQueue(u1, { gameId: "penalty-clash", currency: "COINS", stake: 0 });
    const afterDiffGame = queue.getPublicQueueState().filter((e) => e.userId === "t1_user");
    const errorsAfterDiffGame = u1.emitted.filter((e) => e.event === "queueError").length;
    check(
      "T1b: same user + different game rejects with queueError and preserves original seek",
      errorsAfterDiffGame === errorsBefore + 1 &&
        afterDiffGame.length === 1 &&
        afterDiffGame[0].gameId === "space-blaster",
      `errors=${errorsAfterDiffGame - errorsBefore} seeks=${JSON.stringify(afterDiffGame.map((s) => `${s.gameId}:${s.stake}`))}`,
    );

    await runJoinQueue(u1, { gameId: "space-blaster", currency: "COINS", stake: 25 });
    const afterDiffStake = queue.getPublicQueueState().filter((e) => e.userId === "t1_user");
    const errorsAfterDiffStake = u1.emitted.filter((e) => e.event === "queueError").length;
    check(
      "T1c: same user + different stake rejects with queueError and preserves original seek",
      errorsAfterDiffStake === errorsAfterDiffGame + 1 &&
        afterDiffStake.length === 1 &&
        afterDiffStake[0].stake === 0,
      `errors=${errorsAfterDiffStake - errorsAfterDiffGame} seeks=${JSON.stringify(afterDiffStake.map((s) => `${s.gameId}:${s.stake}`))}`,
    );

    queue.removeFromQueue(u1);
  }

  // -------------------------------------------------------------------------
  // T2: Block joinQueue for users in active match or in-flight createMatch
  // -------------------------------------------------------------------------
  console.log("\nT2: Block joinQueue while in active match or in-flight createMatch");
  {
    clearQueueState();
    const activeUsers = new Set<string>(["t2_active"]);
    const activeSock = fakeSocket("t2_active", "ActivePlayer");
    await runJoinQueue(
      activeSock,
      { gameId: "space-blaster", currency: "COINS", stake: 0 },
      { isUserBusy: (uid) => activeUsers.has(uid) },
    );
    const activeInQueue = queue.getPublicQueueState().some((e) => e.userId === "t2_active");
    check(
      "T2a: user in active match is rejected with queueError and not enqueued",
      !activeInQueue && activeSock.emitted.some((e) => e.event === "queueError"),
      `inQueue=${activeInQueue} errors=${activeSock.emitted.filter((e) => e.event === "queueError").length}`,
    );

    // In-flight createMatch guard: while createMatch(p1, p2) is awaiting, p1 tries to joinQueue again
    clearQueueState();
    const p1 = fakeSocket("t2_p1", "InFlightP1");
    const p1SecondClick = fakeSocket("t2_p1", "InFlightP1");
    const p2 = fakeSocket("t2_p2", "InFlightP2");
    const busy = new Set<string>();
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let createStarted = false;

    const launchMatch = async (_gameId: string, a: queue.QueueEntry, b: queue.QueueEntry) => {
      createStarted = true;
      busy.add(a.userId);
      busy.add(b.userId);
      await createGate;
      return { matchId: `m_${a.userId}_${b.userId}` };
    };

    await runJoinQueue(p1, { gameId: "space-blaster", currency: "COINS", stake: 0 }, { isUserBusy: (u) => busy.has(u), launchMatch });
    const p2Promise = runJoinQueue(p2, { gameId: "space-blaster", currency: "COINS", stake: 0 }, { isUserBusy: (u) => busy.has(u), launchMatch });
    await sleep(20);
    const midFlightJoin = runJoinQueue(
      p1SecondClick,
      { gameId: "space-blaster", currency: "COINS", stake: 0 },
      { isUserBusy: (u) => busy.has(u), launchMatch },
    );
    await sleep(20);
    releaseCreate();
    await Promise.all([p2Promise, midFlightJoin]);

    const p1Requeued = queue.getPublicQueueState().some((e) => e.userId === "t2_p1");
    check(
      "T2b: user in in-flight createMatch is rejected with queueError and not enqueued",
      createStarted && !p1Requeued && p1SecondClick.emitted.some((e) => e.event === "queueError"),
      `started=${createStarted} requeued=${p1Requeued} errors=${p1SecondClick.emitted.filter((e) => e.event === "queueError").length}`,
    );
  }

  // -------------------------------------------------------------------------
  // T4: Concurrent pairing runs with 3 waiting players — nobody in two games
  // -------------------------------------------------------------------------
  console.log("\nT4: Concurrent pairing lock with 3 waiting players");
  {
    clearQueueState();
    const p1 = fakeSocket("t4_p1", "P1");
    const p1SecondTab = fakeSocket("t4_p1", "P1");
    const p2 = fakeSocket("t4_p2", "P2");
    const p3 = fakeSocket("t4_p3", "P3");
    const inActiveOrFlight = new Set<string>();
    const createdMatches: Array<[string, string]> = [];

    const launchMatch = async (_gameId: string, a: queue.QueueEntry, b: queue.QueueEntry) => {
      inActiveOrFlight.add(a.userId);
      inActiveOrFlight.add(b.userId);
      // Simulate async DB transaction latency during pairing
      await sleep(50);
      createdMatches.push([a.userId, b.userId]);
      return { matchId: `t4_match_${createdMatches.length}` };
    };
    const deps: JoinDeps = {
      isUserBusy: (uid) => inActiveOrFlight.has(uid),
      launchMatch,
    };

    // P1 is waiting; P2 joins (triggers createMatch(P1, P2)), while concurrently
    // P1's second tab clicks Play again and P3 joins the same bucket.
    await runJoinQueue(p1, { gameId: "space-blaster", currency: "COINS", stake: 0 }, deps);
    await Promise.all([
      runJoinQueue(p2, { gameId: "space-blaster", currency: "COINS", stake: 0 }, deps),
      (async () => {
        await sleep(5);
        await runJoinQueue(p1SecondTab, { gameId: "space-blaster", currency: "COINS", stake: 0 }, deps);
      })(),
      (async () => {
        await sleep(10);
        await runJoinQueue(p3, { gameId: "space-blaster", currency: "COINS", stake: 0 }, deps);
      })(),
    ]);

    const appearances = new Map<string, number>();
    for (const [a, b] of createdMatches) {
      appearances.set(a, (appearances.get(a) ?? 0) + 1);
      appearances.set(b, (appearances.get(b) ?? 0) + 1);
    }
    const maxPerUser = Math.max(0, ...appearances.values());
    const remaining = queue.getPublicQueueState().filter((e) => e.userId.startsWith("t4_"));

    check(
      "T4a: concurrent matchmaking with 3 players creates at most 1 match and never double-matches any player",
      createdMatches.length === 1 && maxPerUser === 1,
      `matches=${JSON.stringify(createdMatches)} maxPerUser=${maxPerUser}`,
    );
    check(
      "T4b: 3rd player (P3) stays queued safely after concurrent race",
      remaining.length === 1 && remaining[0].userId === "t4_p3",
      `remaining=${JSON.stringify(remaining.map((r) => r.userId))}`,
    );

    // Second concurrency scenario: 3 distinct players join simultaneously
    clearQueueState();
    const q1 = fakeSocket("t4_q1", "Q1");
    const q2 = fakeSocket("t4_q2", "Q2");
    const q3 = fakeSocket("t4_q3", "Q3");
    const qBusy = new Set<string>();
    const qMatches: Array<[string, string]> = [];
    const qDeps: JoinDeps = {
      isUserBusy: (uid) => qBusy.has(uid),
      launchMatch: async (_g, a, b) => {
        qBusy.add(a.userId);
        qBusy.add(b.userId);
        await sleep(30);
        qMatches.push([a.userId, b.userId]);
        return { matchId: `q_match_${qMatches.length}` };
      },
    };
    await Promise.all([
      runJoinQueue(q1, { gameId: "blitz-chess", currency: "COINS", stake: 0 }, qDeps),
      runJoinQueue(q2, { gameId: "blitz-chess", currency: "COINS", stake: 0 }, qDeps),
      runJoinQueue(q3, { gameId: "blitz-chess", currency: "COINS", stake: 0 }, qDeps),
    ]);
    const qRemaining = queue.getPublicQueueState().filter((e) => e.userId.startsWith("t4_q"));
    const qPairUnique = qMatches.length === 1 && qMatches[0][0] !== qMatches[0][1];
    check(
      "T4c: 3 simultaneous distinct joins produce 1 pair and 1 waiting player",
      qPairUnique && qRemaining.length === 1 && !qMatches[0].includes(qRemaining[0].userId),
      `matches=${JSON.stringify(qMatches)} remaining=${JSON.stringify(qRemaining.map((r) => r.userId))}`,
    );
  }

  // -------------------------------------------------------------------------
  // T11: cancelQueue removes the seek
  // -------------------------------------------------------------------------
  console.log("\nT11: cancelQueue removes seek cleanly");
  {
    clearQueueState();
    const u11 = fakeSocket("t11_user", "CancelUser");
    let changeNotifications = 0;
    queue.setOnQueueChange(() => {
      changeNotifications++;
    });

    await runJoinQueue(u11, { gameId: "space-blaster", currency: "COINS", stake: 10 });
    const queuedBefore = queue.getPublicQueueState().some((e) => e.userId === "t11_user");
    const notificationsBeforeCancel = changeNotifications;

    const hasCancel = typeof mod.handleCancelQueue === "function";
    if (hasCancel) {
      (mod.handleCancelQueue as (s: MatchmakingSocket) => boolean)(u11);
    }

    const queuedAfter = queue.getPublicQueueState().some((e) => e.userId === "t11_user");
    check(
      "T11a: handleCancelQueue removes active seek and broadcasts queue change",
      hasCancel && queuedBefore && !queuedAfter && changeNotifications > notificationsBeforeCancel,
      `hasCancel=${hasCancel} before=${queuedBefore} after=${queuedAfter}`,
    );

    // After cancelling, user can enqueue in a different game without conflict
    const errorsBefore = u11.emitted.filter((e) => e.event === "queueError").length;
    await runJoinQueue(u11, { gameId: "blitz-chess", currency: "COINS", stake: 0 });
    const newSeek = queue.getPublicQueueState().find((e) => e.userId === "t11_user");
    check(
      "T11b: after cancelQueue, user can start a new seek in a different game",
      hasCancel &&
        u11.emitted.filter((e) => e.event === "queueError").length === errorsBefore &&
        newSeek?.gameId === "blitz-chess",
      `newSeek=${newSeek?.gameId}`,
    );
    queue.setOnQueueChange(null);
  }

  // -------------------------------------------------------------------------
  // T12: Seek expires automatically after configurable TTL
  // -------------------------------------------------------------------------
  console.log("\nT12: Seek expires after configurable TTL");
  {
    clearQueueState();
    const hasConfig = typeof mod.configureQueueForTests === "function";
    try {
      if (hasConfig) {
        (mod.configureQueueForTests as (o: { seekTtlMs?: number | null }) => void)({ seekTtlMs: 80 });
      }
      const u12 = fakeSocket("t12_user", "ExpiringUser");
      await runJoinQueue(u12, { gameId: "space-blaster", currency: "COINS", stake: 0 });
      const presentInitially = queue.getPublicQueueState().some((e) => e.userId === "t12_user");

      await sleep(170);
      const stillPresent = queue.getPublicQueueState().some((e) => e.userId === "t12_user");
      const notified = u12.emitted.some((e) => e.event === "queueExpired" || e.event === "queueError");

      check(
        "T12a: seek is removed automatically after TTL expires",
        hasConfig && presentInitially && !stillPresent,
        `hasConfig=${hasConfig} initial=${presentInitially} stillPresent=${stillPresent}`,
      );
      check(
        "T12b: player is notified when seek expires",
        hasConfig && notified,
        `events=${JSON.stringify(u12.emitted.map((e) => e.event))}`,
      );
    } finally {
      if (hasConfig) {
        (mod.configureQueueForTests as (o: { seekTtlMs?: number | null }) => void)({ seekTtlMs: null });
      }
      clearQueueState();
    }
  }

  console.log(`\nStage 1 Queue Safety: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

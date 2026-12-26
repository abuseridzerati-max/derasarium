// DB-free behavioral & static-invariant verification suite for matchmaking liquidity
// (Live Lobby Counts, Co-Primary Private Invite CTA, and 25-Second Queue Timeout UX).
// Run: npx tsx scripts/matchmaking-liquidity-check.ts

// Force unreachable DB URL before importing any server route module to prove zero DB polling.
process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable";
process.env.NODE_ENV = "test";
process.env.APP_ENV = "test";
process.env.JWT_SECRET ||= "local-regression-only-not-a-hosted-signing-key";

import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import express from "express";
import { Server as SocketIOServer } from "socket.io";
import { io as createSocketClient } from "socket.io-client";
import {
  GAME_MANIFESTS,
  LOBBY_QUEUE_TIMEOUT_MS,
  type LobbyCountsPayload,
  type QueueStateEntry,
  type QueueStateUpdatePayload,
} from "../packages/shared/src/index";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";
import {
  QUEUE_TIMEOUT_MS,
  buildLobbyCountSummaryItems,
  createQueueTimeoutState,
  formatElapsedClock,
  freeWaitingCount,
  guestDisplayId,
  freeAlternatives,
  pickSwitchLobbyStake,
  reduceQueueTimeoutState,
  selectPopulatedAlternatives,
} from "../packages/client/src/matchmaking/lobbyState";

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

function makeMockSocket(userId: string, username: string, isGuest = false): {
  socket: MatchmakingSocket;
  events: Array<{ event: string; payload: unknown }>;
} {
  const events: Array<{ event: string; payload: unknown }> = [];
  const socket = {
    id: `sock_${userId}`,
    connected: true,
    data: { userId, username, isGuest, readyAck: true },
    emit(event: string, payload?: unknown) {
      events.push({ event, payload });
      return true;
    },
  } as unknown as MatchmakingSocket;
  return { socket, events };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return predicate();
}

async function run(): Promise<void> {
  // Dynamically import server ESM modules together so queue.ts, lobbyCounts.ts, and
  // routes/matches.ts share one single ESM module graph with DATABASE_URL already locked.
  const {
    clearAllSeeks,
    configureQueueForTests,
    enqueue,
    getLobbyCountsSnapshot,
    getPublicQueueState,
    handleJoinQueue,
    handleCancelQueue,
    handleExtendQueue,
    removeFromQueue,
    setOnQueueChange,
    tryPair,
  } = await import("../packages/server/src/matchmaking/queue");
  const { emitLobbyCountsSnapshot } = await import("../packages/server/src/matchmaking/lobbyCounts");
  const { matchesRouter } = await import("../packages/server/src/routes/matches");

  console.log("\n=== Behavioral Tests: Live Lobby Counts, Queue Extension & Timeout State ===\n");

  // -------------------------------------------------------------------------
  // 1. In-memory per-game lobby counts & mutations (queue.ts)
  // -------------------------------------------------------------------------
  clearAllSeeks();
  const emptySnap = getLobbyCountsSnapshot(1_700_000_000_000);
  check(
    "getLobbyCountsSnapshot initializes all 13 registered games to 0 with totalWaiting=0",
    GAME_MANIFESTS.every((m) => emptySnap.counts[m.id] === 0) &&
      Object.keys(emptySnap.counts).length === GAME_MANIFESTS.length &&
      emptySnap.totalWaiting === 0 &&
      emptySnap.updatedAt === 1_700_000_000_000,
    `keys=${Object.keys(emptySnap.counts).length}, total=${emptySnap.totalWaiting}`,
  );

  // Simultaneous clicks can both see an empty lobby. Only the first socket owns the search.
  for (const guest of [true, false]) {
    const label = guest ? "guest" : "account";
    const first = makeMockSocket(label, "Player", guest);
    const second = makeMockSocket(label, "Player", guest);
    Object.assign(second.socket, { id: "other_" + label });
    const request = { gameId: "neon-snake", currency: "COINS" as const, stake: 0 };
    await Promise.all([handleJoinQueue(first.socket, request), handleJoinQueue(second.socket, request)]);
    const active = getPublicQueueState();
    check(label + " concurrent search keeps first owner and rejects duplicate",
      active.length === 1 && active[0].socketId === first.socket.id &&
      second.events.some(e => e.event === "queueError"));
    check(label + " non-owner cannot cancel the active search",
      !handleCancelQueue(second.socket) && getPublicQueueState()[0]?.socketId === first.socket.id);
    check(label + " owner can cancel", handleCancelQueue(first.socket) && getPublicQueueState().length === 0);
    await handleJoinQueue(second.socket, request);
    removeFromQueue(first.socket);
    check(label + " late cancel from former owner preserves replacement",
      !handleCancelQueue(first.socket) && getPublicQueueState()[0]?.socketId === second.socket.id);
    removeFromQueue(second.socket);
    clearAllSeeks();
  }

  let changeNotifications = 0;
  setOnQueueChange(() => {
    changeNotifications++;
  });

  const u1 = makeMockSocket("u1", "alpha");
  const u2 = makeMockSocket("u2", "bravo");
  const u3 = makeMockSocket("u3", "charlie");
  const u4 = makeMockSocket("u4", "delta");

  enqueue("blitz-chess", u1.socket, "COINS", 0);
  enqueue("blitz-chess", u2.socket, "COINS", 50);
  enqueue("stack-tower", u3.socket, "COINS", 0);
  enqueue("blitz-chess", u4.socket, "COINS", 0);

  const multiSnap = getLobbyCountsSnapshot();
  check(
    "getLobbyCountsSnapshot sums waiting entries across all stake buckets per game",
    multiSnap.counts["blitz-chess"] === 3 &&
      multiSnap.counts["stack-tower"] === 1 &&
      multiSnap.counts["checkers"] === 0 &&
      multiSnap.totalWaiting === 4,
    `chess=${multiSnap.counts["blitz-chess"]}, tower=${multiSnap.counts["stack-tower"]}, total=${multiSnap.totalWaiting}`,
  );

  const beforePairNotifies = changeNotifications;
  const paired = tryPair("blitz-chess", "COINS", 0);
  const afterPairSnap = getLobbyCountsSnapshot();
  check(
    "tryPair decrements waiting count by 2 and triggers onQueueChange",
    Boolean(paired) &&
      afterPairSnap.counts["blitz-chess"] === 1 &&
      afterPairSnap.totalWaiting === 2 &&
      changeNotifications > beforePairNotifies,
    `chess=${afterPairSnap.counts["blitz-chess"]}, total=${afterPairSnap.totalWaiting}`,
  );

  handleCancelQueue(u2.socket);
  removeFromQueue(u3.socket);
  const afterRemoveSnap = getLobbyCountsSnapshot();
  check(
    "handleCancelQueue and removeFromQueue decrement counts back to 0",
    afterRemoveSnap.counts["blitz-chess"] === 0 &&
      afterRemoveSnap.counts["stack-tower"] === 0 &&
      afterRemoveSnap.totalWaiting === 0,
    `total=${afterRemoveSnap.totalWaiting}`,
  );

  // -------------------------------------------------------------------------
  // 2. handleExtendQueue preserves FIFO position & re-arms seek TTL
  // -------------------------------------------------------------------------
  clearAllSeeks();
  configureQueueForTests({ seekTtlMs: 90 });
  try {
    const extA = makeMockSocket("extA", "extend_alpha");
    const extB = makeMockSocket("extB", "expire_bravo");
    const lateC = makeMockSocket("lateC", "late_charlie");

    enqueue("stack-tower", extA.socket, "COINS", 0);
    enqueue("checkers", extB.socket, "COINS", 0);
    await new Promise((r) => setTimeout(r, 45));

    const extended = handleExtendQueue(extA.socket);
    // Reject spoofed/non-owning socket attempt
    const spoofSocket = makeMockSocket("extA", "extend_alpha");
    const spoofExtended = handleExtendQueue(spoofSocket.socket);

    enqueue("stack-tower", lateC.socket, "COINS", 0);

    await new Promise((r) => setTimeout(r, 65));

    const afterTtlSnap = getLobbyCountsSnapshot();
    const pairFifo = tryPair("stack-tower", "COINS", 0);
    check(
      "handleExtendQueue re-arms TTL for owner, blocks non-owning socket, and preserves FIFO position ahead of later joiner",
      extended === true &&
        spoofExtended === false &&
        afterTtlSnap.counts["checkers"] === 0 &&
        extB.events.some((e) => e.event === "queueExpired") &&
        Boolean(pairFifo) &&
        pairFifo![0].userId === "extA" &&
        pairFifo![1].userId === "lateC",
      `extended=${extended}, spoof=${spoofExtended}, checkers=${afterTtlSnap.counts["checkers"]}, first=${pairFifo?.[0]?.userId}`,
    );
  } finally {
    configureQueueForTests({ seekTtlMs: null });
    clearAllSeeks();
    setOnQueueChange(null);
  }

  // -------------------------------------------------------------------------
  // 3. REST Snapshot GET /api/matches/lobby-counts (Zero DB Queries, Before /:id)
  // -------------------------------------------------------------------------
  const app = express();
  app.use("/api/matches", matchesRouter);
  const httpServer = createServer(app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const port = (httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const restU1 = makeMockSocket("rest1", "rest_user_1");
    enqueue("prism-drop", restU1.socket, "COINS", 0);

    const res1 = await fetch(`${baseUrl}/api/matches/lobby-counts`);
    const body1 = (await res1.json()) as LobbyCountsPayload;
    const raw1 = JSON.stringify(body1);

    handleCancelQueue(restU1.socket);
    const res2 = await fetch(`${baseUrl}/api/matches/lobby-counts`);
    const body2 = (await res2.json()) as LobbyCountsPayload;

    check(
      "GET /api/matches/lobby-counts returns 200, Cache-Control: no-store, zero DB queries, zero PII, and live updates",
      res1.status === 200 &&
        res1.headers.get("cache-control") === "no-store" &&
        body1.counts?.["prism-drop"] === 1 &&
        body1.totalWaiting === 1 &&
        typeof body1.updatedAt === "number" &&
        !raw1.includes("rest_user_1") &&
        !raw1.includes("rest1") &&
        res2.status === 200 &&
        body2.counts?.["prism-drop"] === 0 &&
        body2.totalWaiting === 0,
      `status1=${res1.status}, cc=${res1.headers.get("cache-control")}, count1=${body1.counts?.["prism-drop"]}, count2=${body2.counts?.["prism-drop"]}`,
    );
  } finally {
    clearAllSeeks();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  // -------------------------------------------------------------------------
  // 4. Socket.IO Real-Time Broadcast (lobby:counts + enriched queueStateUpdate)
  // -------------------------------------------------------------------------
  const ioHttp = createServer();
  const ioServer = new SocketIOServer(ioHttp, { cors: { origin: "*" } });
  setOnQueueChange(() => {
    emitLobbyCountsSnapshot(ioServer);
  });
  ioServer.on("connection", (sock) => {
    emitLobbyCountsSnapshot(sock);
  });
  await new Promise<void>((resolve) => ioHttp.listen(0, "127.0.0.1", () => resolve()));
  const ioPort = (ioHttp.address() as { port: number }).port;
  const client = createSocketClient(`http://127.0.0.1:${ioPort}`, { transports: ["websocket"] });

  try {
    const receivedCounts: LobbyCountsPayload[] = [];
    const receivedQueueUpdates: QueueStateUpdatePayload[] = [];
    client.on("lobby:counts", (payload: LobbyCountsPayload) => receivedCounts.push(payload));
    client.on("queueStateUpdate", (payload: QueueStateUpdatePayload) => receivedQueueUpdates.push(payload));

    const gotInitial = await waitFor(() => receivedCounts.length >= 1 && receivedQueueUpdates.length >= 1);

    const s1 = makeMockSocket("ws1", "ws_one");
    const s2 = makeMockSocket("ws2", "ws_two");
    enqueue("connect-4", s1.socket, "COINS", 0);
    const gotEnqueue = await waitFor(() => receivedCounts.some((c) => c.counts["connect-4"] === 1));

    enqueue("connect-4", s2.socket, "COINS", 0);
    const gotSecond = await waitFor(() => receivedCounts.some((c) => c.counts["connect-4"] === 2));

    tryPair("connect-4", "COINS", 0);
    const gotPaired = await waitFor(() => receivedCounts.at(-1)?.counts["connect-4"] === 0);

    const latestUpdate = receivedQueueUpdates.at(-1);
    check(
      "Socket.IO emits immediate lobby:counts on connect and real-time updates on enqueue and pair",
      gotInitial &&
        gotEnqueue &&
        gotSecond &&
        gotPaired &&
        latestUpdate?.counts?.["connect-4"] === 0 &&
        latestUpdate?.totalWaiting === 0,
      `initial=${gotInitial}, enq=${gotEnqueue}, second=${gotSecond}, paired=${gotPaired}, totalCountsEv=${receivedCounts.length}`,
    );
  } finally {
    client.disconnect();
    setOnQueueChange(null);
    clearAllSeeks();
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
  }

  // -------------------------------------------------------------------------
  // 5. 25-Second Queue Timeout State Machine & Lobby Helpers (lobbyState.ts)
  // -------------------------------------------------------------------------
  check("LOBBY_QUEUE_TIMEOUT_MS and QUEUE_TIMEOUT_MS equal 25,000ms", LOBBY_QUEUE_TIMEOUT_MS === 25_000 && QUEUE_TIMEOUT_MS === 25_000);

  const t0 = 1_000_000;
  let qState = createQueueTimeoutState(t0);
  qState = reduceQueueTimeoutState(qState, { type: "tick", nowMs: t0 + 24_999 });
  const stillSearchingAt24999 = qState.status === "searching" && qState.timeoutCount === 0;

  qState = reduceQueueTimeoutState(qState, { type: "tick", nowMs: t0 + 25_000 });
  const timedOutAt25000 = qState.status === "timed-out" && qState.timeoutCount === 1 && qState.elapsedMs === 25_000;

  qState = reduceQueueTimeoutState(qState, { type: "keepWaiting", nowMs: t0 + 26_000 });
  const resetOnKeepWaiting =
    qState.status === "searching" &&
    qState.queuedAt === t0 &&
    qState.waitCycleStartedAt === t0 + 26_000 &&
    qState.cycleElapsedMs === 0;

  qState = reduceQueueTimeoutState(qState, { type: "tick", nowMs: t0 + 50_999 });
  const stillSearchingAt50999 = qState.status === "searching" && qState.timeoutCount === 1;

  qState = reduceQueueTimeoutState(qState, { type: "tick", nowMs: t0 + 51_000 });
  const timedOutAt51000 = qState.status === "timed-out" && qState.timeoutCount === 2 && qState.elapsedMs === 51_000;

  qState = reduceQueueTimeoutState(qState, { type: "matched" });
  const clearedOnMatched = qState.status === "matched";

  check(
    "25-second timeout transitions cleanly (24,999ms searching -> 25,000ms timed-out -> keepWaiting preserves queuedAt -> 51,000ms timed-out -> matched)",
    stillSearchingAt24999 &&
      timedOutAt25000 &&
      resetOnKeepWaiting &&
      stillSearchingAt50999 &&
      timedOutAt51000 &&
      clearedOnMatched,
    JSON.stringify({
      stillSearchingAt24999,
      timedOutAt25000,
      resetOnKeepWaiting,
      stillSearchingAt50999,
      timedOutAt51000,
      clearedOnMatched,
    }),
  );

  check(
    "formatElapsedClock formats MM:SS cleanly",
    formatElapsedClock(0) === "00:00" && formatElapsedClock(25_000) === "00:25" && formatElapsedClock(125_400) === "02:05",
    `25s=${formatElapsedClock(25_000)}, 125s=${formatElapsedClock(125_400)}`,
  );

  const summaryItems = buildLobbyCountSummaryItems({ "blitz-chess": 4, "stack-tower": 2, checkers: 0 }, { includeZero: true });
  check(
    "buildLobbyCountSummaryItems sorts populated lobbies descending and never fabricates non-zero counts",
    summaryItems.length === GAME_MANIFESTS.length &&
      summaryItems[0].gameId === "blitz-chess" &&
      summaryItems[0].waitingCount === 4 &&
      summaryItems[0].isActive === true &&
      summaryItems[1].gameId === "stack-tower" &&
      summaryItems[1].waitingCount === 2 &&
      summaryItems.slice(2).every((i) => i.waitingCount === 0 && !i.isActive),
    `first=${summaryItems[0]?.gameId}:${summaryItems[0]?.waitingCount}`,
  );

  const alts = selectPopulatedAlternatives({ "blitz-chess": 4, "stack-tower": 2, "penalty-clash": 1, checkers: 0 }, "blitz-chess");
  check(
    "selectPopulatedAlternatives excludes current game and zero-count lobbies, sorted descending",
    alts.length === 2 && alts[0].gameId === "stack-tower" && alts[1].gameId === "penalty-clash",
    `alts=${alts.map((a) => `${a.gameId}:${a.waitingCount}`).join(",")}`,
  );

  const sampleEntries: QueueStateEntry[] = [
    { socketId: "s1", userId: "u1", username: "a", gameId: "stack-tower", currency: "COINS", stake: 100, queuedAt: 1 },
    { socketId: "s2", userId: "u2", username: "b", gameId: "stack-tower", currency: "COINS", stake: 25, queuedAt: 2 },
    { socketId: "s3", userId: "u3", username: "c", gameId: "blitz-chess", currency: "COINS", stake: 0, queuedAt: 3 },
    { socketId: "s4", userId: "u4", username: "d", gameId: "blitz-chess", currency: "COINS", stake: 50, queuedAt: 4 },
  ];
  const guestId = "guest_00000000-0000-0000-0000-000000000001";
  const displayProof = "test." + Buffer.from(JSON.stringify({ sub: guestId, purpose: "guest" })).toString("base64url") + ".test";
  const guestEntry = { ...sampleEntries[2], userId: guestId };
  check("Shared guest browser excludes its own free search", guestDisplayId(displayProof) === guestId &&
    freeWaitingCount([guestEntry], "blitz-chess", guestDisplayId(displayProof)) === 0);
  check("Independent guest can see another guest's search", freeWaitingCount([guestEntry], "blitz-chess", "other") === 1);
  check("Invalid guest display hint ignored", !guestDisplayId(null) && !guestDisplayId("bad.ticket"));
  check("Discovery excludes Coins stakes and unrelated games", freeWaitingCount(sampleEntries, "stack-tower") === 0 && freeWaitingCount(sampleEntries, "blitz-chess") === 1);
  check("Discovery excludes the viewer and duplicate entries", freeWaitingCount(sampleEntries, "blitz-chess", "u3") === 0 && freeWaitingCount([...sampleEntries, sampleEntries[2]], "blitz-chess") === 1);
  check("Timeout shows only other free games", freeAlternatives(sampleEntries, "stack-tower").map(a => a.gameId).join() === "blitz-chess" && freeAlternatives(sampleEntries, "blitz-chess").length === 0);
  check("No alternative for own queue or unknown games", freeAlternatives([...sampleEntries, { ...sampleEntries[2], gameId: "removed" }], "stack-tower", "u3").length === 0);

  check(
    "pickSwitchLobbyStake prefers Free Play, picks lowest affordable stake for signed-in users, and strictly returns 0 for guests",
    pickSwitchLobbyStake(sampleEntries, "blitz-chess", { isGuest: false, availableCoins: 500 }) === 0 &&
      pickSwitchLobbyStake(sampleEntries, "stack-tower", { isGuest: false, availableCoins: 60 }) === 25 &&
      pickSwitchLobbyStake(sampleEntries, "stack-tower", { isGuest: false, availableCoins: 10 }) === 0 &&
      pickSwitchLobbyStake(sampleEntries, "stack-tower", { isGuest: true, availableCoins: 0 }) === 0,
    `chess=${pickSwitchLobbyStake(sampleEntries, "blitz-chess", { isGuest: false, availableCoins: 500 })}, towerAuth=${pickSwitchLobbyStake(sampleEntries, "stack-tower", { isGuest: false, availableCoins: 60 })}, towerGuest=${pickSwitchLobbyStake(sampleEntries, "stack-tower", { isGuest: true, availableCoins: 0 })}`,
  );

  // =========================================================================
  // Static Invariant Guards (clearly labeled; not behavioral red->green tests)
  // =========================================================================
  console.log("\n=== Static Invariant Guards ===\n");

  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  const compPageSrc = read("packages/client/src/pages/CompetitionsPage.tsx");
  const launchModalSrc = read("packages/client/src/components/LaunchModal.tsx");
  const gameLoaderSrc = read("packages/client/src/game-loader/GameLoader.tsx");
  const matchLoaderSrc = read("packages/client/src/game-loader/MatchLoader.tsx");
  const liveQueueSrc = read("packages/client/src/components/LiveQueueList.tsx");
  const gameCardSrc = read("packages/client/src/components/GameCard.tsx");
  const enJson = JSON.parse(read("packages/client/src/locales/en.json")) as Record<string, any>;

  check(
    "[Static Guard] CompetitionsPage.tsx, LaunchModal.tsx, and GameLoader.tsx elevate Play with a Friend (Invite Link) alongside Practice Match",
    compPageSrc.includes("ac-btn--primary") &&
      compPageSrc.includes("game-hub-invite-cta") &&
      compPageSrc.includes("game-hub-practice-cta") &&
      launchModalSrc.includes("onLaunchInviteLink") &&
      launchModalSrc.includes("onLaunchPractice") &&
      gameLoaderSrc.includes("onPlayWithFriend"),
  );

  check(
    "[Static Guard] MatchLoader.tsx preserves 25s timeout controls, auto-copy in createGuest, FINAL_REVEAL_HOLD_MS & refreshUser()",
    matchLoaderSrc.includes("QUEUE_TIMEOUT_MS") &&
      matchLoaderSrc.includes("extendQueue") &&
      matchLoaderSrc.includes("onSwitchLobby") &&
      matchLoaderSrc.includes("onCreateInviteLink") &&
      matchLoaderSrc.includes("FINAL_REVEAL_HOLD_MS") &&
      matchLoaderSrc.includes("refreshUser()"),
  );

  const matchHook = read("packages/client/src/matchmaking/useMatchSocket.ts");
  check("Only the current socket can connect after asynchronous guest proof and effect restart",
    matchHook.includes("intentionalDisconnectRef.current = false") &&
    matchHook.includes("socketRef.current !== socket || intentionalDisconnectRef.current") &&
    matchHook.indexOf("socketRef.current !== socket") < matchHook.indexOf("socket.connect()"));

  const lobbyHook = read("packages/client/src/matchmaking/useLobbyCounts.ts");
  const invites = read("packages/client/src/invites/InviteProvider.tsx");
  check("Game discovery shares the friend invitation connection", !lobbyHook.includes("io(API_URL") &&
    invites.includes("observeLobby(socket)") && invites.includes("socket.on('inviteReceived'") &&
    compPageSrc.includes("viewerQueued"));
  check("Restored matches route through lookup before ready acknowledgement", matchHook.includes("payload.stake !== 0") &&
    matchHook.includes("payload.gameId !== gameId") && matchHook.includes("payload.currency !== 'COINS'") &&
    matchHook.indexOf("setQueueEnded({ type: 'restoreMatch'") > 0 &&
    matchHook.indexOf("setQueueEnded({ type: 'restoreMatch'") < matchHook.indexOf("applyMatched(payload, false)"));
  const matchPage = read("packages/client/src/pages/MatchPage.tsx");
  check("Recovered matches preserve the lookup stake through reconnect and exit confirmation",
    matchPage.includes("stake: match.stake,") &&
    matchLoaderSrc.includes("const fallbackStake = matchMode.kind === 'match'") &&
    matchLoaderSrc.includes("stakeMinor: activeMatch?.stake ?? fallbackStake ?? 0") &&
    matchLoaderSrc.includes("isActive: restoringMatch || activeMatch !== null"));

  const appSrc = read("packages/client/src/App.tsx");
  check("Public launch and timeout switches always use free Coins matchmaking",
    appSrc.includes("onFindOpponent={handleFindOpponent}") &&
    appSrc.includes("{ kind: 'queue', stake: 0, currency: 'COINS' }") &&
    matchLoaderSrc.includes("freeAlternatives(queueEntries, gameId, user?.id)") &&
    !matchLoaderSrc.includes("pickSwitchLobbyStake") &&
    matchLoaderSrc.includes("onSwitchLobby(alt.gameId, alt.title)"));

  const forbiddenPurple = /(#7c3aed|#6d28d9|#8b5cf6|rgba\(\s*124\s*,\s*58\s*,\s*237)/i;
  const touchedUiSources = [liveQueueSrc, gameCardSrc, compPageSrc, launchModalSrc, matchLoaderSrc, gameLoaderSrc];
  check(
    "[Static Guard] Zero legacy purple/pink colors in touched matchmaking/game-entry UI files",
    touchedUiSources.every((src) => !forbiddenPurple.test(src)),
  );

  const fakeBotPattern = /\b(fakeBot|disguisedBot|syntheticPlayer|spawnBotOpponent|fakeWaitingCount)\b/i;
  check(
    "[Static Guard] Zero disguised/fake human bots or fabricated waiting counts",
    touchedUiSources.every((src) => !fakeBotPattern.test(src)),
  );

  check(
    "[Static Guard] en.json defines queueTimeout.*, friendMatch.*, and gameHub Practice/Invite CTA English-only keys",
    Boolean(
      enJson.queueTimeout?.title &&
        enJson.queueTimeout?.keepWaiting &&
        enJson.queueTimeout?.switchLobby &&
        enJson.queueTimeout?.createInviteLink &&
        enJson.gameHub?.playWithFriendCta &&
        enJson.gameHub?.practiceMatchCta &&
        enJson.friendMatch?.setupTitle,
    ),
  );

  console.log(`\nMatchmaking Liquidity Check: ${passed} PASS, ${failed} FAIL\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error("Fatal error in matchmaking-liquidity-check:", err);
  process.exit(1);
});

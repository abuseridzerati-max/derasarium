// DB-free behavioral and static guard check for Friend Match custom rules,
// Coins stakes, server-authoritative runtime enforcement, and Practice Match replacement.
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import {
  GAME_MANIFESTS,
  MAX_FRIEND_COIN_STAKE,
  areFriendMatchRulesEqual,
  formatFriendMatchRulesSummary,
  getDefaultFriendMatchRules,
  validateFriendMatchRules,
  validateFriendMatchStake,
  type FriendMatchRules,
} from "@derasarium/shared";

// Force unreachable DB to prove this entire check is strictly DB-free.
process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable";
process.env.NODE_ENV = "test";
process.env.APP_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-friend-rules-check-secret";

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
  socket: any;
  events: Array<{ event: string; payload: any }>;
}

function createMockSocket(userId: string, username: string, isGuest = false): MockSocketRecord {
  const events: Array<{ event: string; payload: any }> = [];
  const socket = {
    id: `sock_${userId}_${Math.random().toString(36).slice(2, 8)}`,
    connected: true,
    data: {
      userId,
      username,
      isGuest,
      readyAck: true,
    },
    emit(event: string, payload?: any) {
      events.push({ event, payload });
      return true;
    },
  };
  return { socket, events };
}

async function run(): Promise<void> {
  console.log("=== Friend Match Custom Rules, Coins Stakes & Practice Replacement Check (DB-Free) ===\n");

  // ---------------------------------------------------------------------------
  // 1. Behavioral: Shared Friend Match Rules & Stake Validation (All 12 Games)
  // ---------------------------------------------------------------------------
  console.log("1. Behavioral: Shared Friend Match Rules & Stake Validation");

  const allDefaultsValid = GAME_MANIFESTS.every((m) => {
    const def = getDefaultFriendMatchRules(m.id);
    const res = validateFriendMatchRules(m.id, undefined);
    return res.ok && areFriendMatchRulesEqual(res.rules, def);
  });
  check("All 12 registered games have valid defaults that round-trip through validateFriendMatchRules", allDefaultsValid);

  const checkersCustom = validateFriendMatchRules("checkers", {
    timeControlSec: 300,
    incrementSec: 2,
    allowRematch: false,
    extraUntrustedField: "drop table",
  });
  const checkersBad = validateFriendMatchRules("checkers", { timeControlSec: 999 });
  const c4Custom = validateFriendMatchRules("connect-4", { timeControlSec: 30, incrementSec: 5, allowRematch: true });
  const lexiCustom = validateFriendMatchRules("lexiduel", { durationSec: 90, maxGuesses: 5, allowRematch: true });
  const lexiBad = validateFriendMatchRules("lexiduel", { maxGuesses: 99 });
  const peakCustom = validateFriendMatchRules("peakguess", { rounds: 7, roundDurationSec: 25, allowRematch: false });
  const peakBad = validateFriendMatchRules("peakguess", { rounds: 2 });
  const penaltyCustom = validateFriendMatchRules("penalty-clash", { rounds: 7, roundDurationSec: 15, allowRematch: true });
  const penaltyBad = validateFriendMatchRules("penalty-clash", { rounds: 9 });
  const heistCustom = validateFriendMatchRules("memory-heist", { rounds: 20, roundDurationSec: 18, allowRematch: true });
  check("Heist supports 5/10/15/20 and defaults to 10", [5,10,15,20].every(rounds => validateFriendMatchRules("memory-heist",{rounds}).ok) && formatFriendMatchRulesSummary("memory-heist",{allowRematch:true}).includes("10 Rounds"));
  const heistBad = validateFriendMatchRules("memory-heist", { rounds: 4 });
  const arcadeCustom = validateFriendMatchRules("prism-drop", { forfeitGraceSec: 60, allowRematch: false });
  const arcadeBad = validateFriendMatchRules("prism-drop", { forfeitGraceSec: 15 });

  check(
    "validateFriendMatchRules accepts valid custom rules per category, strips unknown keys, and rejects out-of-allowlist values",
    checkersCustom.ok &&
      checkersCustom.rules.timeControlSec === 300 &&
      checkersCustom.rules.incrementSec === 2 &&
      checkersCustom.rules.allowRematch === false &&
      !("extraUntrustedField" in checkersCustom.rules) &&
      !checkersBad.ok &&
      c4Custom.ok &&
      c4Custom.rules.timeControlSec === 30 &&
      lexiCustom.ok &&
      lexiCustom.rules.durationSec === 90 &&
      lexiCustom.rules.maxGuesses === 5 &&
      !lexiBad.ok &&
      peakCustom.ok &&
      peakCustom.rules.rounds === 7 &&
      peakCustom.rules.roundDurationSec === 25 &&
      !peakBad.ok &&
      penaltyCustom.ok &&
      penaltyCustom.rules.rounds === 7 &&
      penaltyCustom.rules.roundDurationSec === 15 &&
      !penaltyBad.ok &&
      heistCustom.ok &&
      heistCustom.rules.rounds === 20 &&
      heistCustom.rules.roundDurationSec === 18 &&
      !heistBad.ok &&
      arcadeCustom.ok &&
      arcadeCustom.rules.forfeitGraceSec === 60 &&
      arcadeCustom.rules.allowRematch === false &&
      !arcadeBad.ok,
  );

  const summaryCheckers = formatFriendMatchRulesSummary("checkers", {
    timeControlSec: 300,
    incrementSec: 2,
    allowRematch: true,
  });
  const summaryPeak = formatFriendMatchRulesSummary("peakguess", {
    rounds: 7,
    roundDurationSec: 25,
    allowRematch: true,
  });
  const summaryLexi = formatFriendMatchRulesSummary("lexiduel", {
    durationSec: 180,
    maxGuesses: 8,
    allowRematch: true,
  });
  const summaryPenalty = formatFriendMatchRulesSummary("penalty-clash", {
    rounds: 5,
    roundDurationSec: 10,
    allowRematch: true,
  });
  const summaryHeist = formatFriendMatchRulesSummary("memory-heist", {
    rounds: 5,
    roundDurationSec: 12,
    allowRematch: true,
  });
  const summaryArcade = formatFriendMatchRulesSummary("prism-drop", {
    forfeitGraceSec: 60,
    allowRematch: false,
  });

  check(
    "formatFriendMatchRulesSummary emits concise human-readable rule badges across all game types",
    summaryCheckers.includes("5+2") &&
      summaryCheckers.includes("Rematch On") &&
      summaryPeak.includes("7 Rounds") &&
      summaryPeak.includes("25s / Round") &&
      summaryLexi.includes("3 min") &&
      summaryLexi.includes("8 Guesses") &&
      summaryPenalty.includes("5 Kicks") &&
      summaryPenalty.includes("10s / Kick") &&
      summaryHeist.includes("5 Rounds") &&
      summaryHeist.includes("12s / Answer") &&
      summaryArcade.includes("60s Finish Limit") &&
      summaryArcade.includes("Single Match"),
    `checkers=${JSON.stringify(summaryCheckers)} peak=${JSON.stringify(summaryPeak)} lexi=${JSON.stringify(summaryLexi)} penalty=${JSON.stringify(summaryPenalty)} heist=${JSON.stringify(summaryHeist)} arcade=${JSON.stringify(summaryArcade)}`,
  );

  const guestFree = validateFriendMatchStake(0, { isGuest: true });
  const guestPaid = validateFriendMatchStake(25, { isGuest: true });
  const userValid = validateFriendMatchStake(50, { isGuest: false, currency: "COINS" });
  const userTooHigh = validateFriendMatchStake(MAX_FRIEND_COIN_STAKE + 1, { isGuest: false });
  const userNeg = validateFriendMatchStake(-5, { isGuest: false });
  const userFloat = validateFriendMatchStake(10.5, { isGuest: false });
  const userGel = validateFriendMatchStake(10, { isGuest: false, currency: "GEL" });

  check(
    "validateFriendMatchStake allows COINS 0..10000 for registered users, allows 0 for guests, and strictly rejects guest wager / GEL / out-of-range",
    guestFree.ok &&
      guestFree.stake === 0 &&
      !guestPaid.ok &&
      guestPaid.code === "GUEST_CANNOT_WAGER" &&
      userValid.ok &&
      userValid.stake === 50 &&
      userValid.currency === "COINS" &&
      !userTooHigh.ok &&
      !userNeg.ok &&
      !userFloat.ok &&
      !userGel.ok,
  );

  // ---------------------------------------------------------------------------
  // 2. Behavioral: Server-Authoritative Runtimes Honor Custom Rules
  // ---------------------------------------------------------------------------
  console.log("\n2. Behavioral: Server-Authoritative Runtimes Honor Custom Rules");

  const { TurnBasedPvpRuntime } = await import("../packages/server/src/matchmaking/turnBasedPvp");
  const { LexiDuelPvpRuntime } = await import("../packages/server/src/matchmaking/lexiduelPvp");
  const { PeakGuessPvpRuntime } = await import("../packages/server/src/matchmaking/peakguessPvp");

  const tbRuntime = new TurnBasedPvpRuntime();
  const tbP1 = createMockSocket("tb_p1", "Alice");
  const tbP2 = createMockSocket("tb_p2", "Bob");
  try {
    tbRuntime.startSession({
      matchId: "tb_custom_chess",
      gameId: "blitz-chess",
      seed: 111,
      p1: { userId: "tb_p1", username: "Alice", socket: tbP1.socket },
      p2: { userId: "tb_p2", username: "Bob", socket: tbP2.socket },
      mode: "Friend",
      initialClockMs: 300_000,
      incrementMs: 5_000,
      onComplete: () => {},
    } as any);

    const initChessState = tbRuntime.getStateForUser("tb_custom_chess", "tb_p1");
    tbRuntime.handleMove(tbP1.socket, { matchId: "tb_custom_chess", move: { from: "e2", to: "e4", ply: 0 } });
    const afterMoveChessState = tbRuntime.getStateForUser("tb_custom_chess", "tb_p1");

    tbRuntime.startSession({
      matchId: "tb_custom_c4",
      gameId: "connect-4",
      seed: 222,
      p1: { userId: "tb_p1", username: "Alice", socket: tbP1.socket },
      p2: { userId: "tb_p2", username: "Bob", socket: tbP2.socket },
      mode: "Friend",
      initialClockMs: 30_000,
      incrementMs: 0,
      onComplete: () => {},
    } as any);
    const initC4State = tbRuntime.getStateForUser("tb_custom_c4", "tb_p1");

    check(
      "TurnBasedPvpRuntime applies initialClockMs (300s chess / 30s connect-4) and adds +5s Fischer increment on legal move",
      initChessState?.p1ClockMs === 300_000 &&
        initChessState?.p2ClockMs === 300_000 &&
        typeof afterMoveChessState?.p1ClockMs === "number" &&
        afterMoveChessState.p1ClockMs >= 304_500 &&
        initC4State?.p1ClockMs === 30_000,
      `init=${initChessState?.p1ClockMs}, afterMove=${afterMoveChessState?.p1ClockMs}, c4=${initC4State?.p1ClockMs}`,
    );
  } finally {
    tbRuntime.close();
  }

  const lexiRuntime = new LexiDuelPvpRuntime(() => "PLANT");
  const lxP1 = createMockSocket("lx_p1", "Alice");
  const lxP2 = createMockSocket("lx_p2", "Bob");
  try {
    lexiRuntime.startSession({
      matchId: "lx_custom_1",
      durationMs: 90_000,
      maxGuesses: 5,
      startGraceMs: 0,
      p1: { userId: "lx_p1", username: "Alice", socket: lxP1.socket },
      p2: { userId: "lx_p2", username: "Bob", socket: lxP2.socket },
      onComplete: () => {},
    } as any);

    const lastLexiState = () => [...lxP1.events].reverse().find((e) => e.event === "lexiduel:state")?.payload;
    const initLexi = lastLexiState();
    const probeWords = ["apple", "crane", "stone", "light", "music", "brush", "chair"];
    let guessesSubmitted = 0;
    for (const w of probeWords) {
      const cur = lastLexiState();
      if (!cur || cur.yourStatus !== "playing") break;
      lexiRuntime.handleGuess(lxP1.socket, { matchId: "lx_custom_1", guess: w, roundId: cur.roundId, guessIndex: guessesSubmitted, submissionId: w });
      guessesSubmitted++;
      if (guessesSubmitted >= 5) break;
    }
    const postLexi = lastLexiState();
    check(
      "LexiDuelPvpRuntime enforces custom durationMs (90s) and maxGuesses (5)",
      initLexi?.durationMs === 90_000 &&
        initLexi?.maxGuesses === 5 &&
        postLexi?.yourGuesses?.length === 5 &&
        (postLexi?.yourStatus === "exhausted" || postLexi?.yourStatus === "solved"),
      `dur=${initLexi?.durationMs}, maxG=${initLexi?.maxGuesses}, used=${postLexi?.yourGuesses?.length}, status=${postLexi?.yourStatus}`,
    );
  } finally {
    lexiRuntime.close();
  }

  const peakRuntime = new PeakGuessPvpRuntime();
  const pkP1 = createMockSocket("pk_p1", "Alice");
  const pkP2 = createMockSocket("pk_p2", "Bob");
  let peakCompleted = false;
  try {
    peakRuntime.startSession({
      matchId: "pk_custom_1",
      seed: 444,
      totalRounds: 3,
      roundDurationMs: 10_000,
      revealDurationMs: 10,
      startGraceMs: 0,
      p1: { userId: "pk_p1", username: "Alice", socket: pkP1.socket },
      p2: { userId: "pk_p2", username: "Bob", socket: pkP2.socket },
      onComplete: () => {
        peakCompleted = true;
      },
    } as any);

    const latestPeakState = () => [...pkP1.events].reverse().find((e) => e.event === "peakguess:state")?.payload;
    const initPeak = latestPeakState();
    for (let r = 0; r < 3; r++) {
      const state = latestPeakState();
      const min = typeof state?.currentPrompt?.min === "number" ? state.currentPrompt.min : 100;
      const max = typeof state?.currentPrompt?.max === "number" ? state.currentPrompt.max : 200;
      const g1 = Math.round((min + max) / 2);
      const g2 = Math.min(max, g1 + 1);
      peakRuntime.handleGuess(pkP1.socket, { matchId: "pk_custom_1", roundIndex: r, guess: g1 });
      peakRuntime.handleGuess(pkP2.socket, { matchId: "pk_custom_1", roundIndex: r, guess: g2 });
      const deadline = Date.now() + 1_000;
      while (Date.now() < deadline) {
        if (peakCompleted) break;
        const nextState = latestPeakState();
        if (r < 2 && nextState?.phase === "guessing" && nextState?.roundIndex === r + 1) break;
        await new Promise((res) => setTimeout(res, 25));
      }
    }
    check(
      "PeakGuessPvpRuntime enforces custom totalRounds (3) and roundDurationMs (10s) and completes after 3 rounds",
      initPeak?.totalRounds === 3 && initPeak?.roundDurationMs === 10_000 && peakCompleted,
      `rounds=${initPeak?.totalRounds}, roundMs=${initPeak?.roundDurationMs}, completed=${peakCompleted}`,
    );
  } finally {
    peakRuntime.close();
  }

  // ---------------------------------------------------------------------------
  // 3. Behavioral: invites.ts + GET /api/matches/guest-link/:code + RematchManager
  // ---------------------------------------------------------------------------
  console.log("\n3. Behavioral: Friend Invite Link Stakes, Rules, Guest Guard & Rematch Preservation");

  const invites = await import("../packages/server/src/matchmaking/invites");
  const { matchesRouter } = await import("../packages/server/src/routes/matches");
  const { RematchManager } = await import("../packages/server/src/matchmaking/rematch");

  const balancesByUser = new Map<string, number>([
    ["host_rich", 500],
    ["host_broke", 10],
    ["joiner_rich", 300],
  ]);
  const launchedMatches: Array<{ gameId: string; stake: number; customRules?: FriendMatchRules }> = [];

  (invites.configureInviteTimersForTests as any)({
    guestLinkTtlMs: 30_000,
    guestReconnectGraceMs: 5_000,
    getBalances: async (uid: string) => ({ coins: balancesByUser.get(uid) ?? 0 }),
    createMatch: async (
      gameId: string,
      a: any,
      _b: any,
      _seed: number,
      _reqId?: string,
      _mode?: string,
      customRules?: FriendMatchRules,
    ) => {
      launchedMatches.push({ gameId, stake: a.stake, customRules });
      return `mock_match_${launchedMatches.length}`;
    },
  });

  const app = express();
  app.use(express.json());
  app.use("/api/matches", matchesRouter);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    // 3a. Sync fast-path for stake=0 (legacy caller compatibility)
    const syncHost = createMockSocket("host_sync", "SyncHost", false);
    invites.handleCreateGuestLink(syncHost.socket, { gameId: "checkers" });
    const syncCreated = syncHost.events.find((e) => e.event === "guestLinkCreated")?.payload;
    check(
      "handleCreateGuestLink emits guestLinkCreated synchronously when stake is omitted/0",
      Boolean(syncCreated?.code) && syncCreated?.stake === 0 && syncCreated?.currency === "COINS",
      `payload=${JSON.stringify(syncCreated)}`,
    );
    invites.handleCancelGuestLink(syncHost.socket);

    // 3b. Guest rejected when attempting stake > 0
    const guestHost = createMockSocket("guest_1234", "GuestHost", true);
    await (invites.handleCreateGuestLink as any)(guestHost.socket, { gameId: "checkers", stake: 25 });
    check(
      "Guest attempting to create a staked Friend Invite Link receives inviteError and no code",
      guestHost.events.some((e) => e.event === "inviteError") &&
        !guestHost.events.some((e) => e.event === "guestLinkCreated"),
    );

    // 3c. Underfunded host rejected
    const brokeHost = createMockSocket("host_broke", "BrokeHost", false);
    await (invites.handleCreateGuestLink as any)(brokeHost.socket, { gameId: "checkers", stake: 50 });
    check(
      "Host with balance < stake receives inviteError and no code",
      brokeHost.events.some((e) => e.event === "inviteError") &&
        !brokeHost.events.some((e) => e.event === "guestLinkCreated"),
    );

    // 3d. Funded host creates staked Checkers 5+2 link -> verify REST lookup + Cache-Control + zero PII
    const richHost = createMockSocket("host_rich", "RichHost", false);
    await (invites.handleCreateGuestLink as any)(richHost.socket, {
      gameId: "checkers",
      currency: "COINS",
      stake: 50,
      rules: { timeControlSec: 300, incrementSec: 2, allowRematch: true },
    });
    const created = richHost.events.find((e) => e.event === "guestLinkCreated")?.payload;
    const lookupRes = created?.code ? await fetch(`${base}/api/matches/guest-link/${created.code}`) : null;
    const lookupJson = lookupRes ? ((await lookupRes.json()) as any) : null;
    const cacheHeader = lookupRes?.headers.get("cache-control") ?? "";

    check(
      "Staked Friend Invite Link returns stake/rules via guestLinkCreated and GET /api/matches/guest-link/:code (no-store, zero PII)",
      Boolean(created?.code) &&
        created?.stake === 50 &&
        created?.rules?.timeControlSec === 300 &&
        created?.rules?.incrementSec === 2 &&
        lookupRes?.status === 200 &&
        cacheHeader.includes("no-store") &&
        lookupJson?.stake === 50 &&
        lookupJson?.currency === "COINS" &&
        lookupJson?.rules?.timeControlSec === 300 &&
        !("hostUserId" in (lookupJson ?? {})) &&
        !("email" in (lookupJson ?? {})),
      `created=${JSON.stringify(created)} lookup=${JSON.stringify(lookupJson)} cache=${cacheHeader}`,
    );

    // 3e. Guest trying to join staked link is rejected AND host link stays alive
    const guestJoiner = createMockSocket("guest_5678", "GuestJoiner", true);
    invites.handleJoinGuestLink(guestJoiner.socket, { code: created?.code });
    const afterGuestInfo = created?.code ? invites.getGuestLinkInfo(created.code) : { valid: false };
    check(
      "Guest attempting to join a staked link is rejected while leaving the host link PENDING",
      guestJoiner.events.some((e) => e.event === "inviteError") && afterGuestInfo.valid === true,
    );

    // 3f. Mismatched expectedStake is rejected AND link stays alive
    const richJoiner = createMockSocket("joiner_rich", "RichJoiner", false);
    (invites.handleJoinGuestLink as any)(richJoiner.socket, { code: created?.code, expectedStake: 10 });
    const afterMismatchInfo = created?.code ? invites.getGuestLinkInfo(created.code) : { valid: false };
    check(
      "Joiner with mismatched expectedStake is rejected while leaving the host link PENDING",
      richJoiner.events.some((e) => e.event === "inviteError") && afterMismatchInfo.valid === true,
    );

    // 3g. Matching expectedStake launches match with stake=50 and customRules
    richJoiner.events.length = 0;
    (invites.handleJoinGuestLink as any)(richJoiner.socket, { code: created?.code, expectedStake: 50 });
    await new Promise((res) => setTimeout(res, 20));
    const launched = launchedMatches.at(-1);
    check(
      "Signed-in joiner with matching expectedStake launches Friend match with stake=50 and custom rules",
      launched?.gameId === "checkers" &&
        launched?.stake === 50 &&
        launched?.customRules?.timeControlSec === 300 &&
        launched?.customRules?.incrementSec === 2,
      `launched=${JSON.stringify(launched)}`,
    );

    // 3h. RematchManager preserves stake and customRules across rematch accept
    let rematchLaunched: any = null;
    const rm = new RematchManager({
      launchMatch: async (params) => {
        rematchLaunched = params;
        return { matchId: "rm_2" };
      },
    });
    const rmP1 = createMockSocket("rm_p1", "P1");
    const rmP2 = createMockSocket("rm_p2", "P2");
    rm.openWindow({
      matchId: "rm_1",
      gameId: "checkers",
      mode: "Friend",
      currency: "COINS",
      stake: 50,
      customRules: { timeControlSec: 300, incrementSec: 2, allowRematch: true },
      p1: { userId: "rm_p1", username: "P1", socket: rmP1.socket },
      p2: { userId: "rm_p2", username: "P2", socket: rmP2.socket },
    } as any);
    rm.offerRematch(rmP1.socket, { matchId: "rm_1" });
    rm.acceptRematch(rmP2.socket, { matchId: "rm_1" });
    await new Promise((res) => setTimeout(res, 20));
    check(
      "RematchManager preserves stake=50 and customRules in RematchLaunchParams on accept",
      rematchLaunched?.stake === 50 &&
        rematchLaunched?.customRules?.timeControlSec === 300 &&
        rematchLaunched?.customRules?.incrementSec === 2,
      `rematchLaunched=${JSON.stringify({ stake: rematchLaunched?.stake, rules: rematchLaunched?.customRules })}`,
    );
  } finally {
    (invites.configureInviteTimersForTests as any)({});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------------------
  // 4. [Static Guard] UI Surface & Design System Invariants
  // ---------------------------------------------------------------------------
  console.log("\n4. [Static Guard] UI Surface & Design System Invariants");

  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  const compPage = read("packages/client/src/pages/CompetitionsPage.tsx");
  const homePage = read("packages/client/src/pages/HomePage.tsx");
  const launchModal = read("packages/client/src/components/LaunchModal.tsx");
  const gameLoader = read("packages/client/src/game-loader/GameLoader.tsx");
  const lexiPractice = read("packages/client/src/game-loader/LexiDuelPractice.tsx");
  const peakPractice = read("packages/client/src/game-loader/PeakGuessPractice.tsx");
  const matchLoader = read("packages/client/src/game-loader/MatchLoader.tsx");
  const inviteLanding = read("packages/client/src/invites/InviteLanding.tsx");
  const notFoundPage = read("packages/client/src/pages/NotFoundPage.tsx");

  check(
    "[Static Guard] Selected casual game offers a separate free opponent search, challenge and practice",
    compPage.includes("game-hub-invite-cta") &&
      compPage.includes("game-hub-practice-cta") &&
      compPage.includes("game-hub-find-match-cta") &&
      compPage.includes("game-hub-waiting-badge") &&
      compPage.includes("manifest?.modes.includes('casual')") &&
      compPage.includes("onClick={() => onFindOpponent(gameId, gameTitle)}"),
  );

  check(
    "[Static Guard] HomePage.tsx removes LiveQueueList",
    !homePage.includes("LiveQueueList") && !homePage.includes("onFindOpponent") && !homePage.includes("useLobbyCounts"),
  );

  check(
    "[Static Guard] LaunchModal.tsx removes Find Match / Enter Free Queue / onLaunchCoinsMatch and exposes Custom Rules + Coins + Practice Match",
    !launchModal.includes("Enter Free Queue") &&
      !launchModal.includes("onLaunchCoinsMatch") &&
      !launchModal.includes("launch-modal-find-match-cta") &&
      launchModal.includes("getFriendMatchRuleConfig") &&
      launchModal.includes("COIN_STAKE_PRESETS") &&
      launchModal.includes("onLaunchPractice"),
  );

  check(
    "[Static Guard] Practice loaders (GameLoader, LexiDuelPractice, PeakGuessPractice) remove Find 1v1 Opponent and wire onPlayWithFriend",
    !gameLoader.includes("Find 1v1 Opponent") &&
      !lexiPractice.includes("Find 1v1 Opponent") &&
      !peakPractice.includes("Find 1v1 Opponent") &&
      gameLoader.includes("onPlayWithFriend") &&
      lexiPractice.includes("onPlayWithFriend") &&
      peakPractice.includes("onPlayWithFriend"),
  );

  check(
    "[Static Guard] MatchLoader.tsx preserves FINAL_REVEAL_HOLD_MS & refreshUser() and InviteLanding.tsx shows explicit consent rules/stake preview",
    matchLoader.includes("FINAL_REVEAL_HOLD_MS") &&
      matchLoader.includes("refreshUser()") &&
      inviteLanding.includes("formatFriendMatchRulesSummary"),
  );

  const forbiddenPurple = /(#7c3aed|#6d28d9|#8b5cf6|#ec4899|rgba\(\s*124\s*,\s*58\s*,\s*237)/i;
  const touchedUi = [compPage, homePage, launchModal, gameLoader, lexiPractice, peakPractice, matchLoader, inviteLanding, notFoundPage];
  check(
    "[Static Guard] Zero forbidden purple/pink colors across all touched UI files",
    touchedUi.every((src) => !forbiddenPurple.test(src)),
  );

  console.log(`\nFriend Match Rules Check: ${passed} PASS, ${failed} FAIL\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error("Fatal error in friend-match-rules-check:", err);
  process.exit(1);
});

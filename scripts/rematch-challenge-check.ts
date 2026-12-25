// Read-only (DB-free) regression suite for 1v1 Rematch Challenge lifecycle,
// security invariants, side/color swapping, and client state/UI compliance.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  REMATCH_OFFER_TTL_MS as SHARED_OFFER_TTL_MS,
  REMATCH_POST_MATCH_WINDOW_MS as SHARED_WINDOW_MS,
  type MatchResolvedPayload,
} from "@derasarium/shared";
import {
  REMATCH_OFFER_TTL_MS,
  REMATCH_POST_MATCH_WINDOW_MS,
  RematchManager,
  type RematchLaunchParams,
} from "../packages/server/src/matchmaking/rematch.ts";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth.ts";
import { checkSocketRateLimit } from "../packages/server/src/utils/rateLimiter.ts";
import {
  computeRemainingOfferMs,
  formatRematchSeconds,
  getNextSeatLabelKey,
  reduceRematchState,
  shouldHoldFinalReveal,
  type RematchState,
} from "../packages/client/src/matchmaking/rematchState.ts";
import en from "../packages/client/src/locales/en.json";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

type EmittedEvent = { event: string; payload: unknown };

type FakeSocket = MatchmakingSocket & {
  emitted: EmittedEvent[];
  connected: boolean;
  clearEmitted: () => void;
};

let sockCounter = 0;
function fakeSocket(userId: string, username: string, opts?: { isGuest?: boolean; connected?: boolean }): FakeSocket {
  const emitted: EmittedEvent[] = [];
  const socket: Record<string, unknown> = {
    id: `sock_${++sockCounter}`,
    connected: opts?.connected ?? true,
    data: {
      userId,
      username,
      isGuest: opts?.isGuest ?? false,
    },
    emitted,
    emit(event: string, payload: unknown) {
      emitted.push({ event, payload });
      return true;
    },
    clearEmitted() {
      emitted.length = 0;
    },
  };
  return socket as unknown as FakeSocket;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log("\n=== 1v1 Rematch Challenge Regression Suite ===\n");

  // -------------------------------------------------------------------------
  // Suite 1: Eligibility & Exclusions
  // -------------------------------------------------------------------------
  console.log("Suite 1: Eligibility & Exclusions");
  {
    const mgr = new RematchManager();
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");
    const offline = fakeSocket("u3", "Offline", { connected: false });

    check(
      "S1.1: shared and server constants enforce 30s post-match window & 15s offer TTL",
      SHARED_WINDOW_MS === 30_000 &&
        REMATCH_POST_MATCH_WINDOW_MS === 30_000 &&
        SHARED_OFFER_TTL_MS === 15_000 &&
        REMATCH_OFFER_TTL_MS === 15_000,
    );
    check(
      "S1.2: openWindow rejects Tournament mode",
      mgr.openWindow({ matchId: "m-t", gameId: "blitz-chess", mode: "Tournament", currency: "COINS", stake: 0, p1: { userId: "u1", username: "Alice", socket: p1 }, p2: { userId: "u2", username: "Bob", socket: p2 } }) === null,
    );
    check(
      "S1.3: openWindow rejects Competition mode",
      mgr.openWindow({ matchId: "m-c", gameId: "blitz-chess", mode: "Competition", currency: "COINS", stake: 0, p1: { userId: "u1", username: "Alice", socket: p1 }, p2: { userId: "u2", username: "Bob", socket: p2 } }) === null,
    );
    check(
      "S1.4: openWindow rejects self-match (same userId)",
      mgr.openWindow({ matchId: "m-self", gameId: "blitz-chess", mode: "PvP", currency: "COINS", stake: 0, p1: { userId: "u1", username: "Alice", socket: p1 }, p2: { userId: "u1", username: "Alice", socket: p2 } }) === null,
    );
    check(
      "S1.5: openWindow rejects non-COINS currency",
      mgr.openWindow({ matchId: "m-gel", gameId: "blitz-chess", mode: "PvP", currency: "TEST_GEL", stake: 10, p1: { userId: "u1", username: "Alice", socket: p1 }, p2: { userId: "u2", username: "Bob", socket: p2 } }) === null,
    );
    check(
      "S1.6: openWindow rejects disconnected sockets",
      mgr.openWindow({ matchId: "m-off", gameId: "blitz-chess", mode: "PvP", currency: "COINS", stake: 0, p1: { userId: "u1", username: "Alice", socket: p1 }, p2: { userId: "u3", username: "Offline", socket: offline } }) === null,
    );

    const matchesSrc = readFileSync(path.join(root, "packages/server/src/matchmaking/matches.ts"), "utf8");
    check(
      "S1.7: matches.ts emitResolved guards !abortInfo, !disconnectedPlayer, outcome !== void, and non-Tournament/Competition",
      matchesSrc.includes('match.mode !== "Tournament"') &&
        matchesSrc.includes('match.mode !== "Competition"') &&
        matchesSrc.includes("!abortInfo") &&
        matchesSrc.includes("!disconnectedPlayer") &&
        matchesSrc.includes('outcome.a !== "void"'),
    );
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 2: 30-Second Post-Match Window
  // -------------------------------------------------------------------------
  console.log("\nSuite 2: 30-Second Post-Match Window");
  {
    let clock = 1_000_000;
    const mgr = new RematchManager({ now: () => clock }, { postMatchWindowMs: 30_000, offerTtlMs: 15_000 });
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");

    const opened = mgr.openWindow({
      matchId: "m-win-ok",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    clock += 29_999;
    mgr.offerRematch(p1, { matchId: "m-win-ok" });
    check(
      "S2.1: offerRematch succeeds at now + 29,999ms inside 30s window",
      Boolean(opened) &&
        p1.emitted.some((e) => e.event === "rematch:waiting") &&
        p2.emitted.some((e) => e.event === "rematch:offered"),
    );
    mgr.clearAll();

    // Test 30_001ms late rejection via injectable clock
    clock = 2_000_000;
    const p3 = fakeSocket("u3", "Cara");
    const p4 = fakeSocket("u4", "Dan");
    mgr.openWindow({
      matchId: "m-win-late",
      gameId: "connect-4",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u3", username: "Cara", socket: p3 },
      p2: { userId: "u4", username: "Dan", socket: p4 },
    });
    clock += 30_001;
    mgr.offerRematch(p3, { matchId: "m-win-late" });
    const lateReject = p3.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    check(
      "S2.2: offerRematch at now + 30,001ms rejected with WINDOW_CLOSED",
      lateReject?.code === "WINDOW_CLOSED" && !mgr.hasOpenWindow("m-win-late"),
      `got=${JSON.stringify(lateReject)}`,
    );
    mgr.clearAll();

    // Real idle timer expiry test
    const fastMgr = new RematchManager({}, { postMatchWindowMs: 70, offerTtlMs: 15_000 });
    const p5 = fakeSocket("u5", "Eve");
    const p6 = fakeSocket("u6", "Frank");
    fastMgr.openWindow({
      matchId: "m-win-timer",
      gameId: "checkers",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u5", username: "Eve", socket: p5 },
      p2: { userId: "u6", username: "Frank", socket: p6 },
    });
    await waitMs(120);
    const p5Closed = p5.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    const p6Closed = p6.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    check(
      "S2.3: idle post-match window timer closes window and emits WINDOW_CLOSED to both players",
      p5Closed?.code === "WINDOW_CLOSED" && p6Closed?.code === "WINDOW_CLOSED" && !fastMgr.hasOpenWindow("m-win-timer"),
    );
    fastMgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 3: Participant-Only Auth, Role Separation & Rate Limiting
  // -------------------------------------------------------------------------
  console.log("\nSuite 3: Participant-Only Auth, Role Separation & Rate Limiting");
  {
    const mgr = new RematchManager();
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");
    const stranger = fakeSocket("u999", "Stranger");
    const staleP1 = fakeSocket("u1", "Alice");

    mgr.openWindow({
      matchId: "m-auth",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    mgr.offerRematch(p1, { matchId: "m-auth" });
    const activeOfferId = (p2.emitted.find((e) => e.event === "rematch:offered")?.payload as { offerId?: string })?.offerId;

    // Stranger calls all 4 actions -> generic WINDOW_CLOSED and active offer remains intact
    mgr.offerRematch(stranger, { matchId: "m-auth" });
    mgr.acceptRematch(stranger, { matchId: "m-auth", offerId: activeOfferId });
    mgr.declineRematch(stranger, { matchId: "m-auth", offerId: activeOfferId });
    mgr.cancelRematch(stranger, { matchId: "m-auth", offerId: activeOfferId });
    const strangerCodes = stranger.emitted
      .filter((e) => e.event === "rematch:unavailable")
      .map((e) => (e.payload as { code?: string }).code);
    check(
      "S3.1: non-participant stranger receives generic WINDOW_CLOSED on all 4 actions and cannot mutate offer",
      strangerCodes.length === 4 && strangerCodes.every((c) => c === "WINDOW_CLOSED") && mgr.hasOpenWindow("m-auth"),
      `codes=${JSON.stringify(strangerCodes)}`,
    );

    // Stale socket with same userId rejected
    mgr.cancelRematch(staleP1, { matchId: "m-auth", offerId: activeOfferId });
    const staleCode = (staleP1.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string })?.code;
    check("S3.2: different socket instance for same userId is rejected with WINDOW_CLOSED", staleCode === "WINDOW_CLOSED");

    // Role separation
    p1.clearEmitted();
    p2.clearEmitted();
    mgr.acceptRematch(p1, { matchId: "m-auth", offerId: activeOfferId });
    mgr.declineRematch(p1, { matchId: "m-auth", offerId: activeOfferId });
    mgr.cancelRematch(p2, { matchId: "m-auth", offerId: activeOfferId });
    mgr.acceptRematch(p2, { matchId: "m-auth", offerId: "wrong-offer-id" });

    const p1Invalid = p1.emitted.filter(
      (e) => e.event === "rematch:unavailable" && (e.payload as { code?: string }).code === "INVALID_REQUEST",
    ).length;
    const p2Invalid = p2.emitted.filter(
      (e) => e.event === "rematch:unavailable" && (e.payload as { code?: string }).code === "INVALID_REQUEST",
    ).length;
    check(
      "S3.3: offerer cannot accept/decline own offer, recipient cannot cancel, and wrong offerId is rejected",
      p1Invalid === 2 && p2Invalid === 2 && mgr.hasOpenWindow("m-auth"),
      `p1Invalid=${p1Invalid} p2Invalid=${p2Invalid}`,
    );

    const socketAuthSrc = readFileSync(path.join(root, "packages/server/src/matchmaking/socketAuth.ts"), "utf8");
    check(
      "S3.4: socketAuth.ts protectedEvents includes rematch:offer and rematch:accept",
      socketAuthSrc.includes("'rematch:offer'") && socketAuthSrc.includes("'rematch:accept'"),
    );

    const testSockId = `rematch_rl_${Date.now()}`;
    let allowedCount = 0;
    for (let i = 0; i < 6; i++) {
      if (checkSocketRateLimit(testSockId, "rematch:offer", 6, 10_000)) allowedCount++;
    }
    const seventhAllowed = checkSocketRateLimit(testSockId, "rematch:offer", 6, 10_000);
    check(
      "S3.5: checkSocketRateLimit enforces 6/10s cap on rematch:offer (7th rejected)",
      allowedCount === 6 && !seventhAllowed,
      `allowed=${allowedCount} seventh=${seventhAllowed}`,
    );
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 4: Anti-Spam (Max 1 Offer Per User Per matchId)
  // -------------------------------------------------------------------------
  console.log("\nSuite 4: Anti-Spam (Max 1 Offer Per User Per matchId)");
  {
    let launchCalls = 0;
    const mgr = new RematchManager({
      launchMatch: async () => {
        launchCalls++;
        return { matchId: `rematch-s4-${launchCalls}` };
      },
    });
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");

    mgr.openWindow({
      matchId: "m-spam-1",
      gameId: "lexiduel",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    mgr.offerRematch(p1, { matchId: "m-spam-1" });
    mgr.offerRematch(p1, { matchId: "m-spam-1" });

    const offeredCount = p2.emitted.filter((e) => e.event === "rematch:offered").length;
    const spamReject = p1.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    const offerId = (p2.emitted.find((e) => e.event === "rematch:offered")?.payload as { offerId?: string })?.offerId;
    mgr.acceptRematch(p2, { matchId: "m-spam-1", offerId });
    await waitMs(20);
    check(
      "S4.1: duplicate pending offer returns ALREADY_OFFERED without re-emitting to opponent and keeps live offer acceptable",
      offeredCount === 1 && spamReject?.code === "ALREADY_OFFERED" && launchCalls === 1,
      `offeredCount=${offeredCount} code=${spamReject?.code} launchCalls=${launchCalls}`,
    );

    // Self-cancel still consumes P1's 1 offer, while P2 can still send 1 offer inside 30s
    const p3 = fakeSocket("u3", "Cara");
    const p4 = fakeSocket("u4", "Dan");
    mgr.openWindow({
      matchId: "m-spam-2",
      gameId: "spot-the-difference",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u3", username: "Cara", socket: p3 },
      p2: { userId: "u4", username: "Dan", socket: p4 },
    });
    mgr.offerRematch(p3, { matchId: "m-spam-2" });
    const firstOfferId = (p3.emitted.find((e) => e.event === "rematch:waiting")?.payload as { offerId?: string })?.offerId;
    mgr.cancelRematch(p3, { matchId: "m-spam-2", offerId: firstOfferId });
    p3.clearEmitted();
    p4.clearEmitted();

    mgr.offerRematch(p3, { matchId: "m-spam-2" });
    const p3SecondReject = p3.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    mgr.offerRematch(p4, { matchId: "m-spam-2" });
    check(
      "S4.2: after cancel, sender cannot re-offer (ALREADY_OFFERED) while opponent can still send their 1 offer",
      p3SecondReject?.code === "ALREADY_OFFERED" &&
        p4.emitted.some((e) => e.event === "rematch:waiting") &&
        p3.emitted.some((e) => e.event === "rematch:offered"),
    );
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 5: Server-Enforced 15-Second Expiry (rematch:expired)
  // -------------------------------------------------------------------------
  console.log("\nSuite 5: Server-Enforced 15-Second Expiry (rematch:expired)");
  {
    const defaultMgr = new RematchManager();
    const d1 = fakeSocket("d1", "DefaultA");
    const d2 = fakeSocket("d2", "DefaultB");
    defaultMgr.openWindow({
      matchId: "m-ttl-default",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "d1", username: "DefaultA", socket: d1 },
      p2: { userId: "d2", username: "DefaultB", socket: d2 },
    });
    defaultMgr.offerRematch(d1, { matchId: "m-ttl-default" });
    const offeredDefault = d2.emitted.find((e) => e.event === "rematch:offered")?.payload as { ttlMs?: number; remainingMs?: number } | undefined;
    check(
      "S5.1: default rematch offer carries ttlMs === 15_000 and remainingMs === 15_000",
      offeredDefault?.ttlMs === 15_000 && offeredDefault?.remainingMs === 15_000,
    );
    defaultMgr.clearAll();

    const fastMgr = new RematchManager({}, { postMatchWindowMs: 5_000, offerTtlMs: 60 });
    const p1 = fakeSocket("e1", "ExpA");
    const p2 = fakeSocket("e2", "ExpB");
    fastMgr.openWindow({
      matchId: "m-exp",
      gameId: "connect-4",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "e1", username: "ExpA", socket: p1 },
      p2: { userId: "e2", username: "ExpB", socket: p2 },
    });
    fastMgr.offerRematch(p1, { matchId: "m-exp" });
    const offerId = (p2.emitted.find((e) => e.event === "rematch:offered")?.payload as { offerId?: string })?.offerId;
    await waitMs(110);

    const p1Exp = p1.emitted.find((e) => e.event === "rematch:expired")?.payload as { offerId?: string } | undefined;
    const p2Exp = p2.emitted.find((e) => e.event === "rematch:expired")?.payload as { offerId?: string } | undefined;
    p2.clearEmitted();
    fastMgr.acceptRematch(p2, { matchId: "m-exp", offerId });
    const lateAccept = p2.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    check(
      "S5.2: expiry timer fires rematch:expired with matching offerId to both players and rejects late accept",
      Boolean(offerId) && p1Exp?.offerId === offerId && p2Exp?.offerId === offerId && lateAccept?.code === "WINDOW_CLOSED",
    );
    fastMgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 6: Explicit rematch:decline -> rematch:declined
  // -------------------------------------------------------------------------
  console.log("\nSuite 6: Explicit rematch:decline -> rematch:declined");
  {
    const mgr = new RematchManager();
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");
    mgr.openWindow({
      matchId: "m-dec",
      gameId: "checkers",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    mgr.offerRematch(p1, { matchId: "m-dec" });
    const offerId = (p2.emitted.find((e) => e.event === "rematch:offered")?.payload as { offerId?: string })?.offerId;
    mgr.declineRematch(p2, { matchId: "m-dec", offerId });

    const p1Dec = p1.emitted.find((e) => e.event === "rematch:declined")?.payload as { offerId?: string } | undefined;
    const p2Dec = p2.emitted.find((e) => e.event === "rematch:declined")?.payload as { offerId?: string } | undefined;
    const p1Legacy = p1.emitted.find((e) => e.event === "rematchUnavailable")?.payload as { code?: string } | undefined;
    p2.clearEmitted();
    mgr.acceptRematch(p2, { matchId: "m-dec", offerId });
    const lateCode = (p2.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string })?.code;
    check(
      "S6.1: decline emits rematch:declined to both + legacy rematchUnavailable to sender and closes window",
      p1Dec?.offerId === offerId &&
        p2Dec?.offerId === offerId &&
        p1Legacy?.code === "DECLINED" &&
        lateCode === "WINDOW_CLOSED" &&
        !mgr.hasOpenWindow("m-dec"),
    );
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 7: Explicit rematch:cancel -> rematch:canceled
  // -------------------------------------------------------------------------
  console.log("\nSuite 7: Explicit rematch:cancel -> rematch:canceled");
  {
    const mgr = new RematchManager({}, { postMatchWindowMs: 5_000, offerTtlMs: 60 });
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");
    mgr.openWindow({
      matchId: "m-can",
      gameId: "space-blaster",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    mgr.offerRematch(p1, { matchId: "m-can" });
    const offerId = (p1.emitted.find((e) => e.event === "rematch:waiting")?.payload as { offerId?: string })?.offerId;
    mgr.cancelRematch(p1, { matchId: "m-can", offerId });

    const p1Can = p1.emitted.find((e) => e.event === "rematch:canceled")?.payload as { offerId?: string } | undefined;
    const p2Can = p2.emitted.find((e) => e.event === "rematch:canceled")?.payload as { offerId?: string } | undefined;
    await waitMs(110);
    const anyExpired =
      p1.emitted.some((e) => e.event === "rematch:expired") || p2.emitted.some((e) => e.event === "rematch:expired");
    check(
      "S7.1: cancel emits rematch:canceled to both and clears offer expiry timer cleanly",
      p1Can?.offerId === offerId && p2Can?.offerId === offerId && !anyExpired,
    );

    // Cancel after post-match window already elapsed closes window and emits WINDOW_CLOSED
    let lateClock = 5_000_000;
    const lateMgr = new RematchManager({ now: () => lateClock }, { postMatchWindowMs: 30_000, offerTtlMs: 15_000 });
    const l1 = fakeSocket("u-l1", "LateA");
    const l2 = fakeSocket("u-l2", "LateB");
    lateMgr.openWindow({
      matchId: "m-can-late",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u-l1", username: "LateA", socket: l1 },
      p2: { userId: "u-l2", username: "LateB", socket: l2 },
    });
    lateClock += 20_000;
    lateMgr.offerRematch(l1, { matchId: "m-can-late" });
    const lateOfferId = (l1.emitted.find((e) => e.event === "rematch:waiting")?.payload as { offerId?: string })?.offerId;
    lateClock += 12_000; // now = 32s (> 30s post-match window), still inside 15s offer TTL
    lateMgr.cancelRematch(l1, { matchId: "m-can-late", offerId: lateOfferId });
    const l2Closed = l2.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    check(
      "S7.2: cancel after 30s window closes window and emits WINDOW_CLOSED after rematch:canceled",
      l2.emitted.some((e) => e.event === "rematch:canceled") &&
        l2Closed?.code === "WINDOW_CLOSED" &&
        !lateMgr.hasOpenWindow("m-can-late"),
    );
    lateMgr.clearAll();
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 8: Socket Disconnect Cleanup & Second-Tab Isolation
  // -------------------------------------------------------------------------
  console.log("\nSuite 8: Socket Disconnect Cleanup & Second-Tab Isolation");
  {
    const mgr = new RematchManager({}, { postMatchWindowMs: 5_000, offerTtlMs: 60 });
    const p1 = fakeSocket("u1", "Alice");
    const p2 = fakeSocket("u2", "Bob");
    mgr.openWindow({
      matchId: "m-dc-idle",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u1", username: "Alice", socket: p1 },
      p2: { userId: "u2", username: "Bob", socket: p2 },
    });
    p1.connected = false;
    mgr.handleDisconnect(p1);
    const p2Left = p2.emitted.find((e) => e.event === "rematch:unavailable")?.payload as { code?: string } | undefined;
    check(
      "S8.1: idle disconnect notifies opponent with OPPONENT_LEFT and closes window",
      p2Left?.code === "OPPONENT_LEFT" && !mgr.hasOpenWindow("m-dc-idle"),
    );

    // Active offer + disconnect -> rematch:canceled + OPPONENT_LEFT and no late expiry
    const p3 = fakeSocket("u3", "Cara");
    const p4 = fakeSocket("u4", "Dan");
    mgr.openWindow({
      matchId: "m-dc-offer",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u3", username: "Cara", socket: p3 },
      p2: { userId: "u4", username: "Dan", socket: p4 },
    });
    mgr.offerRematch(p3, { matchId: "m-dc-offer" });
    p3.connected = false;
    mgr.handleDisconnect(p3);
    await waitMs(110);
    const p4Canceled = p4.emitted.some((e) => e.event === "rematch:canceled");
    const p4Left = p4.emitted.some(
      (e) => e.event === "rematch:unavailable" && (e.payload as { code?: string }).code === "OPPONENT_LEFT",
    );
    const p4Expired = p4.emitted.some((e) => e.event === "rematch:expired");
    check(
      "S8.2: active offer disconnect sends rematch:canceled + OPPONENT_LEFT and cancels expiry timer",
      p4Canceled && p4Left && !p4Expired,
    );

    // Second-tab isolation: rebindSocket must NOT steal active connected MatchLoader socket
    const p5 = fakeSocket("u5", "Eve");
    const p6 = fakeSocket("u6", "Frank");
    const tab2 = fakeSocket("u5", "Eve");
    mgr.openWindow({
      matchId: "m-tab2",
      gameId: "connect-4",
      mode: "PvP",
      currency: "COINS",
      stake: 0,
      p1: { userId: "u5", username: "Eve", socket: p5 },
      p2: { userId: "u6", username: "Frank", socket: p6 },
    });
    mgr.rebindSocket("u5", tab2);
    tab2.connected = false;
    mgr.handleDisconnect(tab2);
    check(
      "S8.3: second-tab socket cannot hijack active rematch window or tear it down on disconnect",
      mgr.hasOpenWindow("m-tab2") && p6.emitted.length === 0,
    );
    mgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 9: Atomic Accept, Mutual Offer, Side/Color Swap & Wager/Guest Guards
  // -------------------------------------------------------------------------
  console.log("\nSuite 9: Atomic Accept, Mutual Offer, Side/Color Swap & Wager/Guest Guards");
  {
    const launched: RematchLaunchParams[] = [];
    const launchGate: { release: (() => void) | null } = { release: null };
    const mgr = new RematchManager({
      generateSeed: () => 424242,
      launchMatch: async (params) => {
        launched.push(params);
        await new Promise<void>((resolve) => {
          launchGate.release = resolve;
        });
        return { matchId: `rematch-${launched.length}` };
      },
    });

    const alice = fakeSocket("u-alice", "Alice");
    const bob = fakeSocket("u-bob", "Bob");
    mgr.openWindow({
      matchId: "m-chess-1",
      gameId: "blitz-chess",
      mode: "Friend",
      currency: "COINS",
      stake: 50,
      p1: { userId: "u-alice", username: "Alice", socket: alice },
      p2: { userId: "u-bob", username: "Bob", socket: bob },
    });
    mgr.offerRematch(alice, { matchId: "m-chess-1" });
    const offerId = (bob.emitted.find((e) => e.event === "rematch:offered")?.payload as { offerId?: string })?.offerId;

    // Fire concurrent double-accept + decline + cancel while launchMatch is pending
    mgr.acceptRematch(bob, { matchId: "m-chess-1", offerId });
    mgr.acceptRematch(bob, { matchId: "m-chess-1", offerId });
    mgr.declineRematch(bob, { matchId: "m-chess-1", offerId });
    mgr.cancelRematch(alice, { matchId: "m-chess-1", offerId });
    launchGate.release?.();
    await waitMs(25);

    const bobStarted = bob.emitted.find((e) => e.event === "rematch:started")?.payload as
      | { matchId?: string; yourSeat?: string; sidesSwapped?: boolean }
      | undefined;
    const aliceStarted = alice.emitted.find((e) => e.event === "rematch:started")?.payload as
      | { matchId?: string; yourSeat?: string; sidesSwapped?: boolean }
      | undefined;

    check(
      "S9.1: concurrent accepts/decline/cancel launch EXACTLY 1 match atomically",
      launched.length === 1,
      `launched=${launched.length}`,
    );
    check(
      "S9.2: Rematch 1 swaps sides [Alice, Bob] -> [Bob=p1, Alice=p2], preserves mode='Friend', emits rematch:started",
      launched[0]?.p1.userId === "u-bob" &&
        launched[0]?.p2.userId === "u-alice" &&
        launched[0]?.mode === "Friend" &&
        bobStarted?.yourSeat === "p1" &&
        bobStarted?.sidesSwapped === true &&
        aliceStarted?.yourSeat === "p2" &&
        aliceStarted?.sidesSwapped === true,
    );

    // Rematch 2 swaps back [Bob, Alice] -> [Alice=p1, Bob=p2]
    const fastSwapMgr = new RematchManager({
      launchMatch: async (params) => {
        launched.push(params);
        return { matchId: `rematch-${launched.length}` };
      },
    });
    fastSwapMgr.openWindow({
      matchId: "m-chess-2",
      gameId: "blitz-chess",
      mode: "Friend",
      currency: "COINS",
      stake: 50,
      p1: { userId: "u-bob", username: "Bob", socket: bob },
      p2: { userId: "u-alice", username: "Alice", socket: alice },
    });
    // Mutual simultaneous offer atomically launches 1 match
    fastSwapMgr.offerRematch(bob, { matchId: "m-chess-2" });
    fastSwapMgr.offerRematch(alice, { matchId: "m-chess-2" });
    await waitMs(20);
    check(
      "S9.3: mutual simultaneous offer launches 1 match and swaps sides back to [Alice=p1, Bob=p2]",
      launched.length === 2 && launched[1]?.p1.userId === "u-alice" && launched[1]?.p2.userId === "u-bob",
    );

    // Guest guard: stake strictly forced to 0
    const guest = fakeSocket("guest_1234", "Guest_1234", { isGuest: true });
    const reg = fakeSocket("u-reg", "Registered");
    fastSwapMgr.openWindow({
      matchId: "m-guest",
      gameId: "connect-4",
      mode: "PvP",
      currency: "COINS",
      stake: 100,
      p1: { userId: "guest_1234", username: "Guest_1234", socket: guest },
      p2: { userId: "u-reg", username: "Registered", socket: reg },
    });
    fastSwapMgr.offerRematch(guest, { matchId: "m-guest" });
    fastSwapMgr.offerRematch(reg, { matchId: "m-guest" });
    await waitMs(20);
    check(
      "S9.4: guest rematch strictly enforces stake = 0",
      launched.length === 3 && launched[2]?.stake === 0,
      `stake=${launched[2]?.stake}`,
    );

    // Insufficient COINS escrow failure notifies BOTH players
    const poorMgr = new RematchManager({
      launchMatch: async () => ({ matchId: null, insufficientUserIds: ["u-bob"] }),
    });
    const richA = fakeSocket("u-alice", "Alice");
    const poorB = fakeSocket("u-bob", "Bob");
    poorMgr.openWindow({
      matchId: "m-poor",
      gameId: "blitz-chess",
      mode: "PvP",
      currency: "COINS",
      stake: 200,
      p1: { userId: "u-alice", username: "Alice", socket: richA },
      p2: { userId: "u-bob", username: "Bob", socket: poorB },
    });
    poorMgr.offerRematch(richA, { matchId: "m-poor" });
    poorMgr.acceptRematch(poorB, { matchId: "m-poor" });
    await waitMs(20);
    const richFail = richA.emitted.find((e) => e.event === "rematch:unavailable")?.payload as
      | { code?: string; reason?: string }
      | undefined;
    const poorFail = poorB.emitted.find((e) => e.event === "rematch:unavailable")?.payload as
      | { code?: string; reason?: string }
      | undefined;
    check(
      "S9.5: insufficient COINS failure emits INSUFFICIENT_COINS to BOTH players with tailored reasons",
      richFail?.code === "INSUFFICIENT_COINS" &&
        poorFail?.code === "INSUFFICIENT_COINS" &&
        Boolean(richFail.reason?.startsWith("Opponent")) &&
        Boolean(poorFail.reason?.startsWith("You")),
      `rich=${JSON.stringify(richFail)} poor=${JSON.stringify(poorFail)}`,
    );

    mgr.clearAll();
    fastSwapMgr.clearAll();
    poorMgr.clearAll();
  }

  // -------------------------------------------------------------------------
  // Suite 10: Client State Reducer, 3s Reveal Hold & Visual/i18n Guardrails
  // -------------------------------------------------------------------------
  console.log("\nSuite 10: Client State Reducer, 3s Reveal Hold & Visual/i18n Guardrails");
  {
    const revealBannerSrc = readFileSync(path.join(root, "packages/client/src/game-loader/FinalRevealBanner.tsx"), "utf8");
    check(
      "S10.1: FinalRevealBanner preserves FINAL_REVEAL_HOLD_MS = 3_000",
      revealBannerSrc.includes("export const FINAL_REVEAL_HOLD_MS = 3_000"),
    );

    const completedRes: Pick<MatchResolvedPayload, "outcome" | "abortCode"> = { outcome: "win" };
    const voidRes: Pick<MatchResolvedPayload, "outcome" | "abortCode"> = { outcome: "void", abortCode: "no_show" };
    check(
      "S10.2: shouldHoldFinalReveal holds for completed direct-PvP games and skips void/abort/arcade",
      shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "blitz-chess", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "connect-4", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "checkers", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "lexiduel", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "spot-the-difference", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "penalty-clash", resolution: completedRes }) &&
        shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "memory-heist", resolution: completedRes }) &&
        !shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "blitz-chess", resolution: voidRes }) &&
        !shouldHoldFinalReveal({ prevPhaseKind: "playing", gameId: "space-blaster", resolution: completedRes }),
    );

    // Clock-skew-free remainingMs & reducer transitions
    const remaining = computeRemainingOfferMs({
      remainingMs: 14_200,
      expiresAt: 9_999_999_999_999,
      serverTimeMs: 1,
      ttlMs: 15_000,
    });
    check(
      "S10.3: computeRemainingOfferMs prefers clock-skew-free remainingMs and formatRematchSeconds rounds up",
      remaining === 14_200 && formatRematchSeconds(14_200) === 15 && formatRematchSeconds(0) === 0,
    );

    let st: RematchState = { kind: "idle" };
    st = reduceRematchState(
      st,
      {
        type: "rematch:offered",
        payload: {
          matchId: "m-1",
          offerId: "o-1",
          fromUsername: "Bob",
          remainingMs: 15_000,
          ttlMs: 15_000,
          yourNextSeat: "p1",
          stake: 25,
          currency: "COINS",
        },
      },
      { nowMs: 10_000, currentMatchId: "m-1", hasOffered: false },
    );
    const offeredOk = st.kind === "offered" && st.expiresAtMs === 25_000 && st.yourNextSeat === "p1";

    // Stale match event ignored
    const afterStale = reduceRematchState(
      st,
      { type: "rematch:declined", payload: { matchId: "old-match", offerId: "o-old", reason: "declined" } },
      { nowMs: 11_000, currentMatchId: "m-1", hasOffered: false },
    );
    // Opponent cancels -> recipient can still offer once
    const afterOppCancel = reduceRematchState(
      st,
      { type: "rematch:canceled", payload: { matchId: "m-1", offerId: "o-1", reason: "canceled" } },
      { nowMs: 12_000, currentMatchId: "m-1", hasOffered: false },
    );
    // Waiting + ALREADY_OFFERED guard keeps waiting
    const waitingSt = reduceRematchState(
      { kind: "idle" },
      { type: "rematch:waiting", payload: { matchId: "m-1", offerId: "o-2", remainingMs: 15_000, ttlMs: 15_000 } },
      { nowMs: 13_000, currentMatchId: "m-1", hasOffered: true },
    );
    const guardedWaiting = reduceRematchState(
      waitingSt,
      { type: "rematch:unavailable", payload: { matchId: "m-1", code: "ALREADY_OFFERED", reason: "already" } },
      { nowMs: 13_100, currentMatchId: "m-1", hasOffered: true },
    );
    const selfCanceled = reduceRematchState(
      waitingSt,
      { type: "rematch:canceled", payload: { matchId: "m-1", offerId: "o-2", reason: "canceled" } },
      { nowMs: 14_000, currentMatchId: "m-1", hasOffered: true },
    );
    const resetMatched = reduceRematchState(
      selfCanceled,
      { type: "matched" },
      { nowMs: 15_000, currentMatchId: "m-2", hasOffered: false },
    );

    check(
      "S10.4: reduceRematchState handles offered, stale-match filter, opponent-cancel, ALREADY_OFFERED guard, self-cancel, and matched reset",
      offeredOk &&
        afterStale.kind === "offered" &&
        afterOppCancel.kind === "canceled" &&
        !afterOppCancel.selfCanceled &&
        afterOppCancel.canOfferAgain &&
        guardedWaiting.kind === "waiting" &&
        selfCanceled.kind === "canceled" &&
        selfCanceled.selfCanceled &&
        !selfCanceled.canOfferAgain &&
        resetMatched.kind === "idle",
    );

    check(
      "S10.5: getNextSeatLabelKey maps blitz-chess, connect-4, checkers seats accurately",
      getNextSeatLabelKey("blitz-chess", "p1") === "rematch.sideWhite" &&
        getNextSeatLabelKey("blitz-chess", "p2") === "rematch.sideBlack" &&
        getNextSeatLabelKey("connect-4", "p1") === "rematch.sideRed" &&
        getNextSeatLabelKey("connect-4", "p2") === "rematch.sideGold" &&
        getNextSeatLabelKey("checkers", "p1") === "rematch.sideRed" &&
        getNextSeatLabelKey("checkers", "p2") === "rematch.sideBlack" &&
        getNextSeatLabelKey("space-blaster", "p1") === null,
    );

    const rematchDict = (en as Record<string, unknown>).rematch as Record<string, unknown> | undefined;
    const requiredKeys = [
      "offerBtn",
      "acceptBtn",
      "declineBtn",
      "cancelBtn",
      "findNewBtn",
      "findNewInsteadBtn",
      "soloPracticeBtn",
      "challengeTitle",
      "challengeSubtitle",
      "waitingTitle",
      "waitingSubtitle",
      "declinedNotice",
      "expiredNotice",
      "selfCanceledNotice",
      "opponentCanceledNotice",
      "opponentDisconnectedNotice",
      "voidCancelledNotice",
      "insufficientSelf",
      "insufficientOpponent",
      "windowExpiredNotice",
      "sidesSwappedBanner",
      "nextSideLabel",
      "sideWhite",
      "sideBlack",
      "sideRed",
      "sideGold",
      "wagerChip",
      "freePlayChip",
      "secondsLeft",
    ];
    const missingKeys = requiredKeys.filter((k) => !rematchDict || typeof rematchDict[k] !== "string" || !String(rematchDict[k]).trim());
    check(
      "S10.6: en.json defines all required rematch.* English keys",
      missingKeys.length === 0,
      missingKeys.length ? `missing=${missingKeys.join(",")}` : undefined,
    );

    const matchLoaderSrc = readFileSync(path.join(root, "packages/client/src/game-loader/MatchLoader.tsx"), "utf8");
    const turnMatchSrc = readFileSync(path.join(root, "packages/client/src/game-loader/TurnBasedPvpMatch.tsx"), "utf8");
    const tokensSrc = readFileSync(path.join(root, "packages/client/src/styles/tokens.css"), "utf8");
    const rematchCssStart = tokensSrc.indexOf("/* ---------- 1v1 Rematch Challenge Card ---------- */");
    const rematchCss = rematchCssStart >= 0 ? tokensSrc.slice(rematchCssStart) : "";
    const forbiddenColorRe = /7c3aed|ec4899|rgba\(\s*124\s*,\s*58\s*,\s*237/i;
    check(
      "S10.7: zero purple/pink colors in MatchLoader, TurnBasedPvpMatch, and rematch CSS; prefers-reduced-motion honored",
      !forbiddenColorRe.test(matchLoaderSrc) &&
        !forbiddenColorRe.test(turnMatchSrc) &&
        !forbiddenColorRe.test(rematchCss) &&
        rematchCss.includes("@media (prefers-reduced-motion: reduce)") &&
        rematchCss.includes(".ac-rematch-pulse") &&
        rematchCss.includes(".ac-rematch-bar") &&
        rematchCss.includes("tabular-nums"),
    );
  }

  console.log(`\n1v1 Rematch Challenge Check: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

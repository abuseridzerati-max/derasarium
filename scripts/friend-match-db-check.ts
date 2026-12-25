import { CHECKERS_AUTHORITY_VERSION } from '@derasarium/shared';
// Disposable local PostgreSQL integration suite for Friend Match custom rules & Coins stakes.
// Run: TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:54329/derasarium_local_test" npx tsx scripts/friend-match-db-check.ts
import "./require-disposable-test-database.ts";

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type {
  GuestLinkCreatedPayload,
  MatchedPayload,
  MatchResolvedPayload,
  TurnMatchStatePayload,
} from "@derasarium/shared";
import { tournamentTestDatabase } from "./tournament-test-database.ts";
import { db } from "../packages/server/src/db/client.ts";
import {
  ledgerEntries,
  matchesHistory,
  matchSettlements,
  playerRatingEvents,
  users,
} from "../packages/server/src/db/schema.ts";
import { getBalances } from "../packages/server/src/wallet/ledger.ts";
import {
  handleCreateGuestLink,
  handleJoinGuestLink,
} from "../packages/server/src/matchmaking/invites.ts";
import { SNAKE_DUEL_VERSION, type AuthoritySnapshot } from "@derasarium/shared";
import { prismInput, submitScore } from "../packages/server/src/matchmaking/matches.ts";
import { turnBasedPvpRuntime } from "../packages/server/src/matchmaking/turnBasedPvp.ts";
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

function fakeSocket(userId: string, username: string, isGuest = false): FakeSocket {
  const emitted: Emitted[] = [];
  const socket = {
    connected: true,
    handshake: { auth: { checkersVersion: CHECKERS_AUTHORITY_VERSION } },
    get volatile() { return this },
    data: { userId, username, isGuest } as MatchmakingSocketData,
    emit(event: string, payload: unknown) {
      emitted.push({ event, payload });
      return true;
    },
    emitted,
  };
  return socket as unknown as FakeSocket;
}

async function waitForEvent<T = unknown>(
  socket: FakeSocket,
  event: string,
  timeoutMs = 5_000,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = socket.emitted.find((e) => e.event === event);
    if (found) return found.payload as T;
    await new Promise((r) => setTimeout(r, 20));
  }
  return null;
}

async function waitForCondition(predicate: () => Promise<boolean>, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

async function createUserWithCoins(id: string, username: string, initialCoins: number): Promise<void> {
  await db
    .insert(users)
    .values({
      id,
      username,
      passwordHash: "test-only-hash",
    })
    .onConflictDoNothing();

  if (initialCoins > 0) {
    await db.insert(ledgerEntries).values({
      id: randomUUID(),
      userId: id,
      currency: "COINS",
      amount: initialCoins,
      reason: `test_seed:${id}:${randomUUID()}`,
    });
  }
}

async function main() {
  console.log("friend-match-db-check");
  const cleanup = await tournamentTestDatabase();

  try {
    // -------------------------------------------------------------------------
    // Test 1: Funded registered users play staked Checkers 5+2 Friend Match
    // -------------------------------------------------------------------------
    console.log("\nTest 1: Staked Checkers 5+2 Friend Invite Link (escrow, 0% rake payout, unrated)");
    {
      const hostId = "fm_host_1";
      const joinerId = "fm_joiner_1";
      await createUserWithCoins(hostId, "FMHostOne", 200);
      await createUserWithCoins(joinerId, "FMJoinerOne", 200);

      const hostSock = fakeSocket(hostId, "FMHostOne");
      const joinerSock = fakeSocket(joinerId, "FMJoinerOne");

      handleCreateGuestLink(hostSock, {
        gameId: "checkers",
        currency: "COINS",
        stake: 50,
        rules: { timeControlSec: 300, incrementSec: 2, allowRematch: true },
      });

      const created = await waitForEvent<GuestLinkCreatedPayload>(hostSock, "guestLinkCreated");
      check("T1: host receives guestLinkCreated with stake 50 & rules", Boolean(created && created.stake === 50 && created.rules?.timeControlSec === 300 && created.rules?.incrementSec === 2));

      handleJoinGuestLink(joinerSock, { code: created!.code, expectedStake: 50 });

      const hostMatched = await waitForEvent<MatchedPayload>(hostSock, "matched");
      const joinerMatched = await waitForEvent<MatchedPayload>(joinerSock, "matched");
      check(
        "T1: both players receive matched with stake 50 & custom rules",
        Boolean(
          hostMatched &&
            joinerMatched &&
            hostMatched.matchId === joinerMatched.matchId &&
            hostMatched.stake === 50 &&
            hostMatched.currency === "COINS" &&
            hostMatched.rules?.timeControlSec === 300 &&
            hostMatched.rules?.incrementSec === 2,
        ),
      );

      const matchId = hostMatched!.matchId;

      // Verify Checkers initial clock is 300_000ms (5 min) from custom rules
      const stateEvent = await waitForEvent<TurnMatchStatePayload>(hostSock, "turn_match:state");
      check(
        "T1: Checkers turn_match:state starts with 5-minute clock (300_000ms)",
        Boolean(stateEvent && stateEvent.p1ClockMs >= 295_000 && stateEvent.p1ClockMs <= 300_000 && stateEvent.p2ClockMs === 300_000),
        stateEvent ? `p1=${stateEvent.p1ClockMs}, p2=${stateEvent.p2ClockMs}` : "no state event",
      );

      // Verify escrowed balances while match is active
      const hostMidBal = await getBalances(hostId);
      const joinerMidBal = await getBalances(joinerId);
      check("T1: both wallets debited -50 COINS into escrow", hostMidBal.coins === 150 && joinerMidBal.coins === 150, `host=${hostMidBal.coins}, joiner=${joinerMidBal.coins}`);

      // Verify matches_history row records currency='COINS', stake=50
      const historyRow = await db.query.matchesHistory.findFirst({
        where: eq(matchesHistory.id, matchId),
      });
      check("T1: matches_history stores currency='COINS' and stake=50", Boolean(historyRow && historyRow.currency === "COINS" && historyRow.stake === 50));

      // Joiner resigns -> host wins 2x stake (100 COINS) with 0% rake
      turnBasedPvpRuntime.handleResign(joinerSock, { matchId });
      const resolved = await waitForEvent<MatchResolvedPayload>(hostSock, "matchResolved");
      check("T1: host receives matchResolved with outcome='win' and no ratingChange", Boolean(resolved && resolved.outcome === "win" && resolved.ratingChange === undefined));

      const settledOk = await waitForCondition(async () => {
        const s = await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, matchId) });
        return Boolean(s && s.status === "PAYOUT");
      });
      check("T1: match_settlements records PAYOUT", settledOk);

      const settlement = await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, matchId) });
      check(
        "T1: 0% rake payout (winnerPayout=100, rakeFee=0)",
        Boolean(settlement && settlement.winnerPayout === 100 && settlement.rakeFee === 0 && settlement.winnerId === hostId),
        settlement ? `payout=${settlement.winnerPayout}, rake=${settlement.rakeFee}` : "missing",
      );

      const hostFinalBal = await getBalances(hostId);
      const joinerFinalBal = await getBalances(joinerId);
      check("T1: final balances reflect 0%-rake +50 / -50 net transfer", hostFinalBal.coins === 250 && joinerFinalBal.coins === 150, `host=${hostFinalBal.coins}, joiner=${joinerFinalBal.coins}`);

      const ratingEvents = await db.query.playerRatingEvents.findMany({
        where: eq(playerRatingEvents.matchId, matchId),
      });
      check("T1: Friend match writes ZERO player_rating_events (strictly unrated)", ratingEvents.length === 0, `found=${ratingEvents.length}`);
    }

    // -------------------------------------------------------------------------
    // Test 2: Draw on a staked Friend Invite Link refunds both wallets
    // -------------------------------------------------------------------------
    console.log("\nTest 2: Draw on staked Friend Invite Link (stake=25) refunds both wallets");
    {
      const hostId = "fm_host_2";
      const joinerId = "fm_joiner_2";
      await createUserWithCoins(hostId, "FMHostTwo", 100);
      await createUserWithCoins(joinerId, "FMJoinerTwo", 100);

      const hostSock = fakeSocket(hostId, "FMHostTwo");
      const joinerSock = fakeSocket(joinerId, "FMJoinerTwo");

      handleCreateGuestLink(hostSock, {
        gameId: "neon-snake",
        currency: "COINS",
        stake: 25,
        rules: { durationSec: 120, allowRematch: true },
      });

      const created = await waitForEvent<GuestLinkCreatedPayload>(hostSock, "guestLinkCreated");
      check("T2: neon-snake stake=25 link created", Boolean(created && created.stake === 25));

      handleJoinGuestLink(joinerSock, { code: created!.code, expectedStake: 25 });
      const hostMatched = await waitForEvent<MatchedPayload>(hostSock, "matched");
      check("T2: neon-snake staked friend match started", Boolean(hostMatched && hostMatched.stake === 25));

      const matchId = hostMatched!.matchId;
      // Scores from the old arcade protocol must not settle a live Snake duel.
      await submitScore(hostSock, { matchId, score: 400, reason: "gameover" });
      await submitScore(joinerSock, { matchId, score: 0, reason: "gameover" });
      check("T2: client scores do not end a Snake duel", !hostSock.emitted.some(e=>e.event==="matchResolved"));
      for (const socket of [hostSock,joinerSock]) {
        const frame = await waitForEvent<AuthoritySnapshot>(socket,"prism:frame");
        if(!frame) throw Error("Missing Snake ready frame");
        prismInput(socket,{sessionId:matchId,instanceId:matchId,matchId,gameId:"neon-snake",version:SNAKE_DUEL_VERSION,nonce:"",seq:1,epoch:frame.epoch,snapshot:frame.seq});
      }
      // Identical movement from the same seed must yield a server-scored draw.
      const resolved = await waitForEvent<MatchResolvedPayload>(hostSock, "matchResolved", 14_000);
      check("T2: server produced the final Snake replay",hostSock.emitted.some(e=>e.event==="prism:frame" && (e.payload as AuthoritySnapshot).snakeHistory?.length===0));
      check("T2: matchResolved reports draw", Boolean(resolved && resolved.outcome === "draw"));

      const settlement = await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, matchId) });
      check(
        "T2: match_settlements records DRAW refund (rakeFee=0)",
        Boolean(settlement && settlement.status === "DRAW" && settlement.rakeFee === 0),
        settlement ? `status=${settlement.status}, rake=${settlement.rakeFee}` : "missing",
      );

      const hostFinalBal = await getBalances(hostId);
      const joinerFinalBal = await getBalances(joinerId);
      check("T2: both wallets refunded to starting balance (100 COINS)", hostFinalBal.coins === 100 && joinerFinalBal.coins === 100, `host=${hostFinalBal.coins}, joiner=${joinerFinalBal.coins}`);

      const ratingEvents = await db.query.playerRatingEvents.findMany({
        where: eq(playerRatingEvents.matchId, matchId),
      });
      check("T2: Draw Friend match writes ZERO player_rating_events", ratingEvents.length === 0);
    }

    // -------------------------------------------------------------------------
    // Test 3: Underfunded joiner (< 50 COINS) cannot start a stake=50 Friend Match
    // -------------------------------------------------------------------------
    console.log("\nTest 3: Underfunded joiner blocked with inviteError and zero Coins debited");
    {
      const hostId = "fm_host_3";
      const joinerId = "fm_joiner_3";
      await createUserWithCoins(hostId, "FMHostThree", 200);
      await createUserWithCoins(joinerId, "FMJoinerThree", 20);

      const hostSock = fakeSocket(hostId, "FMHostThree");
      const joinerSock = fakeSocket(joinerId, "FMJoinerThree");

      handleCreateGuestLink(hostSock, {
        gameId: "checkers",
        currency: "COINS",
        stake: 50,
        rules: { timeControlSec: 180, incrementSec: 0, allowRematch: true },
      });

      const created = await waitForEvent<GuestLinkCreatedPayload>(hostSock, "guestLinkCreated");
      check("T3: host with 200 COINS creates stake=50 link", Boolean(created && created.stake === 50));

      handleJoinGuestLink(joinerSock, { code: created!.code, expectedStake: 50 });

      const joinerErr = await waitForEvent<{ message?: string }>(joinerSock, "inviteError");
      check(
        "T3: underfunded joiner receives inviteError mentioning COINS",
        Boolean(joinerErr && typeof joinerErr.message === "string" && /coins/i.test(joinerErr.message)),
        joinerErr ? JSON.stringify(joinerErr) : "no inviteError",
      );

      const hostMatched = hostSock.emitted.find((e) => e.event === "matched");
      const joinerMatched = joinerSock.emitted.find((e) => e.event === "matched");
      check("T3: no match started for either player", !hostMatched && !joinerMatched);

      const hostBal = await getBalances(hostId);
      const joinerBal = await getBalances(joinerId);
      check("T3: zero Coins debited from host (200) or joiner (20)", hostBal.coins === 200 && joinerBal.coins === 20, `host=${hostBal.coins}, joiner=${joinerBal.coins}`);
    }

    // -------------------------------------------------------------------------
    // Test 4: Arcade Friend Match with allowRematch: false propagates canRematch=false
    // -------------------------------------------------------------------------
    console.log("\nTest 4: Arcade Friend Match with { forfeitGraceSec: 60, allowRematch: false }");
    {
      const hostId = "fm_host_4";
      const joinerId = "fm_joiner_4";
      await createUserWithCoins(hostId, "FMHostFour", 100);
      await createUserWithCoins(joinerId, "FMJoinerFour", 100);

      const hostSock = fakeSocket(hostId, "FMHostFour");
      const joinerSock = fakeSocket(joinerId, "FMJoinerFour");

      handleCreateGuestLink(hostSock, {
        gameId: "brick-breaker",
        currency: "COINS",
        stake: 0,
        rules: { forfeitGraceSec: 60, allowRematch: false },
      });

      const created = await waitForEvent<GuestLinkCreatedPayload>(hostSock, "guestLinkCreated");
      check("T4: arcade custom rules link created", Boolean(created && created.rules?.forfeitGraceSec === 60 && created.rules?.allowRematch === false));

      handleJoinGuestLink(joinerSock, { code: created!.code, expectedStake: 0 });
      const hostMatched = await waitForEvent<MatchedPayload>(hostSock, "matched");
      check("T4: arcade match started with custom rules", Boolean(hostMatched && hostMatched.rules?.forfeitGraceSec === 60 && hostMatched.rules?.allowRematch === false));

      const matchId = hostMatched!.matchId;
      submitScore(hostSock, { matchId, score: 500, reason: "gameover" });
      submitScore(joinerSock, { matchId, score: 250, reason: "gameover" });

      const hostResolved = await waitForEvent<MatchResolvedPayload>(hostSock, "matchResolved");
      const joinerResolved = await waitForEvent<MatchResolvedPayload>(joinerSock, "matchResolved");
      check(
        "T4: matchResolved carries canRematch === false for both players",
        Boolean(hostResolved && joinerResolved && hostResolved.canRematch === false && joinerResolved.canRematch === false),
        `host=${String(hostResolved?.canRematch)}, joiner=${String(joinerResolved?.canRematch)}`,
      );
    }
  } finally {
    turnBasedPvpRuntime.close();
    await cleanup();
  }

  console.log(`\nfriend-match-db-check: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("friend-match-db-check crashed:", err);
  process.exit(1);
});

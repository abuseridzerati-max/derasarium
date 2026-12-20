// DB-free verification for Stage 3 client match-route & queue-state logic:
// T9  (refresh with stored marker that has matchId + lookup ACTIVE -> active-game state),
// T14 (refresh with stored marker that has NO matchId / queued state -> cleared, lobby, no "Restoring"),
// T19 (/game/<id> parses; /game/ and /game/<id>/extra do not),
// T20 (queueExpired, queueCancelled, queueError each clear marker and return to pre-launch with message),
// T21 (lookup 404 -> generic not-found state, no match data used),
// T22 (lookup returns finished match -> result screen state, game NOT started).
import type { MatchLookupResponse } from "@derasarium/shared";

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

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { dump: () => Record<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    dump: () => Object.fromEntries(store.entries()),
  };
}

const VALID_GAMES = new Set(["space-blaster", "blitz-chess", "cyber-hopper", "connect-4", "checkers"]);
const isValidGame = (id: string) => VALID_GAMES.has(id);

async function main() {
  let mod: any = null;
  try {
    mod = await import("../packages/client/src/matchmaking/matchRouteState.ts");
  } catch {
    mod = null;
  }

  check(
    "Setup: client matchRouteState module exists",
    Boolean(
      mod &&
        typeof mod.parseGameMatchPath === "function" &&
        typeof mod.readActiveMatchMarker === "function" &&
        typeof mod.writeActiveMatchMarker === "function" &&
        typeof mod.selectMatchPageState === "function" &&
        typeof mod.reduceQueueEvent === "function",
    ),
    mod ? "missing expected exports" : "module does not exist yet",
  );

  // -------------------------------------------------------------------------
  // T19: Route parsing for /game/:id
  // -------------------------------------------------------------------------
  console.log("\nT19: Route parsing for /game/:id");
  {
    const parse = mod?.parseGameMatchPath as ((p: string) => string | null) | undefined;
    const validUuid = "550e8400-e29b-41d4-a716-446655440000";
    check(
      "T19a: /game/<id> parses matchId cleanly",
      typeof parse === "function" && parse(`/game/${validUuid}`) === validUuid && parse("/game/match_abc123") === "match_abc123",
      `got=${typeof parse === "function" ? String(parse(`/game/${validUuid}`)) : "missing"}`,
    );
    check(
      "T19b: /game/ and /game do NOT parse",
      typeof parse === "function" && parse("/game/") === null && parse("/game") === null,
      `slash=${typeof parse === "function" ? String(parse("/game/")) : "missing"}`,
    );
    check(
      "T19c: /game/<id>/extra does NOT parse",
      typeof parse === "function" && parse(`/game/${validUuid}/extra`) === null,
      `extra=${typeof parse === "function" ? String(parse(`/game/${validUuid}/extra`)) : "missing"}`,
    );
  }

  // -------------------------------------------------------------------------
  // T9: Refresh with stored marker that has matchId + lookup ACTIVE -> active state
  // -------------------------------------------------------------------------
  console.log("\nT9: Refresh with active matchId marker + ACTIVE lookup");
  {
    const storage = createMemoryStorage();
    const write = mod?.writeActiveMatchMarker as ((s: StorageLike, m: any) => void) | undefined;
    const read = mod?.readActiveMatchMarker as ((s: StorageLike, ok: (id: string) => boolean) => any) | undefined;
    const select = mod?.selectMatchPageState as ((input: any) => any) | undefined;

    if (write) {
      write(storage, { id: "blitz-chess", title: "Blitz Chess", matchId: "match-t9-live" });
    }
    const restored = read ? read(storage, isValidGame) : null;
    const activeMatch: MatchLookupResponse = {
      matchId: "match-t9-live",
      gameId: "blitz-chess",
      seed: 123456,
      currency: "COINS",
      stake: 10,
      status: "ACTIVE",
      yourUsername: "Alice",
      opponentUsername: "Bob",
      startedAt: "2026-11-29T00:00:00.000Z",
      endedAt: null,
      result: null,
      turnMatchState: {
        matchId: "match-t9-live",
        gameId: "blitz-chess",
        yourSeat: "p1",
        activeTurn: "p1",
        turnNumber: 4,
        p1Username: "Alice",
        p2Username: "Bob",
        p1ClockMs: 170_000,
        p2ClockMs: 165_000,
        serverTimeMs: 1_700_000_000_000,
        boardState: { fen: "start" },
        lastMove: null,
      },
    };
    const state = select ? select({ kind: "loaded", match: activeMatch }) : null;
    check(
      "T9a: stored marker with matchId is preserved on refresh",
      Boolean(restored && restored.matchId === "match-t9-live" && restored.id === "blitz-chess"),
      `restored=${JSON.stringify(restored)}`,
    );
    check(
      "T9b: lookup returning ACTIVE selects active-game state with match payload",
      Boolean(state && state.kind === "active" && state.match?.matchId === "match-t9-live" && state.match?.turnMatchState?.yourSeat === "p1"),
      `state=${JSON.stringify(state)}`,
    );
  }

  // -------------------------------------------------------------------------
  // T14: Refresh with marker that has NO matchId (queued state) -> cleared, lobby
  // -------------------------------------------------------------------------
  console.log("\nT14: Stale queued marker without matchId is cleared on refresh");
  {
    const storage = createMemoryStorage({
      derasarium_active_match: JSON.stringify({ id: "space-blaster", title: "Space Blaster" }),
    });
    const read = mod?.readActiveMatchMarker as ((s: StorageLike, ok: (id: string) => boolean) => any) | undefined;
    const restored = read ? read(storage, isValidGame) : "NOT_IMPLEMENTED";
    const remaining = storage.getItem("derasarium_active_match");
    check(
      "T14: marker without matchId is cleared from storage and returns null (no Restoring hang)",
      typeof read === "function" && restored === null && remaining === null,
      `restored=${JSON.stringify(restored)} remaining=${String(remaining)}`,
    );
  }

  // -------------------------------------------------------------------------
  // T20: queueExpired, queueCancelled, queueError clear marker & return to pre-launch
  // -------------------------------------------------------------------------
  console.log("\nT20: Queue end events clear marker and return to pre-launch with message");
  {
    const reduce = mod?.reduceQueueEvent as ((e: any, s: StorageLike) => any) | undefined;
    for (const evType of ["queueExpired", "queueCancelled", "queueError"] as const) {
      const storage = createMemoryStorage({
        derasarium_active_match: JSON.stringify({ id: "space-blaster", title: "Space Blaster", matchId: "old-id" }),
      });
      const out = reduce ? reduce({ type: evType, message: evType === "queueError" ? "Insufficient Coins." : undefined }, storage) : null;
      check(
        `T20 (${evType}): clears marker and returns to pre-launch with clear message`,
        Boolean(
          out &&
            out.returnToPreLaunch === true &&
            typeof out.message === "string" &&
            out.message.trim().length > 0 &&
            storage.getItem("derasarium_active_match") === null,
        ),
        `out=${JSON.stringify(out)} remaining=${String(storage.getItem("derasarium_active_match"))}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // T21: Lookup 404 -> generic not-found state with no match data
  // -------------------------------------------------------------------------
  console.log("\nT21: Lookup 404 selects generic not-found state");
  {
    const select = mod?.selectMatchPageState as ((input: any) => any) | undefined;
    const state = select ? select({ kind: "http-error", status: 404, message: "Match not found." }) : null;
    check(
      "T21: HTTP 404 selects generic not-found state without any match data",
      Boolean(
        state &&
          state.kind === "not-found" &&
          typeof state.message === "string" &&
          state.message.length > 0 &&
          !("match" in state),
      ),
      `state=${JSON.stringify(state)}`,
    );
  }

  // -------------------------------------------------------------------------
  // T22: Lookup finished match -> result screen state, game NOT started
  // -------------------------------------------------------------------------
  console.log("\nT22: Lookup finished match selects result screen (does not start game)");
  {
    const select = mod?.selectMatchPageState as ((input: any) => any) | undefined;
    const finishedMatch: MatchLookupResponse = {
      matchId: "match-t22-done",
      gameId: "space-blaster",
      seed: 987654,
      currency: "COINS",
      stake: 25,
      status: "COMPLETED",
      yourUsername: "Alice",
      opponentUsername: "Bob",
      startedAt: "2026-11-29T00:00:00.000Z",
      endedAt: "2026-11-29T00:02:00.000Z",
      result: {
        outcome: "win",
        yourScore: 777,
        opponentScore: 333,
        winnerId: "u1",
        statusReason: "Winner: u1",
      },
      turnMatchState: null,
    };
    const state = select ? select({ kind: "loaded", match: finishedMatch }) : null;
    check(
      "T22: finished match selects finished result-screen state (kind !== 'active')",
      Boolean(
        state &&
          state.kind === "finished" &&
          state.match?.matchId === "match-t22-done" &&
          state.match?.result?.outcome === "win" &&
          state.match?.result?.yourScore === 777,
      ),
      `state=${JSON.stringify(state)}`,
    );
  }

  // -------------------------------------------------------------------------
  // T29: Cancelled/aborted match messaging (outcome=void checked BEFORE you.status=forfeited)
  // -------------------------------------------------------------------------
  console.log("\nT29: Aborted/cancelled match messaging never mislabels player as forfeited");
  {
    const selectBanner = mod?.selectResolvedBanner as ((r: any) => any) | undefined;
    const selectFinished = mod?.selectFinishedMatchCopy as ((m: any) => any) | undefined;

    const abortedWithReason = selectBanner
      ? selectBanner({
          matchId: "match-t29-a",
          outcome: "void",
          you: { username: "Alice", score: null, reason: null, status: "forfeited" },
          opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
          canRematch: false,
          reason: "Match cancelled — opponent failed to join in time. Your stake has been refunded.",
        })
      : null;

    const abortedDefault = selectBanner
      ? selectBanner({
          matchId: "match-t29-b",
          outcome: "void",
          you: { username: "Alice", score: null, reason: null, status: "forfeited" },
          opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
          canRematch: false,
        })
      : null;

    const realForfeitLoss = selectBanner
      ? selectBanner({
          matchId: "match-t29-c",
          outcome: "loss",
          you: { username: "Alice", score: null, reason: null, status: "forfeited" },
          opponent: { username: "Bob", score: 150, reason: "done", status: "completed" },
          canRematch: true,
        })
      : null;

    const abortedLookupCopy = selectFinished
      ? selectFinished({
          matchId: "match-t29-d",
          gameId: "space-blaster",
          seed: 123,
          currency: "COINS",
          stake: 25,
          status: "ABORTED",
          yourUsername: "Alice",
          opponentUsername: "Bob",
          startedAt: "2026-11-29T00:00:00.000Z",
          endedAt: "2026-11-29T00:00:20.000Z",
          result: {
            outcome: "void",
            yourScore: 0,
            opponentScore: 0,
            winnerId: null,
            statusReason: "Aborted: player failed to join in time",
          },
          turnMatchState: null,
        })
      : null;

    check(
      "T29a: outcome=void with you.status=forfeited shows CANCELLED + reason (never 'You forfeited')",
      Boolean(
        abortedWithReason &&
          abortedWithReason.badge?.label === "CANCELLED" &&
          typeof abortedWithReason.message === "string" &&
          abortedWithReason.message.toLowerCase().includes("cancelled") &&
          abortedWithReason.message.toLowerCase().includes("refunded") &&
          !abortedWithReason.message.toLowerCase().includes("you forfeited"),
      ),
      `got=${JSON.stringify(abortedWithReason)}`,
    );
    check(
      "T29b: outcome=void without custom reason falls back to cancelled/refunded copy",
      Boolean(
        abortedDefault &&
          abortedDefault.badge?.label === "CANCELLED" &&
          typeof abortedDefault.message === "string" &&
          abortedDefault.message.toLowerCase().includes("cancelled") &&
          abortedDefault.message.toLowerCase().includes("refunded") &&
          !abortedDefault.message.toLowerCase().includes("you forfeited"),
      ),
      `got=${JSON.stringify(abortedDefault)}`,
    );
    check(
      "T29c (control): genuine forfeit loss (outcome=loss, you.status=forfeited) still shows forfeit message",
      Boolean(
        realForfeitLoss &&
          realForfeitLoss.badge?.label === "DEFEAT" &&
          typeof realForfeitLoss.message === "string" &&
          realForfeitLoss.message.toLowerCase().includes("you forfeited"),
      ),
      `got=${JSON.stringify(realForfeitLoss)}`,
    );
    check(
      "T29d: MatchPage copy for ABORTED match shows Match Cancelled and stake refunded note",
      Boolean(
        abortedLookupCopy &&
          abortedLookupCopy.headline === "Match Cancelled" &&
          typeof abortedLookupCopy.note === "string" &&
          abortedLookupCopy.note.toLowerCase().includes("refunded"),
      ),
      `got=${JSON.stringify(abortedLookupCopy)}`,
    );
  }

  // -------------------------------------------------------------------------
  // T33: Final reveal hold preservation, rematch state buffering, and MatchPage rematch marker update
  // -------------------------------------------------------------------------
  console.log("\nT33: Final reveal hold preservation & MatchPage rematch marker replacement");
  {
    const rematchMod = await import("../packages/client/src/matchmaking/rematchState.ts");
    const holdsDuringOffer = rematchMod.shouldHoldFinalReveal({
      prevPhaseKind: "playing",
      gameId: "blitz-chess",
      resolution: { outcome: "win" },
    });
    const skipsOnVoid = rematchMod.shouldHoldFinalReveal({
      prevPhaseKind: "playing",
      gameId: "blitz-chess",
      resolution: { outcome: "void", abortCode: "no_show" },
    });
    const bufferedOffer = rematchMod.reduceRematchState(
      { kind: "idle" },
      {
        type: "rematch:offered",
        payload: {
          matchId: "match-t33-1",
          offerId: "offer-t33",
          fromUsername: "Bob",
          remainingMs: 15_000,
          ttlMs: 15_000,
          yourNextSeat: "p2",
        },
      },
      { nowMs: 50_000, currentMatchId: "match-t33-1", hasOffered: false },
    );
    check(
      "T33a: shouldHoldFinalReveal preserves 3s reveal hold for direct-PvP even while rematch:offered buffers",
      holdsDuringOffer && !skipsOnVoid && bufferedOffer.kind === "offered" && bufferedOffer.expiresAtMs === 65_000,
    );

    const storage = createMemoryStorage();
    const write = mod?.writeActiveMatchMarker as ((s: StorageLike, m: any) => void) | undefined;
    const clear = mod?.clearActiveMatchMarker as ((s: StorageLike) => void) | undefined;
    const read = mod?.readActiveMatchMarker as ((s: StorageLike, ok: (id: string) => boolean) => any) | undefined;

    write?.(storage, { id: "blitz-chess", title: "Blitz Chess", matchId: "match-t33-1" });
    clear?.(storage);
    write?.(storage, { id: "blitz-chess", title: "Blitz Chess", matchId: "match-t33-2" });
    const restoredAfterRematch = read ? read(storage, isValidGame) : null;
    check(
      "T33b: MatchPage onMatched replaces cleared Match 1 marker with Rematch Match 2 marker",
      Boolean(restoredAfterRematch && restoredAfterRematch.matchId === "match-t33-2" && restoredAfterRematch.id === "blitz-chess"),
      `restored=${JSON.stringify(restoredAfterRematch)}`,
    );
  }

  console.log(`\nStage 3/4 Client Flow: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

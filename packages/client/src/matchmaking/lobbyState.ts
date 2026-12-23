import { GAME_MANIFESTS, LOBBY_QUEUE_TIMEOUT_MS, type QueueStateEntry } from "@derasarium/shared";

export const QUEUE_TIMEOUT_MS = LOBBY_QUEUE_TIMEOUT_MS;

// Display hint only. The server verifies the original proof for all match actions.
export function guestDisplayId(proof: string | null): string | undefined {
  if (!proof) return;
  try {
    const body = proof.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { purpose, sub } = JSON.parse(atob(body));
    if (purpose === "guest" && typeof sub === "string" && /^guest_[a-f0-9-]{36}$/.test(sub)) return sub;
  } catch { /* No usable guest identity in this browser. */ }
  return undefined;
}

const casualGames = new Set<string>(GAME_MANIFESTS.filter(game => game.modes.includes("casual")).map(game => game.id));

export function freeWaitingCount(entries: readonly QueueStateEntry[], gameId: string, viewerId?: string): number {
  if (!casualGames.has(gameId)) return 0;
  const players = new Set<string>();
  for (const entry of entries) {
    if (entry.gameId === gameId && entry.currency === "COINS" && entry.stake === 0 &&
        entry.userId && entry.userId !== viewerId) players.add(entry.userId);
  }
  return players.size;
}

export function freeAlternatives(entries: readonly QueueStateEntry[], currentGameId: string, viewerId?: string) {
  const counts = Object.fromEntries(Array.from(casualGames, id => [id, freeWaitingCount(entries, id, viewerId)]));
  return selectPopulatedAlternatives(counts, currentGameId);
}

export interface LobbyCountSummaryItem {
  gameId: string;
  title: string;
  waitingCount: number;
  isActive: boolean;
}

export interface QueueTimeoutState {
  status: "searching" | "timed-out" | "matched";
  queuedAt: number;
  waitCycleStartedAt: number;
  elapsedMs: number;
  cycleElapsedMs: number;
  timeoutCount: number;
}

export type QueueTimeoutEvent =
  | { type: "tick"; nowMs: number }
  | { type: "keepWaiting"; nowMs: number }
  | { type: "matched" };

function sanitizeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Builds an ordered summary list of registered games and their live waiting counts.
 * Populated lobbies are sorted descending by waitingCount; never fabricates counts.
 */
export function buildLobbyCountSummaryItems(
  counts: Record<string, number>,
  options?: { includeZero?: boolean; limit?: number },
): LobbyCountSummaryItem[] {
  const includeZero = options?.includeZero ?? true;
  const items: Array<LobbyCountSummaryItem & { order: number }> = GAME_MANIFESTS.map((manifest, idx) => {
    const waitingCount = sanitizeCount(counts[manifest.id]);
    return {
      gameId: manifest.id,
      title: manifest.title,
      waitingCount,
      isActive: waitingCount > 0,
      order: idx,
    };
  });

  const filtered = includeZero ? items : items.filter((item) => item.waitingCount > 0);
  filtered.sort((a, b) => b.waitingCount - a.waitingCount || a.order - b.order);

  const sliced = typeof options?.limit === "number" && options.limit >= 0 ? filtered.slice(0, options.limit) : filtered;
  return sliced.map(({ gameId, title, waitingCount, isActive }) => ({
    gameId,
    title,
    waitingCount,
    isActive,
  }));
}

/**
 * Returns currently populated alternative games (waitingCount > 0, excluding currentGameId),
 * ordered descending by waiting count.
 */
export function selectPopulatedAlternatives(
  counts: Record<string, number>,
  currentGameId: string,
  limit = 4,
): LobbyCountSummaryItem[] {
  return buildLobbyCountSummaryItems(counts, { includeZero: false })
    .filter((item) => item.gameId !== currentGameId)
    .slice(0, Math.max(0, limit));
}

/**
 * Picks a safe, matchable Coins stake when switching to an active lobby:
 * - Guests ALWAYS get 0 (Free Play) so guests never hit guests_cannot_wager.
 * - Signed-in users prefer Free Play (0) if any seeker is in the free bucket;
 *   otherwise picks the lowest waiting stake they can afford, falling back to 0.
 */
export function pickSwitchLobbyStake(
  entries: readonly QueueStateEntry[],
  targetGameId: string,
  options: { isGuest: boolean; availableCoins: number },
): number {
  if (options.isGuest) return 0;
  const budget = Number.isFinite(options.availableCoins) ? Math.max(0, Math.floor(options.availableCoins)) : 0;
  const gameEntries = entries.filter((e) => e.gameId === targetGameId && e.currency === "COINS");
  if (gameEntries.length === 0) return 0;

  if (gameEntries.some((e) => e.stake === 0)) return 0;

  const affordableStakes = gameEntries
    .map((e) => (Number.isFinite(e.stake) && e.stake >= 0 ? Math.floor(e.stake) : -1))
    .filter((stake) => stake >= 0 && stake <= budget)
    .sort((a, b) => a - b);

  return affordableStakes[0] ?? 0;
}

export function createQueueTimeoutState(nowMs: number): QueueTimeoutState {
  return {
    status: "searching",
    queuedAt: nowMs,
    waitCycleStartedAt: nowMs,
    elapsedMs: 0,
    cycleElapsedMs: 0,
    timeoutCount: 0,
  };
}

export function reduceQueueTimeoutState(
  state: QueueTimeoutState,
  event: QueueTimeoutEvent,
  timeoutMs: number = QUEUE_TIMEOUT_MS,
): QueueTimeoutState {
  if (event.type === "matched") {
    return { ...state, status: "matched" };
  }
  if (state.status === "matched") {
    return state;
  }
  if (event.type === "keepWaiting") {
    const now = Math.max(state.queuedAt, event.nowMs);
    return {
      ...state,
      status: "searching",
      waitCycleStartedAt: now,
      elapsedMs: Math.max(0, now - state.queuedAt),
      cycleElapsedMs: 0,
    };
  }

  const now = Math.max(state.queuedAt, event.nowMs);
  const elapsedMs = Math.max(0, now - state.queuedAt);
  const cycleElapsedMs = Math.max(0, now - state.waitCycleStartedAt);
  if (state.status === "searching" && cycleElapsedMs >= timeoutMs) {
    return {
      ...state,
      status: "timed-out",
      elapsedMs,
      cycleElapsedMs,
      timeoutCount: state.timeoutCount + 1,
    };
  }
  return {
    ...state,
    elapsedMs,
    cycleElapsedMs,
  };
}

export function formatElapsedClock(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const mins = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, "0");
  const secs = (totalSec % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

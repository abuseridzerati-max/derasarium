import { recordPairWait } from '../analytics/waits';
import { logger } from '../utils/safeLogger';
import { randomInt } from "node:crypto";
import { GAME_MANIFESTS, type JoinQueuePayload, type LobbyCountsPayload, type QueueStateEntry, type RatingTierId } from "@derasarium/shared";
import type { MatchmakingSocket } from "./socketAuth";

export type QueueRatingMeta = {
  rating: number;
  ratingTier: RatingTierId;
  ratingProvisional: boolean;
};

export type QueueEntry = {
  socket: MatchmakingSocket;
  userId: string;
  username: string;
  avatarUrl?: string | null;
  currency: "COINS";
  stake: number;
  queuedAt?: number;
  rating?: number;
  ratingTier?: RatingTierId;
  ratingProvisional?: boolean;
};

export type LaunchMatchResult = {
  matchId: string | null;
  insufficientUserIds?: string[];
};

export type JoinQueueDeps = {
  isUserBusy?: (userId: string) => boolean;
  launchMatch?: (gameId: string, a: QueueEntry, b: QueueEntry) => Promise<LaunchMatchResult>;
  clearPendingInvites?: (a: MatchmakingSocket, b: MatchmakingSocket) => void;
  getPlayerQueueRating?: (userId: string, gameId: string) => Promise<QueueRatingMeta | null>;
};

export class QueueSeekConflictError extends Error {
  constructor(message = "You already have an active search. Cancel it before starting a new one.") {
    super(message);
    this.name = "QueueSeekConflictError";
  }
}

export const DEFAULT_SEEK_TTL_MS = 120_000;

let seekTtlOverrideForTests: number | null = null;

export function configureQueueForTests(options: { seekTtlMs?: number | null }): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Queue test controls require NODE_ENV=test.");
  }
  seekTtlOverrideForTests = options.seekTtlMs ?? null;
}

export function getEffectiveSeekTtlMs(): number {
  return seekTtlOverrideForTests ?? DEFAULT_SEEK_TTL_MS;
}

const VALID_GAME_IDS = new Set(GAME_MANIFESTS.map((g) => g.id));

const queues = new Map<string, QueueEntry[]>();
// Enforces at most one active seek per user across ALL buckets.
const userToQueueKey = new Map<string, string>();
// Per-user seek expiry timer (120s default, configurable for tests).
const seekTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Single-process pairing serialization lock (Render free plan runs 1 instance).
// Guarantees two concurrent matchmaking runs cannot pair the same player twice.
let pairingLockChain: Promise<void> = Promise.resolve();

export async function withPairingLock<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const prev = pairingLockChain;
  pairingLockChain = prev.then(
    () => next,
    () => next,
  );
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

type QueueChangeListener = () => void;
let queueChangeListener: QueueChangeListener | null = null;

export function setOnQueueChange(listener: QueueChangeListener | null): void {
  queueChangeListener = listener;
}

function notifyQueueChange(): void {
  if (queueChangeListener) {
    try {
      queueChangeListener();
    } catch (err) {
      logger.error("[queue] Error in queue change listener:", err);
    }
  }
}

function clearSeekTimer(userId: string): void {
  const timer = seekTimers.get(userId);
  if (timer) {
    clearTimeout(timer);
    seekTimers.delete(userId);
  }
}

function armSeekTimer(userId: string, key: string, gameId: string, entry: QueueEntry, ttlMs: number): void {
  clearSeekTimer(userId);
  const effectiveMs = Math.max(1, ttlMs);
  const queuedAt = entry.queuedAt ?? Date.now();
  const timer = setTimeout(() => {
    seekTimers.delete(userId);
    if (userToQueueKey.get(userId) !== key) return;
    const bucket = queues.get(key);
    if (!bucket) {
      userToQueueKey.delete(userId);
      return;
    }
    const existing = bucket.find((e) => e.userId === userId);
    if (!existing || existing.queuedAt !== queuedAt) return;

    const next = bucket.filter((e) => e.userId !== userId);
    if (next.length) queues.set(key, next);
    else queues.delete(key);
    userToQueueKey.delete(userId);

    const message = "Search timed out. Please try again.";
    if (existing.socket.connected) {
      existing.socket.emit("queueExpired", {
        gameId,
        currency: existing.currency,
        stake: existing.stake,
        message,
      });
      existing.socket.emit("queueError", { message });
    }
    notifyQueueChange();
  }, effectiveMs);
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as { unref: () => void }).unref();
  }
  seekTimers.set(userId, timer);
}

export function isValidGameId(gameId: string): boolean {
  return VALID_GAME_IDS.has(gameId);
}

export function generateSeed(): number {
  return randomInt(0x7fffffff);
}

export function makeQueueKey(gameId: string, currency: "COINS" = "COINS", stake: number = 0): string {
  return `${gameId}:${currency}:${stake}`;
}

export function getPublicQueueState(): QueueStateEntry[] {
  const publicEntries: QueueStateEntry[] = [];
  for (const [key, entries] of queues) {
    const gameId = key.split(":")[0];
    for (const e of entries) {
      publicEntries.push({
        socketId: e.socket.id,
        userId: e.userId,
        username: e.username,
        avatarUrl: e.avatarUrl ?? null,
        gameId,
        currency: e.currency,
        stake: e.stake,
        queuedAt: e.queuedAt ?? Date.now(),
        ...(e.rating !== undefined
          ? {
              rating: e.rating,
              ratingTier: e.ratingTier,
              ratingProvisional: e.ratingProvisional,
            }
          : {}),
      });
    }
  }
  return publicEntries;
}

// Pure in-memory per-game waiting count snapshot (zero DB queries).
export function getLobbyCountsSnapshot(nowMs: number = Date.now()): LobbyCountsPayload {
  const counts: Record<string, number> = {};
  for (const manifest of GAME_MANIFESTS) {
    counts[manifest.id] = 0;
  }
  let totalWaiting = 0;
  for (const [key, entries] of queues) {
    const gameId = key.split(":")[0];
    if (!VALID_GAME_IDS.has(gameId)) continue;
    const activeCount = entries.length;
    counts[gameId] = (counts[gameId] ?? 0) + activeCount;
    totalWaiting += activeCount;
  }
  return { counts, totalWaiting, updatedAt: nowMs };
}

// Extends the caller's active seek TTL without altering FIFO order or original queuedAt.
export function handleExtendQueue(socket: MatchmakingSocket): boolean {
  if (!socket.connected) return false;
  const userId = socket.data.userId;
  const key = userToQueueKey.get(userId);
  if (!key) return false;
  const bucket = queues.get(key);
  if (!bucket) return false;
  const entry = bucket.find((e) => e.userId === userId);
  if (!entry || entry.socket !== socket) return false;

  const gameId = key.split(":")[0];
  armSeekTimer(userId, key, gameId, entry, getEffectiveSeekTtlMs());
  return true;
}

export function getUserSeekKey(userId: string): string | undefined {
  return userToQueueKey.get(userId);
}

export function enqueue(
  gameId: string,
  socket: MatchmakingSocket,
  currency: "COINS" = "COINS",
  stake: number = 0,
  ratingMeta?: QueueRatingMeta | null,
): void {
  if (currency !== "COINS") throw new Error("UNSUPPORTED_CURRENCY");
  const key = makeQueueKey(gameId, currency, stake);
  const userId = socket.data.userId;
  const existingKey = userToQueueKey.get(userId);
  if (existingKey && existingKey !== key) {
    throw new QueueSeekConflictError();
  }

  const entries = queues.get(key) ?? [];
  // Two tabs can act on the same empty snapshot. Keep the first live owner
  // and its FIFO position. A retry from that same socket is idempotent.
  const owner = entries.find((entry) => entry.userId === userId);
  if (owner?.socket.connected) {
    if (owner.socket !== socket) throw new QueueSeekConflictError();
    return;
  }
  const withoutStale = entries.filter((e) => e.userId !== userId);
  const entry: QueueEntry = {
    socket,
    userId,
    username: socket.data.username,
    currency,
    stake,
    queuedAt: Date.now(),
    ...(ratingMeta
      ? {
          rating: ratingMeta.rating,
          ratingTier: ratingMeta.ratingTier,
          ratingProvisional: ratingMeta.ratingProvisional,
        }
      : {}),
  };
  withoutStale.push(entry);
  queues.set(key, withoutStale);
  userToQueueKey.set(userId, key);
  armSeekTimer(userId, key, gameId, entry, getEffectiveSeekTtlMs());
  notifyQueueChange();
}

export function tryPair(
  gameId: string,
  currency: "COINS" = "COINS",
  stake: number = 0,
): [QueueEntry, QueueEntry] | null {
  if (currency !== "COINS") return null;
  const key = makeQueueKey(gameId, currency, stake);
  const entries = queues.get(key);
  if (!entries || entries.length < 2) return null;
  const [a, b, ...rest] = entries;
  if (rest.length) queues.set(key, rest);
  else queues.delete(key);
  clearSeekTimer(a.userId);
  clearSeekTimer(b.userId);
  if (userToQueueKey.get(a.userId) === key) userToQueueKey.delete(a.userId);
  if (userToQueueKey.get(b.userId) === key) userToQueueKey.delete(b.userId);
  notifyQueueChange();
  return [a, b];
}

export function requeueEntryAtFront(gameId: string, entry: QueueEntry): boolean {
  if (!entry.socket.connected) return false;
  if (userToQueueKey.has(entry.userId)) return false;

  const ttlMs = getEffectiveSeekTtlMs();
  const elapsedMs = entry.queuedAt ? Date.now() - entry.queuedAt : 0;
  const remainingMs = ttlMs - elapsedMs;
  if (remainingMs <= 0) {
    const message = "Search timed out. Please try again.";
    entry.socket.emit("queueExpired", {
      gameId,
      currency: entry.currency,
      stake: entry.stake,
      message,
    });
    entry.socket.emit("queueError", { message });
    return false;
  }

  const key = makeQueueKey(gameId, entry.currency, entry.stake);
  const entries = queues.get(key) ?? [];
  const withoutDup = entries.filter((e) => e.userId !== entry.userId);
  withoutDup.unshift(entry);
  queues.set(key, withoutDup);
  userToQueueKey.set(entry.userId, key);
  armSeekTimer(entry.userId, key, gameId, entry, remainingMs);
  notifyQueueChange();
  return true;
}

export function removeFromQueue(socket: MatchmakingSocket): boolean {
  let changed = false;
  for (const [key, entries] of queues) {
    const removed = entries.filter((e) => e.socket === socket);
    if (removed.length > 0) {
      const next = entries.filter((e) => e.socket !== socket);
      if (next.length) queues.set(key, next);
      else queues.delete(key);
      for (const r of removed) {
        clearSeekTimer(r.userId);
        if (userToQueueKey.get(r.userId) === key) userToQueueKey.delete(r.userId);
      }
      changed = true;
    }
  }
  if (changed) notifyQueueChange();
  return changed;
}

export function handleCancelQueue(socket: MatchmakingSocket): boolean {
  // A delayed cancel must never clear a newer search belonging to another tab.
  const removed = removeFromQueue(socket);
  if (removed && socket.connected) {
    socket.emit("queueCancelled");
  }
  return removed;
}

export function clearAllSeeks(): void {
  for (const timer of seekTimers.values()) {
    clearTimeout(timer);
  }
  seekTimers.clear();
  const hadEntries = queues.size > 0 || userToQueueKey.size > 0;
  queues.clear();
  userToQueueKey.clear();
  if (hadEntries) {
    notifyQueueChange();
  }
}

function pruneUnavailableInBucket(key: string, isUserBusy?: (userId: string) => boolean): void {
  const entries = queues.get(key);
  if (!entries || entries.length === 0) return;
  const kept: QueueEntry[] = [];
  let changed = false;
  for (const e of entries) {
    if (!e.socket.connected || isUserBusy?.(e.userId)) {
      clearSeekTimer(e.userId);
      if (userToQueueKey.get(e.userId) === key) userToQueueKey.delete(e.userId);
      changed = true;
    } else {
      kept.push(e);
    }
  }
  if (changed) {
    if (kept.length) queues.set(key, kept);
    else queues.delete(key);
    notifyQueueChange();
  }
}

export async function handleJoinQueue(
  socket: MatchmakingSocket,
  payload: JoinQueuePayload | null | undefined,
  deps: JoinQueueDeps = {},
): Promise<void> {
  if (!payload || typeof payload.gameId !== "string" || !isValidGameId(payload.gameId)) {
    socket.emit("queueError", { message: "Unknown game." });
    return;
  }

  if (payload.currency !== undefined && payload.currency !== "COINS") {
    socket.emit("queueError", { message: "Only COINS are supported for casual matchmaking." });
    return;
  }

  const currency = "COINS" as const;
  let stake =
    typeof payload.stake === "number" && Number.isFinite(payload.stake) && payload.stake > 0
      ? Math.floor(payload.stake)
      : 0;
  if (stake > 100_000) stake = 100_000;

  if (stake > 0 && socket.data.isGuest) {
    socket.emit("queueError", { message: "guests_cannot_wager" });
    return;
  }

  const userId = socket.data.userId;

  // Fast-path rejection before waiting on the pairing lock if user is already busy.
  if (deps.isUserBusy?.(userId)) {
    socket.emit("queueError", { message: "You are already in an active match." });
    return;
  }

  // Look up registered player's rating before taking the in-memory pairing lock.
  let ratingMeta: QueueRatingMeta | null = null;
  if (!socket.data.isGuest && deps.getPlayerQueueRating) {
    try {
      ratingMeta = await deps.getPlayerQueueRating(userId, payload.gameId);
    } catch {
      ratingMeta = null;
    }
  }

  await withPairingLock(async () => {
    if (!socket.connected) return;

    // Re-check inside the lock to close the race between concurrent pairing runs.
    if (deps.isUserBusy?.(userId)) {
      socket.emit("queueError", { message: "You are already in an active match." });
      return;
    }

    const key = makeQueueKey(payload.gameId, currency, stake);
    pruneUnavailableInBucket(key, deps.isUserBusy);

    try {
      enqueue(payload.gameId, socket, currency, stake, ratingMeta);
    } catch (err) {
      if (err instanceof QueueSeekConflictError) {
        socket.emit("queueError", { message: err.message });
        return;
      }
      throw err;
    }

    const pair = tryPair(payload.gameId, currency, stake);
    if (!pair || !deps.launchMatch) return;

    const [a, b] = pair;
    deps.clearPendingInvites?.(a.socket, b.socket);
    const pairedAt = Date.now();
    const result = await deps.launchMatch(payload.gameId, a, b);
    if (result.matchId) recordPairWait(payload.gameId, pairedAt, a.queuedAt, b.queuedAt);

    if (!result.matchId && result.insufficientUserIds && result.insufficientUserIds.length > 0) {
      const underfunded = new Set(result.insufficientUserIds);
      for (const candidate of [a, b]) {
        if (!underfunded.has(candidate.userId) && !deps.isUserBusy?.(candidate.userId)) {
          requeueEntryAtFront(payload.gameId, candidate);
        }
      }
    }
  });
}

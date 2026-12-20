import { randomUUID } from "node:crypto";
import { GAME_MANIFEST_MAP, type ProductEventName } from "@derasarium/shared";
import { db } from "../db/client";
import { productEvents } from "../db/schema";
import { logger } from "../utils/safeLogger";

const MAX_METADATA_BYTES = 2048;
const MAX_RETURN_CACHE_ENTRIES = 10_000;
const PII_KEY_PATTERN =
  /email|password|token|secret|ipaddress|clientip|cookie|authorization|useragent|phone/i;

// Bounded per-process cache mapping userId -> YYYY-MM-DD (UTC) so repeated
// /api/auth/me calls within the same UTC day incur zero DB writes.
const returnActivityDayCache = new Map<string, string>();

export function isRegisteredAnalyticsUserId(userId: unknown): userId is string {
  return (
    typeof userId === "string" &&
    userId.trim().length > 0 &&
    !userId.startsWith("guest_")
  );
}

export function sanitizeAnalyticsGameId(gameId: unknown): string | null {
  if (typeof gameId !== "string") return null;
  const trimmed = gameId.trim();
  if (!trimmed) return null;
  return Object.prototype.hasOwnProperty.call(GAME_MANIFEST_MAP, trimmed) ? trimmed : null;
}

export function sanitizeAnalyticsMetadata(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata as Record<string, unknown>)) {
    if (!key || key.length > 64 || PII_KEY_PATTERN.test(key)) continue;
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      clean[key] = typeof value === "string" ? value.slice(0, 200) : value;
    }
  }
  try {
    const serialized = JSON.stringify(clean);
    if (Buffer.byteLength(serialized, "utf8") <= MAX_METADATA_BYTES) {
      return clean;
    }
  } catch {
    // Fallback to empty object if non-serializable
  }
  return {};
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function setBoundedReturnCache(userId: string, dayKey: string): void {
  if (returnActivityDayCache.size >= MAX_RETURN_CACHE_ENTRIES && !returnActivityDayCache.has(userId)) {
    const oldestKey = returnActivityDayCache.keys().next().value;
    if (oldestKey !== undefined) {
      returnActivityDayCache.delete(oldestKey);
    }
  }
  returnActivityDayCache.set(userId, dayKey);
}

export function clearReturnActivityCacheForTests(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("clearReturnActivityCacheForTests requires NODE_ENV=test.");
  }
  returnActivityDayCache.clear();
}

export type RecordProductEventInput = {
  userId: string;
  eventName: ProductEventName;
  gameId?: string | null;
  matchId?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: Date;
};

export async function recordProductEvent(input: RecordProductEventInput): Promise<void> {
  if (!isRegisteredAnalyticsUserId(input.userId)) return;
  try {
    const gameId = sanitizeAnalyticsGameId(input.gameId);
    const matchId =
      typeof input.matchId === "string" && input.matchId.trim().length > 0
        ? input.matchId.trim().slice(0, 128)
        : null;
    const dedupeKey =
      typeof input.dedupeKey === "string" && input.dedupeKey.trim().length > 0
        ? input.dedupeKey.trim().slice(0, 160)
        : null;
    const metadata = sanitizeAnalyticsMetadata(input.metadata);

    await db
      .insert(productEvents)
      .values({
        id: `pe_${randomUUID()}`,
        userId: input.userId,
        eventName: input.eventName,
        gameId,
        matchId,
        dedupeKey,
        metadata,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .onConflictDoNothing();
  } catch (err) {
    logger.warn("[analytics] Failed to record product event:", {
      eventName: input.eventName,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function recordSignupAnalytics(
  userId: string,
  attributedGameId?: unknown,
): Promise<void> {
  if (!isRegisteredAnalyticsUserId(userId)) return;
  const gameId = sanitizeAnalyticsGameId(attributedGameId);
  await recordProductEvent({
    userId,
    eventName: "signup",
    gameId,
    dedupeKey: `signup:${userId}`,
    metadata: { hasAttributedGame: Boolean(gameId) },
  });
  await recordProductEvent({
    userId,
    eventName: "otp_verified",
    gameId,
    dedupeKey: `otp_verified:${userId}`,
    metadata: { source: "signup_otp" },
  });
}

export async function recordOtpVerifiedAnalytics(
  userId: string,
  attributedGameId?: unknown,
): Promise<void> {
  if (!isRegisteredAnalyticsUserId(userId)) return;
  const gameId = sanitizeAnalyticsGameId(attributedGameId);
  await recordProductEvent({
    userId,
    eventName: "otp_verified",
    gameId,
    dedupeKey: `otp_verified:${userId}`,
    metadata: { source: "verify_email" },
  });
}

export async function recordReturnActivity(
  userId: string,
  source: "login" | "me",
  now: Date = new Date(),
): Promise<void> {
  if (!isRegisteredAnalyticsUserId(userId)) return;
  const day = utcDayKey(now);
  if (returnActivityDayCache.get(userId) === day) {
    return;
  }
  setBoundedReturnCache(userId, day);
  await recordProductEvent({
    userId,
    eventName: "return_activity",
    gameId: null,
    dedupeKey: `return:${userId}:${day}`,
    metadata: { source },
    createdAt: now,
  });
}

export async function recordCompletedMatchAnalytics(params: {
  matchId: string;
  gameId: string;
  mode: string;
  participants: Array<{ userId: string; isGuest?: boolean }>;
  isRematch?: boolean;
  previousMatchId?: string | null;
}): Promise<void> {
  const validGameId = sanitizeAnalyticsGameId(params.gameId);
  if (!validGameId) return;

  const isRematch = Boolean(params.isRematch);
  const previousMatchId =
    typeof params.previousMatchId === "string" && params.previousMatchId.trim().length > 0
      ? params.previousMatchId.trim()
      : null;

  for (const participant of params.participants) {
    if (participant.isGuest || !isRegisteredAnalyticsUserId(participant.userId)) {
      continue;
    }

    await recordProductEvent({
      userId: participant.userId,
      eventName: "first_match_completed",
      gameId: validGameId,
      matchId: params.matchId,
      dedupeKey: `first_match:${participant.userId}`,
      metadata: { mode: params.mode },
    });

    await recordProductEvent({
      userId: participant.userId,
      eventName: "match_completed",
      gameId: validGameId,
      matchId: params.matchId,
      dedupeKey: `match:${params.matchId}:${participant.userId}`,
      metadata: {
        mode: params.mode,
        isRematch,
        previousMatchId,
      },
    });

    if (isRematch) {
      await recordProductEvent({
        userId: participant.userId,
        eventName: "rematch_completed",
        gameId: validGameId,
        matchId: params.matchId,
        dedupeKey: `rematch:${params.matchId}:${participant.userId}`,
        metadata: {
          mode: params.mode,
          previousMatchId,
        },
      });
    }
  }
}

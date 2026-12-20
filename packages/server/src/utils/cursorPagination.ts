import { HISTORY_DEFAULT_PAGE_SIZE, HISTORY_MAX_PAGE_SIZE } from "@derasarium/shared";

const MAX_CURSOR_LENGTH = 256;
const MAX_CURSOR_ID_LENGTH = 128;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface DecodedHistoryCursor {
  ts: Date;
  id: string;
}

/**
 * Encodes a deterministic keyset cursor from a timestamp and tie-breaking row ID.
 */
export function encodeHistoryCursor(ts: Date | string, id: string): string {
  const iso = ts instanceof Date ? ts.toISOString() : new Date(ts).toISOString();
  return Buffer.from(JSON.stringify({ ts: iso, id }), "utf8").toString("base64url");
}

/**
 * Decodes and strictly validates an opaque base64url keyset cursor.
 * Returns null when absent/empty, "INVALID" when malformed, or { ts, id } when valid.
 */
export function decodeHistoryCursor(raw: unknown): DecodedHistoryCursor | null | "INVALID" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "INVALID";
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_CURSOR_LENGTH || !BASE64URL_PATTERN.test(trimmed)) return "INVALID";

  let parsed: unknown;
  try {
    const json = Buffer.from(trimmed, "base64url").toString("utf8");
    parsed = JSON.parse(json);
  } catch {
    return "INVALID";
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "INVALID";
  const record = parsed as Record<string, unknown>;
  if (typeof record.ts !== "string" || typeof record.id !== "string") return "INVALID";
  const id = record.id.trim();
  if (!id || id.length > MAX_CURSOR_ID_LENGTH) return "INVALID";

  const parsedMs = Date.parse(record.ts);
  if (!Number.isFinite(parsedMs)) return "INVALID";
  const ts = new Date(parsedMs);
  if (Number.isNaN(ts.getTime())) return "INVALID";

  return { ts, id };
}

/**
 * Parses and clamps a page size query parameter to [1, maxLimit], defaulting on invalid input.
 */
export function parseHistoryLimit(
  raw: unknown,
  defaultLimit = HISTORY_DEFAULT_PAGE_SIZE,
  maxLimit = HISTORY_MAX_PAGE_SIZE,
): number {
  if (raw === undefined || raw === null || raw === "") return defaultLimit;
  if (typeof raw !== "string" && typeof raw !== "number") return defaultLimit;
  const num = typeof raw === "number" ? raw : Number(raw.trim());
  if (!Number.isFinite(num)) return defaultLimit;
  const floored = Math.floor(num);
  if (floored < 1) return defaultLimit;
  return Math.min(maxLimit, floored);
}

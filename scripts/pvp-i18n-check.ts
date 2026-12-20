// DB-free verification for Stage 4c English cancelled/refunded messaging:
// T32a (selectResolvedBanner with en t() returns cancelled & abortCode text even when you.status === 'forfeited'),
// T32c (missing or unknown abortCode returns generic cancelled/refunded text, never raw server reason),
// T32d (selectFinishedMatchCopy for ABORTED, VOIDED, INTERRUPTED returns en headline + refunded note),
// T32e (all 8 game.* keys exist in en.json and none is empty).
import type { MatchLookupResponse } from "@derasarium/shared";
import en from "../packages/client/src/locales/en.json";
import { selectFinishedMatchCopy, selectResolvedBanner } from "../packages/client/src/matchmaking/matchRouteState.ts";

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

function getNested(obj: Record<string, unknown>, key: string): string | undefined {
  const parts = key.split(".");
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof cur === "string" ? cur : undefined;
}

function makeTranslator(dict: Record<string, unknown>): (key: string, opts?: { defaultValue?: string }) => string {
  return (key: string, opts?: { defaultValue?: string }) => {
    const found = getNested(dict, key);
    if (found !== undefined) return found;
    return opts?.defaultValue ?? key;
  };
}

const REQUIRED_KEYS = [
  "game.cancelledBadge",
  "game.matchCancelledTitle",
  "game.matchCancelledRefunded",
  "game.matchEndedEarlyRefunded",
  "game.void",
  "game.abortReason.noShow",
  "game.abortReason.unreadyDisconnect",
  "game.abortReason.watchdog",
] as const;

const enT = makeTranslator(en as Record<string, unknown>);
const RAW_SERVER_REASON = "RAW_SERVER_ABORT_STRING_SHOULD_NOT_DISPLAY";

const selectBannerAny = selectResolvedBanner as (r: any, t?: any) => any;
const selectFinishedAny = selectFinishedMatchCopy as (m: any, t?: any) => any;

console.log("\nT32e: All 8 game.* cancelled/void/abortReason keys exist in en.json and are non-empty");
{
  const missing: string[] = [];
  for (const key of REQUIRED_KEYS) {
    const val = getNested(en as Record<string, unknown>, key);
    if (typeof val !== "string" || val.trim().length === 0) {
      missing.push(`en:${key}`);
    }
  }
  check(
    "T32e: all 8 keys exist and are non-empty in en.json",
    missing.length === 0,
    missing.length > 0 ? `missing=${missing.join(", ")}` : undefined,
  );
}

console.log("\nT32a: selectResolvedBanner with English (en) translator");
{
  const noShowExpected = getNested(en as Record<string, unknown>, "game.abortReason.noShow");
  const unreadyExpected = getNested(en as Record<string, unknown>, "game.abortReason.unreadyDisconnect");
  const watchdogExpected = getNested(en as Record<string, unknown>, "game.abortReason.watchdog");
  const badgeExpected = getNested(en as Record<string, unknown>, "game.cancelledBadge");
  const genericExpected = getNested(en as Record<string, unknown>, "game.matchCancelledRefunded");

  const resNoShow = selectBannerAny(
    {
      matchId: "t32a-1",
      outcome: "void",
      you: { username: "Alice", score: null, reason: null, status: "forfeited" },
      opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
      canRematch: false,
      abortCode: "no_show",
      reason: RAW_SERVER_REASON,
    },
    enT,
  );
  const resUnready = selectBannerAny(
    {
      matchId: "t32a-2",
      outcome: "void",
      you: { username: "Alice", score: null, reason: null, status: "forfeited" },
      opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
      canRematch: false,
      abortCode: "unready_disconnect",
      reason: RAW_SERVER_REASON,
    },
    enT,
  );
  const resWatchdog = selectBannerAny(
    {
      matchId: "t32a-3",
      outcome: "void",
      you: { username: "Alice", score: null, reason: null, status: "forfeited" },
      opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
      canRematch: false,
      abortCode: "watchdog",
      reason: RAW_SERVER_REASON,
    },
    enT,
  );

  check(
    "T32a: en selectResolvedBanner maps no_show/unready_disconnect/watchdog to en.json strings (not raw server reason)",
    Boolean(
      badgeExpected &&
        noShowExpected &&
        unreadyExpected &&
        watchdogExpected &&
        noShowExpected !== genericExpected &&
        resNoShow.badge?.label === badgeExpected &&
        resNoShow.message === noShowExpected &&
        resNoShow.message !== RAW_SERVER_REASON &&
        resUnready.message === unreadyExpected &&
        resWatchdog.message === watchdogExpected,
    ),
    `noShow=${JSON.stringify(resNoShow)} unready=${JSON.stringify(resUnready?.message)} watchdog=${JSON.stringify(resWatchdog?.message)}`,
  );
}

console.log("\nT32c: Missing or unknown abortCode falls back to generic cancelled/refunded text");
{
  const genericExpected = getNested(en as Record<string, unknown>, "game.matchCancelledRefunded");

  const missingCode = selectBannerAny(
    {
      matchId: "t32c-1",
      outcome: "void",
      you: { username: "Alice", score: null, reason: null, status: "forfeited" },
      opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
      canRematch: false,
      reason: RAW_SERVER_REASON,
    },
    enT,
  );
  const unknownCode = selectBannerAny(
    {
      matchId: "t32c-2",
      outcome: "void",
      you: { username: "Alice", score: null, reason: null, status: "forfeited" },
      opponent: { username: "Bob", score: null, reason: null, status: "forfeited" },
      canRematch: false,
      abortCode: "some_future_reason",
      reason: RAW_SERVER_REASON,
    },
    enT,
  );

  check(
    "T32c: missing/unknown abortCode uses generic cancelled/refunded copy (never raw server reason)",
    Boolean(
      genericExpected &&
        missingCode.message === genericExpected &&
        missingCode.message !== RAW_SERVER_REASON &&
        unknownCode.message === genericExpected &&
        unknownCode.message !== RAW_SERVER_REASON,
    ),
    `missing=${JSON.stringify(missingCode?.message)} unknown=${JSON.stringify(unknownCode?.message)}`,
  );
}

console.log("\nT32d: selectFinishedMatchCopy for ABORTED, VOIDED, INTERRUPTED in en");
{
  const makeLookup = (status: string): MatchLookupResponse => ({
    matchId: `t32d-${status}`,
    gameId: "space-blaster",
    seed: 42,
    currency: "COINS",
    stake: 25,
    status,
    yourUsername: "Alice",
    opponentUsername: "Bob",
    startedAt: "2026-11-29T00:00:00.000Z",
    endedAt: "2026-11-29T00:00:20.000Z",
    result: {
      outcome: "void",
      yourScore: 0,
      opponentScore: 0,
      winnerId: null,
      statusReason: "Aborted",
    },
    turnMatchState: null,
  });

  let allOk = true;
  const failures: string[] = [];
  const dict = en as Record<string, unknown>;
  const titleExpected = getNested(dict, "game.matchCancelledTitle");
  const abortedNoteExpected = getNested(dict, "game.matchCancelledRefunded");
  const earlyNoteExpected = getNested(dict, "game.matchEndedEarlyRefunded");
  for (const status of ["ABORTED", "VOIDED", "INTERRUPTED"] as const) {
    const copy = selectFinishedAny(makeLookup(status), enT);
    const expectedNote = status === "ABORTED" ? abortedNoteExpected : earlyNoteExpected;
    if (!titleExpected || !expectedNote || copy?.headline !== titleExpected || copy?.note !== expectedNote) {
      allOk = false;
      failures.push(`en/${status}: got=${JSON.stringify(copy)} expectedTitle=${String(titleExpected)} expectedNote=${String(expectedNote)}`);
    }
  }
  check(
    "T32d: ABORTED, VOIDED, INTERRUPTED return English headline and refunded note",
    allOk,
    failures.join(" | "),
  );
}

console.log(`\nStage 4c PvP i18n Check: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

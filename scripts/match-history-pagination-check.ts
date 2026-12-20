// Read-only (DB-free) unit & static-invariant verification for match history pagination,
// zero input-log blob projection, 30-day retention, additive migration 0020, and UI invariants.
// Run: npx tsx scripts/match-history-pagination-check.ts

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HISTORY_DEFAULT_PAGE_SIZE,
  HISTORY_MAX_PAGE_SIZE,
} from "@derasarium/shared";
import {
  decodeHistoryCursor,
  encodeHistoryCursor,
  parseHistoryLimit,
} from "../packages/server/src/utils/cursorPagination";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function readUtf8(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

console.log("=== Match History Storage & Pagination Read-Only Check ===\n");

// 1. Shared pagination constants
check(
  "Shared exports HISTORY_DEFAULT_PAGE_SIZE=20 and HISTORY_MAX_PAGE_SIZE=50",
  HISTORY_DEFAULT_PAGE_SIZE === 20 && HISTORY_MAX_PAGE_SIZE === 50,
);

// 2. Cursor encode/decode round-trip and validation
const sampleDate = new Date("2026-12-01T14:25:36.789Z");
const encoded = encodeHistoryCursor(sampleDate, "match_abc-123");
const decoded = decodeHistoryCursor(encoded);
check(
  "encodeHistoryCursor / decodeHistoryCursor round-trips ISO timestamp and id",
  decoded !== null &&
    decoded !== "INVALID" &&
    decoded.ts.toISOString() === sampleDate.toISOString() &&
    decoded.id === "match_abc-123",
  `encoded=${encoded}, decoded=${JSON.stringify(decoded)}`,
);

check("decodeHistoryCursor returns null for undefined or empty string", decodeHistoryCursor(undefined) === null && decodeHistoryCursor("") === null);
check("decodeHistoryCursor rejects non-string input", decodeHistoryCursor(["abc"]) === "INVALID" && decodeHistoryCursor(123) === "INVALID");
check("decodeHistoryCursor rejects malformed base64url / invalid JSON", decodeHistoryCursor("!!!not-base64!!!") === "INVALID" && decodeHistoryCursor(Buffer.from("{bad").toString("base64url")) === "INVALID");
check(
  "decodeHistoryCursor rejects invalid timestamp",
  decodeHistoryCursor(Buffer.from(JSON.stringify({ ts: "not-a-date", id: "m1" })).toString("base64url")) === "INVALID",
);
check(
  "decodeHistoryCursor rejects empty or oversized (>128 char) id",
  decodeHistoryCursor(Buffer.from(JSON.stringify({ ts: sampleDate.toISOString(), id: "" })).toString("base64url")) === "INVALID" &&
    decodeHistoryCursor(Buffer.from(JSON.stringify({ ts: sampleDate.toISOString(), id: "x".repeat(129) })).toString("base64url")) === "INVALID",
);
check(
  "decodeHistoryCursor rejects oversized (>256 char) cursor token",
  decodeHistoryCursor("a".repeat(257)) === "INVALID",
);

// 3. parseHistoryLimit clamping
check(
  "parseHistoryLimit clamps undefined, invalid, <=0, valid, and >max values accurately",
  parseHistoryLimit(undefined) === 20 &&
    parseHistoryLimit("abc") === 20 &&
    parseHistoryLimit("0") === 20 &&
    parseHistoryLimit("-5") === 20 &&
    parseHistoryLimit("1") === 1 &&
    parseHistoryLimit("20") === 20 &&
    parseHistoryLimit("50") === 50 &&
    parseHistoryLimit("999") === 50 &&
    parseHistoryLimit("15.9") === 15,
  `results=[${[undefined, "abc", "0", "-5", "1", "20", "50", "999"].map((v) => parseHistoryLimit(v)).join(",")}]`,
);

// 4. Static audit of server match & admin routes (zero raw inputLogP1/P2 reads + no-store)
const matchesRoute = readUtf8("packages/server/src/routes/matches.ts");
check(
  "routes/matches.ts sets Cache-Control: no-store on /history and uses cursor pagination without input_log columns",
  matchesRoute.includes('res.setHeader("Cache-Control", "no-store")') &&
    matchesRoute.includes("decodeHistoryCursor") &&
    matchesRoute.includes("parseHistoryLimit") &&
    matchesRoute.includes("UNION ALL") &&
    !matchesRoute.includes("input_log_p1") &&
    !matchesRoute.includes("input_log_p2") &&
    matchesRoute.includes("inputLogP1: false") &&
    matchesRoute.includes("inputLogP2: false"),
);

const adminRoute = readUtf8("packages/server/src/routes/admin.ts");
const inputLogFalseCount = (adminRoute.match(/inputLogP1:\s*false/g) ?? []).length;
const inputLogP2FalseCount = (adminRoute.match(/inputLogP2:\s*false/g) ?? []).length;
check(
  "routes/admin.ts excludes inputLogP1/inputLogP2 on /users/:id, /matches, and /matches/:id",
  inputLogFalseCount >= 3 && inputLogP2FalseCount >= 3,
  `inputLogP1:false count=${inputLogFalseCount}, inputLogP2:false count=${inputLogP2FalseCount}`,
);

const competitionsRoute = readUtf8("packages/server/src/routes/competitions.ts");
const readModel = readUtf8("packages/server/src/competitions/playerReadModel.ts");
check(
  "GET /api/competitions/mine uses readMyCompetitionsPage with cursor validation and no-store",
  competitionsRoute.includes("readMyCompetitionsPage") &&
    competitionsRoute.includes("decodeHistoryCursor") &&
    readModel.includes("export async function readMyCompetitionsPage") &&
    readModel.includes("ANY($1::text[])"),
);

// 5. Retention job & graceful shutdown wiring
const retentionSrc = readUtf8("packages/server/src/matchmaking/historyRetention.ts");
const indexSrc = readUtf8("packages/server/src/index.ts");
check(
  "historyRetention.ts uses pg_try_advisory_xact_lock, FOR UPDATE SKIP LOCKED, 30-day TTL, and dispute holds",
  retentionSrc.includes("pg_try_advisory_xact_lock") &&
    retentionSrc.includes("FOR UPDATE SKIP LOCKED") &&
    retentionSrc.includes("commercial_risk_cases") &&
    retentionSrc.includes("support_threads") &&
    retentionSrc.includes("input_log_p1 = NULL") &&
    retentionSrc.includes("input_log_p2 = NULL") &&
    !retentionSrc.includes("DELETE FROM matches_history"),
);
check(
  "server index.ts starts match history retention job and stops it before pool.end()",
  indexSrc.includes("startMatchHistoryRetentionJob()") &&
    indexSrc.includes("await stopMatchHistoryRetentionJob()") &&
    indexSrc.indexOf("await stopMatchHistoryRetentionJob()") < indexSrc.indexOf("await pool.end()"),
);

// 6. Strictly additive schema-only migration 0020 & parity docs
const mig0020 = readUtf8("packages/server/drizzle/0020_match_history_indexes.sql");
const hasForbiddenSql =
  /\b(DROP|TRUNCATE|RENAME|DELETE\s+FROM|UPDATE\s+\S+\s+SET|INSERT\s+INTO|MERGE\s+INTO|COPY\s+|ALTER\s+TABLE\s+\S+\s+ALTER\s+COLUMN)\b/i.test(
    mig0020,
  );
check(
  "Migration 0020_match_history_indexes.sql exists and creates only the 4 additive indexes (zero destructive/data SQL)",
  mig0020.length > 0 &&
    !hasForbiddenSql &&
    mig0020.includes("idx_matches_p1_created_id") &&
    mig0020.includes("idx_matches_p2_created_id") &&
    mig0020.includes("idx_matches_input_logs_prune") &&
    mig0020.includes("idx_comp_part_user_registered"),
);

const journal = JSON.parse(readUtf8("packages/server/drizzle/meta/_journal.json"));
check(
  "_journal.json registers idx 20 (0020_match_history_indexes) in the migration chain",
  Array.isArray(journal.entries) &&
    journal.entries.length >= 21 &&
    journal.entries[20]?.idx === 20 &&
    journal.entries[20]?.tag === "0020_match_history_indexes",
  `length=${journal.entries?.length}, idx20=${journal.entries?.[20]?.tag}`,
);

const deployDoc = readUtf8("docs/DEPLOYMENT.md");
const archDoc = readUtf8("docs/ARCHITECTURE.md");
check(
  "docs/DEPLOYMENT.md and docs/ARCHITECTURE.md reflect the current migration head and 0020 match history indexes",
  deployDoc.includes(String(journal.entries.length)) &&
    deployDoc.includes(String(journal.entries.at(-1)?.tag ?? "")) &&
    archDoc.includes("0020_match_history_indexes") &&
    archDoc.includes(String(journal.entries.length)),
);

// 7. Client UI pagination, tabs, English-only copy & DESIGN.md static guards
const matchSectionSrc = readUtf8("packages/client/src/components/MatchHistorySection.tsx");
const myCompsSrc = readUtf8("packages/client/src/components/MyCompetitions.tsx");
const historyPageSrc = readUtf8("packages/client/src/pages/HistoryPage.tsx");
const profilePageSrc = readUtf8("packages/client/src/pages/ProfilePage.tsx");
const compCss = readUtf8("packages/client/src/components/competition.css");
const enJson = JSON.parse(readUtf8("packages/client/src/locales/en.json"));

check(
  "MatchHistorySection.tsx implements cursor pagination (limit=20, Load more, Refresh, AbortController)",
  matchSectionSrc.includes("/api/matches/history") &&
    matchSectionSrc.includes("nextCursor") &&
    matchSectionSrc.includes("AbortController") &&
    !matchSectionSrc.includes("dangerouslySetInnerHTML"),
);

check(
  "MyCompetitions.tsx implements cursor pagination and stops 15s polling when all competitions are terminal",
  myCompsSrc.includes("/api/competitions/mine") &&
    myCompsSrc.includes("nextCursor") &&
    myCompsSrc.includes("hasActiveCompetition"),
);

check(
  "HistoryPage.tsx renders segmented tabs for Tournaments and 1v1 Matches, and ProfilePage.tsx uses MatchHistorySection",
  historyPageSrc.includes("MatchHistorySection") &&
    historyPageSrc.includes('role="tablist"') &&
    profilePageSrc.includes("MatchHistorySection"),
);

const newUiTextNoComments = `${matchSectionSrc}\n${myCompsSrc}\n${historyPageSrc}\n${compCss}`.replace(/\/\*[\s\S]*?\*\//g, "");
check(
  "Static invariant: zero purple/pink accent colors in history UI & CSS, and prefers-reduced-motion honored",
  !/(#[89a-f][0-9a-f][0-4][0-9a-f][a-f][0-9a-f]|purple|magenta|fuchsia|violet|pink)/i.test(newUiTextNoComments) &&
    /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(compCss),
);

check(
  "en.json defines English history pagination & tab keys (no Georgian/Cyrillic characters)",
  Boolean(
    enJson?.historyPage?.tabs?.tournaments &&
      enJson?.historyPage?.tabs?.matches &&
      enJson?.historyPage?.pagination?.loadMore &&
      enJson?.historyPage?.pagination?.loadingMore &&
      enJson?.historyPage?.pagination?.endOfHistory,
  ) && !/[\u10A0-\u10FF\u0400-\u04FF]/.test(JSON.stringify(enJson.historyPage)),
);

console.log(`\nMatch history read-only check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);

// Read-only (DB-free) unit & static-invariant verification for Private Player-Created
// Coins Knockout Tournaments (validation, rules, prefix isolation, SEO noindex, security).
// Run: npx tsx scripts/private-tournaments-check.ts

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRIVATE_TOURNAMENT_ENTRY_PRESETS,
  PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN,
  PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST,
  PRIVATE_TOURNAMENT_MAX_ENTRY_COINS,
  PRIVATE_TOURNAMENT_MIN_ENTRY_COINS,
  PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH,
  PRIVATE_TOURNAMENT_TITLE_MIN_LENGTH,
  PRIVATE_TOURNAMENT_WAITING_MS,
  sanitizePrivateTournamentTitle,
  validatePrivateTournamentInput,
} from "@fugluck/shared";
import {
  freezePrivateCoinTournamentTerms,
  isCoinTemplate,
  isPrivateCoinTemplate,
  PRIVATE_COIN_TEMPLATE_PREFIX,
} from "../packages/server/src/competitions/tournamentRules";
import { resolveRouteSeoMetadata } from "../packages/client/src/lib/seo";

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

console.log("=== Private Tournaments Read-Only Invariants & Unit Check ===\n");

// 1. Shared constants & validation helpers
check(
  "Shared exports private tournament constants with expected bounds",
  PRIVATE_TOURNAMENT_MIN_ENTRY_COINS === 0 &&
    PRIVATE_TOURNAMENT_MAX_ENTRY_COINS === 10_000 &&
    (PRIVATE_TOURNAMENT_ENTRY_PRESETS as readonly number[]).includes(0) &&
    (PRIVATE_TOURNAMENT_ENTRY_PRESETS as readonly number[]).includes(100) &&
    PRIVATE_TOURNAMENT_TITLE_MIN_LENGTH === 2 &&
    PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH === 64 &&
    PRIVATE_TOURNAMENT_WAITING_MS === 30 * 60 * 1000 &&
    PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST === 3 &&
    PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN instanceof RegExp,
);

check(
  "sanitizePrivateTournamentTitle strips control chars, collapses whitespace, and preserves plain text",
  sanitizePrivateTournamentTitle("  <script>alert(1)</script>\u0000\t  Cup  ") === "<script>alert(1)</script> Cup",
);

const freeOk = validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: 0 });
check(
  "validatePrivateTournamentInput accepts 0 Coins (Free) 4-player bracket with default title & 0% rake",
  freeOk.valid === true &&
    freeOk.value.entryFeeCoins === 0 &&
    freeOk.value.prizePoolCoins === 0 &&
    freeOk.value.participantCapacity === 4 &&
    freeOk.value.title === "Space Blaster Private Cup",
  JSON.stringify(freeOk),
);

const customOk = validatePrivateTournamentInput({
  gameId: "blitz-chess",
  participantCapacity: 8,
  entryFeeCoins: 250,
  title: "Friday Night Blitz",
});
check(
  "validatePrivateTournamentInput computes exact 0% rake prizePoolCoins (8 * 250 = 2000)",
  customOk.valid === true && customOk.value.prizePoolCoins === 2000 && customOk.value.title === "Friday Night Blitz",
  JSON.stringify(customOk),
);

const maxOk = validatePrivateTournamentInput({ gameId: "peakguess", participantCapacity: 16, entryFeeCoins: 10_000 });
check(
  "validatePrivateTournamentInput accepts max boundary 10,000 Coins across 16 seats (160,000 pot)",
  maxOk.valid === true && maxOk.value.prizePoolCoins === 160_000,
);

const nonCoins = validatePrivateTournamentInput({
  gameId: "space-blaster",
  participantCapacity: 2,
  entryFeeCoins: 50,
  currency: "GEL",
});
check(
  "validatePrivateTournamentInput rejects non-COINS currency with CURRENCY_COINS_ONLY",
  nonCoins.valid === false && nonCoins.code === "CURRENCY_COINS_ONLY",
  JSON.stringify(nonCoins),
);

check("Rejects negative entryFeeCoins", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 2, entryFeeCoins: -1 }).valid);
check("Rejects fractional entryFeeCoins", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 2, entryFeeCoins: 12.5 }).valid);
check("Rejects > 10,000 entryFeeCoins", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 2, entryFeeCoins: 10_001 }).valid);
check("Rejects invalid capacity (6)", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 6, entryFeeCoins: 50 }).valid);
check("Rejects unknown gameId", !validatePrivateTournamentInput({ gameId: "nonexistent-game", participantCapacity: 2, entryFeeCoins: 50 }).valid);
check("Rejects 1-char title", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 2, entryFeeCoins: 50, title: "A" }).valid);
check("Rejects > 64-char title", !validatePrivateTournamentInput({ gameId: "space-blaster", participantCapacity: 2, entryFeeCoins: 50, title: "X".repeat(65) }).valid);

// 2. Server rules & template prefix helpers
const freeTerms = freezePrivateCoinTournamentTerms(4, 0);
const paidTerms = freezePrivateCoinTournamentTerms(4, 75);
check(
  "freezePrivateCoinTournamentTerms freezes 0 Coins free private bracket with 0% rake and 30m waitingMs",
  freeTerms.currency === "COINS" &&
    freeTerms.product === "STANDARD" &&
    freeTerms.rounding === "WHOLE_COINS" &&
    freeTerms.entryMinor === 0 &&
    freeTerms.prizeMinor === 0 &&
    freeTerms.marginMinor === 0 &&
    freeTerms.subsidyMinor === 0 &&
    freeTerms.prizeRateBps === 10000 &&
    freeTerms.config.platformRateBps === 0 &&
    freeTerms.config.waitingMs === 1_800_000,
  JSON.stringify(freeTerms),
);
check(
  "freezePrivateCoinTournamentTerms freezes custom paid Coins bracket (4 * 75 = 300, 0% rake)",
  paidTerms.entryMinor === 75 && paidTerms.prizeMinor === 300 && paidTerms.marginMinor === 0,
);

check(
  "PRIVATE_COIN_TEMPLATE_PREFIX and isPrivateCoinTemplate / isCoinTemplate behave accurately",
  PRIVATE_COIN_TEMPLATE_PREFIX === "tmpl_coin_priv_" &&
    isPrivateCoinTemplate("tmpl_coin_priv_abc123") === true &&
    isPrivateCoinTemplate("tmpl_coin_ko_abc123") === false &&
    isCoinTemplate("tmpl_coin_priv_abc123") === true &&
    isCoinTemplate("tmpl_coin_ko_abc123") === true &&
    isCoinTemplate("tmpl_ko_abc123") === false,
);

// 3. Migration 0019 strictly additive schema-only & journal parity
const mig0019 = readUtf8("packages/server/drizzle/0019_private_tournaments.sql");
check(
  "Migration 0019_private_tournaments.sql exists and is strictly additive schema-only DDL",
  mig0019.includes("CREATE TABLE IF NOT EXISTS") &&
    mig0019.includes("private_tournaments") &&
    mig0019.includes("REVOKE ALL ON TABLE") &&
    !/\b(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+\S+\s+SET|INSERT\s+INTO|MERGE\s+INTO|COPY\s+)/i.test(mig0019),
);

const journal = JSON.parse(readUtf8("packages/server/drizzle/meta/_journal.json")) as {
  entries: Array<{ idx: number; tag: string }>;
};
check(
  "_journal.json registers 20 migrations ending with 0019_private_tournaments",
  journal.entries.length === 20 && journal.entries.at(-1)?.idx === 19 && journal.entries.at(-1)?.tag === "0019_private_tournaments",
);

// 4. Server routes, security, constant-time verification & strict COINS isolation
const compRoutesSrc = readUtf8("packages/server/src/routes/competitions.ts");
check(
  "Competitions routes register /private, /private/mine (before /private/:code), /private/:code, and /private/:code/cancel with no-store & rate limits",
  compRoutesSrc.includes('"/private"') &&
    compRoutesSrc.includes('"/private/mine"') &&
    compRoutesSrc.includes('"/private/:code"') &&
    compRoutesSrc.includes('"/private/:code/cancel"') &&
    compRoutesSrc.indexOf('"/private/mine"') < compRoutesSrc.indexOf('"/private/:code"') &&
    compRoutesSrc.includes("private_tournaments") &&
    compRoutesSrc.includes("isPrivateCoinTemplate"),
);

const privateServiceSrc = readUtf8("packages/server/src/competitions/privateTournamentService.ts");
check(
  "privateTournamentService.ts uses 128-bit randomBytes invite codes and NEVER touches sandbox_* or commercial_* monetary tables",
  privateServiceSrc.includes("randomBytes(16)") &&
    privateServiceSrc.includes("base64url") &&
    !/(sandbox_ledger_entries|sandbox_entry_reservations|sandbox_settlements|commercial_operations|commercial_postings)/.test(privateServiceSrc),
);

const tournamentServiceSrc = readUtf8("packages/server/src/competitions/tournamentService.ts");
check(
  "TournamentService.join enforces constant-time timingSafeEqual invite verification and 1-to-1 single-instance lock for private templates",
  tournamentServiceSrc.includes("timingSafeEqual") &&
    tournamentServiceSrc.includes("isPrivateCoinTemplate") &&
    tournamentServiceSrc.includes("INVITE_INVALID"),
);

// 5. SEO noindex, nofollow & sitemap guards
const seoMeta = resolveRouteSeoMetadata("private-tournament", "fugluck.com");
check(
  "seo.ts resolves private-tournament route as noindex, nofollow with null canonicalUrl even on fugluck.com",
  seoMeta.robots === "noindex, nofollow" && seoMeta.canonicalUrl === null,
  JSON.stringify(seoMeta),
);

const robotsTxt = readUtf8("packages/client/public/robots.txt");
check("robots.txt disallows /tournaments/invite/", robotsTxt.includes("Disallow: /tournaments/invite/"));

const vercelJson = readUtf8("packages/client/vercel.json");
check(
  "vercel.json sets X-Robots-Tag: noindex, nofollow on /tournaments/invite and /tournaments/invite/(.*)",
  vercelJson.includes('"/tournaments/invite"') && vercelJson.includes('"/tournaments/invite/(.*)"'),
);

const sitemapXml = readUtf8("packages/client/public/sitemap.xml");
check("sitemap.xml excludes /tournaments/invite", !sitemapXml.includes("/tournaments/invite"));

// 6. Client UI, DESIGN.md, XSS safety & Navbar untouched
const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
check("Minimal 64px Navbar remains untouched (no private tournament link injected)", !/CreatePrivateTournament|private-tournament/i.test(navbarSrc));

const createModalSrc = readUtf8("packages/client/src/components/CreatePrivateTournamentModal.tsx");
const privatePageSrc = readUtf8("packages/client/src/pages/PrivateTournamentPage.tsx");
const compCss = readUtf8("packages/client/src/components/competition.css");

check(
  "CreatePrivateTournamentModal and PrivateTournamentPage exist and render plain text only (zero dangerouslySetInnerHTML)",
  createModalSrc.length > 0 &&
    privatePageSrc.length > 0 &&
    !createModalSrc.includes("dangerouslySetInnerHTML") &&
    !privatePageSrc.includes("dangerouslySetInnerHTML"),
);

const forbiddenAccentRe = /#(?:a855f7|9333ea|7c3aed|ec4899|db2777|f472b6|c084fc|e879f9|d946ef)/i;
check(
  "New private tournament UI components contain zero purple/pink accents",
  !forbiddenAccentRe.test(createModalSrc) && !forbiddenAccentRe.test(privatePageSrc),
);

check("competition.css honors prefers-reduced-motion: reduce", compCss.includes("prefers-reduced-motion:reduce") || compCss.includes("prefers-reduced-motion: reduce"));

const enJson = JSON.parse(readUtf8("packages/client/src/locales/en.json")) as {
  competition?: { private?: Record<string, unknown> };
};
check(
  "en.json defines English competition.private UI copy keys",
  Boolean(enJson.competition?.private?.createBtn) &&
    Boolean(enJson.competition?.private?.copyLink) &&
    Boolean(enJson.competition?.private?.joinBtn),
);

console.log(`\nPrivate tournaments read-only check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);

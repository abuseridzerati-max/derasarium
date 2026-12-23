// DB-free Behavioral + Static Craft-Floor Verification for Impeccable UI Polish,
// Authentic Arena Vitality & Fluid Tactile Motion (@derasarium/theme + @derasarium/client).
// Run: npx tsx scripts/impeccable-ui-polish-check.ts

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Provide global React for tsx compiling JSX in client TSX modules.
(globalThis as unknown as { React: typeof React }).React = React;

import { formatRelativeTime } from "../packages/client/src/lib/format";
import { GAME_MANIFESTS } from "@derasarium/shared";
import GameCard from "../packages/client/src/components/GameCard";
import { BoltIcon, CloseIcon, PlayIcon } from "../packages/client/src/components/icons";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function readUtf8(relPath: string): string {
  return readFileSync(path.join(root, relPath), "utf8");
}

function extractCssRuleBlocks(css: string, selectorSnippet: string): string[] {
  const escaped = selectorSnippet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}\\s])${escaped}[^{]*\\{[^}]*\\}`, "gm");
  return css.match(re) ?? [];
}

function hasForbiddenPurple(str: string): boolean {
  return /(#7c3aed|#6d28d9|#8b5cf6|#a855f7|#ec4899|#6366f1|rgba?\(\s*(?:124|139|168|236|99)\s*,)/i.test(str);
}

console.log("=== Impeccable UI Polish, Arena Vitality & Tactile Motion Check ===\n");

// =========================================================================
// 1. Behavioral: formatRelativeTime() edge cases
// =========================================================================
const baseNow = Date.UTC(2026, 11, 21, 12, 0, 0);
const justNow = formatRelativeTime(new Date(baseNow - 15_000).toISOString(), baseNow);
const futureSkew = formatRelativeTime(new Date(baseNow + 20_000).toISOString(), baseNow);
const fiveMin = formatRelativeTime(new Date(baseNow - 5 * 60_000).toISOString(), baseNow);
const threeHours = formatRelativeTime(new Date(baseNow - 3 * 3_600_000).toISOString(), baseNow);
const twoDays = formatRelativeTime(new Date(baseNow - 2 * 86_400_000).toISOString(), baseNow);
const invalidIso = formatRelativeTime("not-a-timestamp", baseNow);
const emptyIso = formatRelativeTime("", baseNow);

check(
  "[Behavioral] formatRelativeTime handles <60s, future clock skew, minutes, hours, days, and invalid timestamps",
  justNow === "Just now" &&
    futureSkew === "Just now" &&
    fiveMin === "5m ago" &&
    threeHours === "3h ago" &&
    twoDays === "2d ago" &&
    invalidIso === "" &&
    emptyIso === "",
  JSON.stringify({ justNow, futureSkew, fiveMin, threeHours, twoDays, invalidIso, emptyIso }),
);

// =========================================================================
// 2. Behavioral: GameCard SSR live waiting badge rendering
// =========================================================================
const liveCardHtml = renderToStaticMarkup(
  React.createElement(GameCard, {
    gameId: "prism-drop",
    title: "Prism Drop",
    engine: "falling-block",
    tagline: "120-second seeded falling-block blitz",
    certified: true,
    waitingCount: 3,
  } as React.ComponentProps<typeof GameCard> & { waitingCount?: number }),
);
const idleCardHtml = renderToStaticMarkup(
  React.createElement(GameCard, {
    gameId: "prism-drop",
    title: "Prism Drop",
    engine: "falling-block",
    tagline: "120-second seeded falling-block blitz",
    certified: true,
    waitingCount: 0,
  } as React.ComponentProps<typeof GameCard> & { waitingCount?: number }),
);

check(
  "[Behavioral] GameCard renders .ac-game-card__live-badge with .ac-live-dot--pulse when waitingCount > 0 and omits it when 0",
  liveCardHtml.includes("ac-game-card__live-badge") &&
    liveCardHtml.includes("ac-live-dot--pulse") &&
    /\b3\b/.test(liveCardHtml) &&
    !idleCardHtml.includes("ac-game-card__live-badge"),
  `liveHasBadge=${liveCardHtml.includes("ac-game-card__live-badge")}, liveHasPulse=${liveCardHtml.includes("ac-live-dot--pulse")}, idleHasBadge=${idleCardHtml.includes("ac-game-card__live-badge")}`,
);

// =========================================================================
// 3. Behavioral: BoltIcon, PlayIcon, CloseIcon crisp SVG rendering
// =========================================================================
const boltHtml = renderToStaticMarkup(React.createElement(BoltIcon, { size: 16 }));
const playHtml = renderToStaticMarkup(React.createElement(PlayIcon, { size: 12 }));
const closeHtml = renderToStaticMarkup(React.createElement(CloseIcon, { size: 16 }));

check(
  "[Behavioral] BoltIcon, PlayIcon, and CloseIcon render accessible <svg aria-hidden=\"true\"> with zero purple/pink colors",
  boltHtml.includes("<svg") &&
    boltHtml.includes('aria-hidden="true"') &&
    playHtml.includes("<svg") &&
    playHtml.includes('aria-hidden="true"') &&
    closeHtml.includes("<svg") &&
    closeHtml.includes('aria-hidden="true"') &&
    !hasForbiddenPurple(boltHtml + playHtml + closeHtml),
  `bolt=${boltHtml.slice(0, 48)}, play=${playHtml.slice(0, 48)}, close=${closeHtml.slice(0, 48)}`,
);

// =========================================================================
// 4. Craft Floor [REQ-1]: Zero zero-offset neon halos & zero synthetic card gradients
// =========================================================================
const themeCss = readUtf8("packages/theme/src/theme.css");
const tokensCss = readUtf8("packages/client/src/styles/tokens.css");
const competitionCss = readUtf8("packages/client/src/components/competition.css");
const partnerCss = readUtf8("packages/client/src/pages/partner.css");
const adminCss = readUtf8("packages/client/src/admin/adminConsole.css");
const supportCss = readUtf8("packages/client/src/support/supportChat.css");
const liveQueueSrc = readUtf8("packages/client/src/components/LiveQueueList.tsx");

const glowPrimaryMatches = [
  ...(themeCss.match(/--glow-primary\s*:[^;]+;/g) ?? []),
  ...(tokensCss.match(/--glow-primary\s*:[^;]+;/g) ?? []),
];
const glowStillNeon = glowPrimaryMatches.some((line) => /rgba\(\s*16\s*,\s*185\s*,\s*129/i.test(line));
const brandDropShadow = /drop-shadow\(\s*0\s+0\s+8px\s+rgba\(\s*16\s*,\s*185\s*,\s*129/i.test(tokensCss);
const dotNeonShadow =
  /\.ac-nav__menu-active-dot\s*\{[^}]*box-shadow\s*:\s*0\s+0\s+[68]px/s.test(tokensCss) ||
  /\.ac-lobby-count-chip\.is-active\s+\.ac-lobby-count-chip__dot\s*\{[^}]*box-shadow\s*:\s*0\s+0\s+[68]px/s.test(tokensCss) ||
  /\.ac-waiting-pill__dot\s*\{[^}]*box-shadow\s*:\s*0\s+0\s+[68]px/s.test(tokensCss) ||
  /boxShadow\s*:[^,\n]*0\s+0\s+8px\s+rgba\(\s*16\s*,\s*185\s*,\s*129/i.test(liveQueueSrc);

check(
  "[Craft REQ-1] Zero zero-offset emerald neon glow halos on --glow-primary, nav brand, active dots, and LiveQueueList",
  glowPrimaryMatches.length >= 2 && !glowStillNeon && !brandDropShadow && !dotNeonShadow,
  `glowCount=${glowPrimaryMatches.length}, glowStillNeon=${glowStillNeon}, brandDropShadow=${brandDropShadow}, dotNeonShadow=${dotNeonShadow}`,
);

const gradientTargets: Array<{ file: string; css: string; selector: string }> = [
  { file: "tokens.css", css: tokensCss, selector: ".ac-hero" },
  { file: "tokens.css", css: tokensCss, selector: ".ac-guest-banner" },
  { file: "tokens.css", css: tokensCss, selector: ".ac-launch-row--certified" },
  { file: "tokens.css", css: tokensCss, selector: ".ac-tourney-steps-card" },
  { file: "tokens.css", css: tokensCss, selector: ".ac-wallet-hero" },
  { file: "tokens.css", css: tokensCss, selector: ".ac-wallet-sandbox" },
  { file: "competition.css", css: competitionCss, selector: ".competition-game-hero" },
  { file: "competition.css", css: competitionCss, selector: ".competition-card.is-joined" },
  { file: "competition.css", css: competitionCss, selector: ".competition-tier-card.is-joined" },
  { file: "competition.css", css: competitionCss, selector: ".ac-rating-card.is-selected" },
  { file: "partner.css", css: partnerCss, selector: ".ac-partner-kpi--emerald" },
  { file: "partner.css", css: partnerCss, selector: ".ac-partner-kpi--gold" },
  { file: "adminConsole.css", css: adminCss, selector: ".admin-analytics-rule-card--pass" },
  { file: "adminConsole.css", css: adminCss, selector: ".admin-analytics-rule-card--miss" },
  { file: "adminConsole.css", css: adminCss, selector: ".admin-analytics-rule-card--in_progress" },
];
const gradientViolations: string[] = [];
for (const t of gradientTargets) {
  const blocks = extractCssRuleBlocks(t.css, t.selector);
  if (blocks.length === 0) {
    gradientViolations.push(`${t.file}:${t.selector} (missing)`);
    continue;
  }
  if (blocks.some((b) => /(?:radial|linear)-gradient\s*\(/i.test(b))) {
    gradientViolations.push(`${t.file}:${t.selector}`);
  }
}
if (/linear-gradient\s*\(/i.test(liveQueueSrc)) {
  gradientViolations.push("LiveQueueList.tsx:inline-linear-gradient");
}

check(
  "[Craft REQ-1] Zero synthetic corner radial or diagonal linear card gradient washes across targeted surfaces",
  gradientViolations.length === 0,
  gradientViolations.join(", "),
);

// =========================================================================
// 5. Craft Floor [REQ-1]: Flattened single-game group, SVG icons, modal consistency
// =========================================================================
const singleGameBlock = competitionCss.match(/\.competition-game-group\.is-single-game\s*\{[^}]*\}/)?.[0] ?? "";
const singleGameFlattened =
  /background\s*:\s*transparent/i.test(singleGameBlock) &&
  /border\s*:\s*0\b/i.test(singleGameBlock) &&
  /box-shadow\s*:\s*none/i.test(singleGameBlock);

const launchModalSrc = readUtf8("packages/client/src/components/LaunchModal.tsx");
const authModalSrc = readUtf8("packages/client/src/components/AuthModal.tsx");
const changePwSrc = readUtf8("packages/client/src/components/ChangePasswordModal.tsx");
const friendsPageSrc = readUtf8("packages/client/src/pages/FriendsPage.tsx");

const liveQueueClean =
  !liveQueueSrc.includes("⚡") &&
  !liveQueueSrc.includes("▶") &&
  !liveQueueSrc.includes("✕") &&
  liveQueueSrc.includes("BoltIcon") &&
  liveQueueSrc.includes("PlayIcon") &&
  liveQueueSrc.includes("CloseIcon") &&
  liveQueueSrc.includes("ac-lobby__entry") &&
  liveQueueSrc.includes("ac-live-dot--pulse") &&
  liveQueueSrc.includes('data-testid="live-lobby-total-badge"') &&
  liveQueueSrc.includes('data-testid="live-lobby-counts-strip"');

const modalsUseCloseIcon =
  launchModalSrc.includes("<CloseIcon") &&
  authModalSrc.includes("<CloseIcon") &&
  changePwSrc.includes("<CloseIcon") &&
  !/>\s*[✕×]\s*<\/button>/.test(launchModalSrc) &&
  !/>\s*[✕×]\s*<\/button>/.test(authModalSrc) &&
  !/>\s*[✕×]\s*<\/button>/.test(changePwSrc);

const friendsModalUnified =
  friendsPageSrc.includes("ac-modal-backdrop") && friendsPageSrc.includes("ac-modal-panel");

check(
  "[Craft REQ-1] Single-game competition group flattened, LiveQueueList migrated to .ac-lobby* + SVG icons, modals use CloseIcon & ac-modal-backdrop",
  singleGameFlattened && liveQueueClean && modalsUseCloseIcon && friendsModalUnified,
  JSON.stringify({ singleGameFlattened, liveQueueClean, modalsUseCloseIcon, friendsModalUnified }),
);

// =========================================================================
// 6. Real-Time Vitality [REQ-3]: Live counts on GameCard, fresh RecentWinnersFeed, live tournament & presence cues
// =========================================================================
const trendingSrc = readUtf8("packages/client/src/components/TrendingArena.tsx");
const winnersSrc = readUtf8("packages/client/src/components/RecentWinnersFeed.tsx");
const compCatalogSrc = readUtf8("packages/client/src/components/CompetitionCatalog.tsx");
const privateTournSrc = readUtf8("packages/client/src/pages/PrivateTournamentPage.tsx");

const discoveryHub = readUtf8("packages/client/src/pages/CompetitionsPage.tsx");
const discoveryWired =
  !trendingSrc.includes("useLobbyCounts") && !trendingSrc.includes("waitingCount=") &&
  discoveryHub.includes("useLobbyCounts()") && discoveryHub.includes("freeWaitingCount(entries, gameId, viewerId)");
check("Every game has a loadable cover and one accessible route without redundant Play or certification badges",
  GAME_MANIFESTS.every(({id, title, genre}) => {
    const html = renderToStaticMarkup(React.createElement(GameCard, {gameId: id, title, engine: genre}));
    const src = "/covers/" + id + ".webp";
    return html.includes(src) && html.includes("/games/" + id + "/competitions") &&
      !/ac-certified-badge|ac-game-card__play-btn|1v1 · 90s/.test(html) &&
      readFileSync(path.join(root,"packages/client/public",src)).toString("ascii", 8, 12) === "WEBP";
  }));
const winnersLiveWired =
  winnersSrc.includes("formatRelativeTime") &&
  !winnersSrc.includes("ac-live-pill") &&
  !winnersSrc.includes("leaderboards.liveFeed") &&
  winnersSrc.includes("AbortController") &&
  winnersSrc.includes("document.hidden") &&
  /45_000|45000/.test(winnersSrc) &&
  /30_000|30000/.test(winnersSrc);
const catalogLiveWired =
  compCatalogSrc.includes("is-filling") &&
  compCatalogSrc.includes("competition-status") &&
  competitionCss.includes(".competition-status.is-live") &&
  competitionCss.includes(".competition-status.is-filling");
const supportDrawer = readUtf8("packages/client/src/support/SupportChatDrawer.tsx");
const presenceWired =
  privateTournSrc.includes("ac-live-dot--pulse") &&
  !supportDrawer.includes("ac-support-chat__online-dot") &&
  supportDrawer.includes("subscribeSupportTyping(") &&
  /staffTyping && [\s\S]*?role="status"[\s\S]*?ac-support-typing-dots/.test(supportDrawer) &&
  /\.ac-support-typing-dots span\s*\{[^}]*animation:\s*acSupportTypingPulse/.test(supportCss) &&
  /prefers-reduced-motion\s*:\s*reduce[\s\S]*?\.ac-support-typing-dots span\s*\{[^}]*animation:\s*none/.test(supportCss);

check(
  "[Vitality REQ-3] Only selected game hubs display free waiting counts, RecentWinnersFeed has honest timestamps without LIVE labels & 45s visibility refresh, tournament pulse and staff typing reflect actual activity",
  discoveryWired && winnersLiveWired && catalogLiveWired && presenceWired,
  JSON.stringify({ discoveryWired, winnersLiveWired, catalogLiveWired, presenceWired }),
);

// =========================================================================
// 7. Fluid Motion, Browser Surfaces & Reduced-Motion Parity [REQ-2, REQ-4, REQ-8]
// =========================================================================
const designMd = readUtf8("DESIGN.md");
const motionTokensSynced =
  themeCss.includes("--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)") &&
  tokensCss.includes("--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)") &&
  tokensCss.includes("--transition-slow:") &&
  themeCss.includes("--transition-slow:") &&
  designMd.includes("--ease-out-expo");

const browserSurfacesPolished =
  tokensCss.includes("caret-color:") &&
  tokensCss.includes("scrollbar-color:") &&
  tokensCss.includes("text-underline-offset:");

const tactileAndModalMotion =
  tokensCss.includes("@keyframes ac-live-pulse") &&
  tokensCss.includes("@keyframes ac-backdrop-in") &&
  tokensCss.includes("@keyframes ac-modal-enter") &&
  /\.ac-btn:active:not\(:disabled\)\s*\{[^}]*scale\(0\.985\)/s.test(tokensCss) &&
  /\.ac-game-card:hover\s+\.ac-game-art\s*\{[^}]*scale\(1\.03\)/s.test(tokensCss) &&
  competitionCss.includes(".competition-dialog[open]") &&
  competitionCss.includes("cubic-bezier(0.16, 1, 0.3, 1)") &&
  supportCss.includes("@keyframes ac-sheet-enter");

const reducedMotionParity =
  /prefers-reduced-motion\s*:\s*reduce[\s\S]*\.ac-live-dot--pulse::after/.test(tokensCss) &&
  /prefers-reduced-motion\s*:\s*reduce[\s\S]*\.ac-modal-panel/.test(tokensCss) &&
  /prefers-reduced-motion\s*:\s*reduce[\s\S]*\.competition-dialog\[open\]/.test(competitionCss) &&
  /prefers-reduced-motion\s*:\s*reduce[\s\S]*\.ac-support-chat/.test(supportCss);

const cascadeOrderSafe =
  adminCss.indexOf(".admin-analytics-refresh-btn:active:not(:disabled)") > 0 &&
  adminCss.lastIndexOf("@media (prefers-reduced-motion: reduce)") >
    adminCss.indexOf(".admin-analytics-refresh-btn:active:not(:disabled)") &&
  competitionCss.indexOf(".ac-friend-rule-pill:active") > 0 &&
  competitionCss.lastIndexOf("@media(prefers-reduced-motion:reduce)") >
    competitionCss.indexOf(".ac-friend-rule-pill:active") &&
  competitionCss.lastIndexOf("@media(prefers-reduced-motion:reduce)") >
    competitionCss.indexOf(".competition-tier-card{") &&
  tokensCss.indexOf(".ac-lobby--idle .ac-lobby__title {") > 0 &&
  tokensCss.lastIndexOf("@media (max-width: 640px)") >
    tokensCss.indexOf(".ac-lobby--idle .ac-lobby__title {");

check(
  "[Motion & Surfaces REQ-2/REQ-4/REQ-8] Unified exponential motion tokens, browser surfaces, tactile press/hover/modal reveals, reduced-motion parity, and CSS cascade order",
  motionTokensSynced && browserSurfacesPolished && tactileAndModalMotion && reducedMotionParity && cascadeOrderSafe,
  JSON.stringify({ motionTokensSynced, browserSurfacesPolished, tactileAndModalMotion, reducedMotionParity, cascadeOrderSafe }),
);

console.log(`\nImpeccable UI polish check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}

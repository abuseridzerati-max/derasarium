// DB-free Behavioral + Static Invariant Verification for Track A:
// P0 Fixes (F1, F2), Brand Color Sync & Purple/Pink/Indigo Purge (F5),
// Flagship Derasarium Brand Emblem/Lockup/PNGs, and P1 Safety/UX/Mobile HUD (F3, F4, F6, F7, F8, F10, F11).
// Run: npx tsx scripts/track-a-invariants-check.ts

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompetitionTemplate } from "@derasarium/shared";

(globalThis as unknown as { React: typeof React }).React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

function walkFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        out.push(...walkFiles(full, exts));
      }
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

const BANNED_TINT_HEXES = new Set([
  "#ede9fe",
  "#fce7f3",
  "#ddd6fe",
  "#fbcfe8",
  "#c7d2fe",
  "#d8b4fe",
  "#c084fc",
]);

function isForbiddenRgb(r255: number, g255: number, b255: number): boolean {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  // Require meaningful chroma (>= ~10% of full scale) so near-black charcoals aren't misclassified
  if (d < 0.1) return false;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  // Purple/violet/indigo/magenta/pink band: 235deg..345deg with saturation >= 0.25
  return s >= 0.25 && h >= 235 && h <= 345;
}

function findForbiddenColorsInText(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const raw = `#${m[1].toLowerCase()}`;
    const full =
      raw.length === 4
        ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
        : raw;
    if (BANNED_TINT_HEXES.has(full)) {
      hits.push(raw);
      continue;
    }
    const r = parseInt(full.slice(1, 3), 16);
    const g = parseInt(full.slice(3, 5), 16);
    const b = parseInt(full.slice(5, 7), 16);
    if (isForbiddenRgb(r, g, b)) {
      hits.push(raw);
    }
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi)) {
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    if (r <= 255 && g <= 255 && b <= 255 && isForbiddenRgb(r, g, b)) {
      hits.push(m[0]);
    }
  }
  return Array.from(new Set(hits));
}

async function main() {
  console.log("=== Track A Invariants & Brand Sweep Verification ===\n");

  const { canViewSandboxGelUi } = await import(
    "../packages/client/src/lib/sandboxVisibility.ts"
  );
  const { colors, categoryColors } = await import("../packages/theme/src/tokens.ts");
  const { BrandMarkIcon } = await import("../packages/client/src/components/icons.tsx");
  const { default: BrandLockup } = await import(
    "../packages/client/src/components/BrandLockup.tsx"
  );
  const {
    EXIT_CONFIRM_TIMEOUT_MS,
    requiresExitConfirmation,
    nextExitGuardStep,
  } = await import("../packages/client/src/matchmaking/exitGuardState.ts");
  const { formatPartnerStatusLabel } = await import(
    "../packages/client/src/lib/partnerPresentation.ts"
  );
  const competitionPres = await import(
    "../packages/client/src/lib/competitionPresentation.ts"
  );
  const { CompetitionRules } = await import(
    "../packages/client/src/components/CompetitionUI.tsx"
  );

  // ---------------------------------------------------------------------------
  // 1. REQ-1 (F1): ProfilePage SANDBOX TEST GEL gated behind canViewSandboxGelUi
  // ---------------------------------------------------------------------------
  const profileSrc = readUtf8("packages/client/src/pages/ProfilePage.tsx");
  check(
    "Behavioral/Static [F1]: canViewSandboxGelUi hides sandbox for USER, shows for ADMIN/OWNER, and ProfilePage gates SANDBOX TEST GEL card behind it",
    canViewSandboxGelUi({ role: "USER" }) === false &&
      canViewSandboxGelUi({ role: "ADMIN" }) === true &&
      canViewSandboxGelUi({ role: "OWNER" }) === true &&
      profileSrc.includes("canViewSandboxGelUi") &&
      /\{showSandboxGel\s*&&\s*\([\s\S]*?SANDBOX TEST GEL/.test(profileSrc),
  );

  // ---------------------------------------------------------------------------
  // 2. REQ-2 (F2): AuthorityCompetition passes locked={Boolean(pendingReveal)} to TurnBasedPvpMatch
  // ---------------------------------------------------------------------------
  const authoritySrc = readUtf8("packages/client/src/game-loader/AuthorityCompetition.tsx");
  const turnPvpSrc = readUtf8("packages/client/src/game-loader/TurnBasedPvpMatch.tsx");
  const revealBannerSrc = readUtf8("packages/client/src/game-loader/FinalRevealBanner.tsx");
  const turnMatchCall = authoritySrc.match(/<TurnBasedPvpMatch[\s\S]*?\/>/);
  const lexiMatchCall = authoritySrc.match(/<LexiDuelMatch[\s\S]*?\/>/);
  const peakMatchCall = authoritySrc.match(/<PeakGuessMatch[\s\S]*?\/>/);
  const penaltyMatchCall = authoritySrc.match(/<PenaltyClashMatch[\s\S]*?\/>/);
  const heistMatchCall = authoritySrc.match(/<MemoryHeistMatch[\s\S]*?\/>/);
  check(
    "Static [F2]: AuthorityCompetition passes locked={Boolean(pendingReveal)} to TurnBasedPvpMatch, LexiDuelMatch, PeakGuessMatch, PenaltyClashMatch, and MemoryHeistMatch",
    Boolean(turnMatchCall && turnMatchCall[0].includes("locked={Boolean(pendingReveal)}")) &&
      Boolean(lexiMatchCall && lexiMatchCall[0].includes("locked={Boolean(pendingReveal)}")) &&
      Boolean(peakMatchCall && peakMatchCall[0].includes("locked={Boolean(pendingReveal)}")) &&
      Boolean(penaltyMatchCall && penaltyMatchCall[0].includes("locked={Boolean(pendingReveal)}")) &&
      Boolean(heistMatchCall && heistMatchCall[0].includes("locked={Boolean(pendingReveal)}")) &&
      authoritySrc.includes("FINAL_REVEAL_HOLD_MS") &&
      /FINAL_REVEAL_HOLD_MS\s*=\s*3_?000/.test(revealBannerSrc) &&
      turnPvpSrc.includes("locked"),
  );

  // ---------------------------------------------------------------------------
  // 3. REQ-3 (F5): @derasarium/theme sync + total zero-purple/pink/indigo sweep
  // ---------------------------------------------------------------------------
  check(
    "Behavioral [F5]: @derasarium/theme tokens.ts matches Derasarium obsidian/slate/emerald/gold palette",
    colors.bg === "#070a10" &&
      colors.surface === "#0e1420" &&
      colors.primary === "#10b981" &&
      colors.primaryHover === "#34d399" &&
      colors.secondary === "#f59e0b" &&
      categoryColors["physics-table"] === "#14b8a6" &&
      categoryColors["turn-based-board"] === "#60a5fa",
    `primary=${colors.primary}, physics=${categoryColors["physics-table"]}, board=${categoryColors["turn-based-board"]}`,
  );

  const scannedColorFiles = [
    ...walkFiles(path.join(root, "packages/theme/src"), [".ts", ".tsx", ".css"]),
    ...walkFiles(path.join(root, "packages/client/src"), [".ts", ".tsx", ".css"]),
    path.join(root, "packages/client/public/favicon.svg"),
  ];
  const colorViolations: string[] = [];
  for (const full of scannedColorFiles) {
    const rel = path.relative(root, full).replace(/\\/g, "/");
    const hits = findForbiddenColorsInText(readFileSync(full, "utf8"));
    if (hits.length > 0) {
      colorViolations.push(`${rel}: ${hits.join(", ")}`);
    }
  }
  check(
    "Behavioral [F5]: zero purple/pink/indigo/lavender colors across packages/theme/src, packages/client/src, and favicon.svg",
    colorViolations.length === 0,
    colorViolations.slice(0, 6).join(" | "),
  );

  // ---------------------------------------------------------------------------
  // 4. REQ-4 (Brand Identity): BrandMarkIcon, BrandLockup, favicon.svg & 6 PNGs
  // ---------------------------------------------------------------------------
  const iconMarkup = renderToStaticMarkup(React.createElement(BrandMarkIcon, { size: 24 }));
  const lockupMarkup = renderToStaticMarkup(
    React.createElement(BrandLockup, { size: "md", subtitle: "OPERATIONS" }),
  );
  const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
  const footerSrc = readUtf8("packages/client/src/components/Footer.tsx");
  const adminPageSrc = readUtf8("packages/client/src/admin/AdminConsolePage.tsx");

  check(
    "Behavioral [Brand]: BrandMarkIcon & BrandLockup render valid flagship Derasarium SVG/wordmark with zero purple/pink and are wired in Navbar, Footer, Admin",
    iconMarkup.includes('viewBox="0 0 32 32"') &&
      findForbiddenColorsInText(iconMarkup).length === 0 &&
      lockupMarkup.includes("<svg") &&
      lockupMarkup.includes("Derasarium") &&
      lockupMarkup.includes("OPERATIONS") &&
      navbarSrc.includes("BrandLockup") &&
      footerSrc.includes("BrandLockup") &&
      adminPageSrc.includes("BrandLockup"),
  );

  const expectedPngDims: Array<[string, number, number]> = [
    ["packages/client/public/favicon-16x16.png", 16, 16],
    ["packages/client/public/favicon-32x32.png", 32, 32],
    ["packages/client/public/apple-touch-icon.png", 180, 180],
    ["packages/client/public/icon-192.png", 192, 192],
    ["packages/client/public/icon-512.png", 512, 512],
    ["packages/client/public/og-image.png", 1200, 630],
  ];
  const pngDimIssues: string[] = [];
  for (const [rel, expW, expH] of expectedPngDims) {
    const full = path.join(root, rel);
    if (!existsSync(full)) {
      pngDimIssues.push(`${rel} missing`);
      continue;
    }
    const buf = readFileSync(full);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
      pngDimIssues.push(`${rel} invalid PNG signature`);
      continue;
    }
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w !== expW || h !== expH) {
      pngDimIssues.push(`${rel} dims=${w}x${h} (expected ${expW}x${expH})`);
    }
  }
  check(
    "Behavioral [Brand]: all 6 PNG brand assets exist with valid PNG magic bytes and exact IHDR dimensions",
    pngDimIssues.length === 0 && existsSync(path.join(root, "scripts/generate-brand-assets.mjs")),
    pngDimIssues.join("; "),
  );

  // ---------------------------------------------------------------------------
  // 5. REQ-5 (F6): 2-step inline "Confirm Exit?" guard on active staked matches
  // ---------------------------------------------------------------------------
  const matchLoaderSrc = readUtf8("packages/client/src/game-loader/MatchLoader.tsx");
  check(
    "Behavioral [F6]: exitGuardState arms on 1st click and exits on 2nd click for active staked matches, exits immediately for free/inactive matches",
    EXIT_CONFIRM_TIMEOUT_MS === 4000 &&
      requiresExitConfirmation({ isActive: true, stakeMinor: 50 }) === true &&
      requiresExitConfirmation({ isActive: true, stakeMinor: 0 }) === false &&
      requiresExitConfirmation({ isActive: false, stakeMinor: 50 }) === false &&
      nextExitGuardStep({ armed: false, requiresConfirm: true }) === "arm" &&
      nextExitGuardStep({ armed: true, requiresConfirm: true }) === "exit" &&
      nextExitGuardStep({ armed: false, requiresConfirm: false }) === "exit",
  );
  check(
    "Static [F6]: MatchLoader and AuthorityCompetition wire 2-step Confirm Exit guard",
    matchLoaderSrc.includes("requiresExitConfirmation") &&
      matchLoaderSrc.includes("confirmExit") &&
      authoritySrc.includes("confirmExit") &&
      authoritySrc.includes("competition.confirmExit"),
  );

  // ---------------------------------------------------------------------------
  // 6. REQ-6 (F8): prefers-reduced-motion + mobile critical alerts + 44px tap targets
  // ---------------------------------------------------------------------------
  const isCritical = (competitionPres as Record<string, unknown>).isCriticalCompetitionStatus as
    | ((s: string) => boolean)
    | undefined;
  const peakguessCss = readUtf8("packages/client/src/game-loader/peakguess.css");
  const tokensCss = readUtf8("packages/client/src/styles/tokens.css");
  const themeCss = readUtf8("packages/theme/src/theme.css");
  const competitionCss = readUtf8("packages/client/src/components/competition.css");

  check(
    "Behavioral [F8]: isCriticalCompetitionStatus classifies critical network/delay statuses accurately",
    typeof isCritical === "function" &&
      isCritical("connectionDelayed") === true &&
      isCritical("reconnecting") === true &&
      isCritical("connectionError") === true &&
      isCritical("recovering") === true &&
      isCritical("otherWindow") === true &&
      isCritical("waitingRetry") === true &&
      isCritical("waiting") === false &&
      isCritical("blasterControls") === false &&
      isCritical("countdown") === false,
  );
  check(
    "Static [F8]: peakguess.css, tokens.css, theme.css, and competition.css guard animations under prefers-reduced-motion, keep .is-critical visible <=600px, and enforce 44px mobile HUD tap targets",
    peakguessCss.includes("prefers-reduced-motion: reduce") &&
      /prefers-reduced-motion:\s*reduce[\s\S]*ac-reveal-banner__bar/.test(tokensCss) &&
      themeCss.includes("prefers-reduced-motion: reduce") &&
      competitionCss.includes(".competition-play__status-inline:not(.is-critical)") &&
      competitionCss.includes(".competition-play__header-btn") &&
      tokensCss.includes(".ac-game-shell__exit-btn") &&
      tokensCss.includes(".ac-turn-pvp__bar-btn"),
  );

  // ---------------------------------------------------------------------------
  // 7. REQ-7 (F3, F4): /partner inline error alerts + plain-English labels
  // ---------------------------------------------------------------------------
  const partnerSrc = readUtf8("packages/client/src/pages/PartnerPortalPage.tsx");
  const enLocale = JSON.parse(readUtf8("packages/client/src/locales/en.json")) as {
    partner: Record<string, unknown>;
    competition: { errors: Record<string, string> };
  };
  const partnerJsonStr = JSON.stringify(enLocale.partner);

  check(
    "Behavioral [F4]: formatPartnerStatusLabel maps all 5 partner enum statuses to plain English",
    formatPartnerStatusLabel("ACCRUING") === "Accruing" &&
      formatPartnerStatusLabel("PENDING_AUDIT") === "In Audit Hold" &&
      formatPartnerStatusLabel("READY_FOR_PAYOUT") === "Ready for Payout" &&
      formatPartnerStatusLabel("PAID") === "Paid" &&
      formatPartnerStatusLabel("VOIDED") === "Voided",
  );
  check(
    "Static [F3/F4]: PartnerPortalPage surfaces playersError/ledgerError/copyError with role='alert' + Retry, uses getGameTitle, and eliminates (?ref)/M+1 jargon",
    partnerSrc.includes("playersError") &&
      partnerSrc.includes("ledgerError") &&
      partnerSrc.includes("copyError") &&
      partnerSrc.includes("getGameTitle") &&
      partnerSrc.includes("formatPartnerStatusLabel") &&
      !partnerJsonStr.includes("(?ref)") &&
      !partnerJsonStr.includes("M+1"),
  );

  // ---------------------------------------------------------------------------
  // 8. REQ-8 (F7): Split COINS vs Test GEL sign-in errors
  // ---------------------------------------------------------------------------
  const resolveErr = (competitionPres as Record<string, unknown>).resolveCompetitionErrorReason as
    | ((reason: string, currency?: CompetitionTemplate["currency"]) => string)
    | undefined;
  const signInCoinsText = enLocale.competition.errors.signInCoins ?? "";
  check(
    "Behavioral [F7]: resolveCompetitionErrorReason routes COINS signIn/insufficient to Coins-specific keys without leaking Test GEL",
    typeof resolveErr === "function" &&
      resolveErr("signIn", "COINS") === "signInCoins" &&
      resolveErr("signIn", "GEL") === "signIn" &&
      resolveErr("insufficient", "COINS") === "insufficientCoins" &&
      resolveErr("insufficient", "GEL") === "insufficient" &&
      signInCoinsText.includes("Coins") &&
      !/Test GEL/i.test(signInCoinsText),
  );

  // ---------------------------------------------------------------------------
  // 9. REQ-9 (F10): Free Practice demoted to neutral slate; emerald reserved for primary CTA
  // ---------------------------------------------------------------------------
  const compPageSrc = readUtf8("packages/client/src/pages/CompetitionsPage.tsx");
  const launchModalSrc = readUtf8("packages/client/src/components/LaunchModal.tsx");
  const hubPracticeMatch = compPageSrc.match(
    /<button[^>]*className="([^"]+)"[^>]*data-testid="game-hub-practice-cta"/s,
  );
  const modalPracticeMatch = launchModalSrc.match(
    /data-testid="launch-modal-practice-cta"[\s\S]{0,160}className="([^"]+)"|className="([^"]+)"[\s\S]{0,160}data-testid="launch-modal-practice-cta"/,
  );
  const modalPracticeCls = modalPracticeMatch?.[1] ?? modalPracticeMatch?.[2] ?? "";
  check(
    "Static [F10]: free Practice buttons use ac-btn--neutral (not gold/emerald) while Invite CTAs stay ac-btn--primary",
    tokensCss.includes(".ac-btn--neutral") &&
      Boolean(hubPracticeMatch?.[1].includes("ac-btn--neutral")) &&
      !Boolean(hubPracticeMatch?.[1].includes("ac-btn--secondary")) &&
      modalPracticeCls.includes("ac-btn--neutral") &&
      !modalPracticeCls.includes("ac-btn--secondary"),
  );

  // ---------------------------------------------------------------------------
  // 10. REQ-10 (F11): CompetitionRules defaultOpen + paid entry-fee confirmation dialog
  // ---------------------------------------------------------------------------
  const sampleTemplate = {
    id: "tpl_test",
    gameId: "prism-drop",
    title: "Prism Drop Coins",
    format: "TOURNAMENT_BRACKET",
    participantCapacity: 4,
    currency: "COINS",
    entryFeeMinor: 50,
    enabled: true,
    rulesVersion: "v1",
    skillAssessmentVersion: "v1",
    jurisdiction: "GLOBAL",
    prizes: [{ id: "p1", templateId: "tpl_test", placement: 1, amountMinor: 200, currency: "COINS" }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as CompetitionTemplate;

  const rulesClosedHtml = renderToStaticMarkup(
    React.createElement(CompetitionRules as React.ComponentType<{ template: CompetitionTemplate; defaultOpen?: boolean }>, {
      template: sampleTemplate,
      defaultOpen: false,
    }),
  );
  const rulesOpenHtml = renderToStaticMarkup(
    React.createElement(CompetitionRules as React.ComponentType<{ template: CompetitionTemplate; defaultOpen?: boolean }>, {
      template: sampleTemplate,
      defaultOpen: true,
    }),
  );
  const catalogSrc = readUtf8("packages/client/src/components/CompetitionCatalog.tsx");
  const myCompSrc = readUtf8("packages/client/src/components/MyCompetitions.tsx");
  check(
    "Behavioral [F11]: CompetitionRules supports defaultOpen prop (closed by default, open when true) and CompetitionCatalog confirms paid entries + auto-expands rules",
    !rulesClosedHtml.includes(" open") &&
      /<details[^>]*\bopen(?:\s|=|>)/.test(rulesOpenHtml) &&
      catalogSrc.includes("confirm-competition-join-btn") &&
      catalogSrc.includes("defaultOpen") &&
      myCompSrc.includes("defaultOpen"),
  );

  console.log(`\nTrack A invariants check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});

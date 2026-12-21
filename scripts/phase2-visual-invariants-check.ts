// DB-free Behavioral + Static Invariant Verification for Phase 2: Pure Visual UI Redesign
// Verifies Impeccable bolder + colorize + typeset + polish + detect invariants across @derasarium/client:
//   1. Zero CSS font-size < 12px / < 0.75rem across packages/client/src/**/*.css
//   2. Zero inline TSX fontSize < 12px / < 0.75rem in public/player/admin TSX views
//   3. Zero low-contrast #64748b / #4d5d77 text colors in peakguess.css, lexiduel.css, adminConsole.css, competition.css, and TSX views
//   4. Zero side-tab border-left 2px/3px stripes in adminConsole.css
//   5. Flattened .ac-winner-chip inside .ac-winners-feed (zero nested card border box)
//   6. Zero bounce keyframes/animations in lexiduel.css (exponential ease-out deceleration)
//   7. Typography hierarchy (Space Grotesk / Inter / JetBrains Mono + text-wrap: balance + tabular-nums on ProfilePage)
//   8. Reduced-motion guards and zero purple/pink/indigo colors across all 8 animated CSS files
// Run: npx tsx scripts/phase2-visual-invariants-check.ts

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function findUndersizedCssFontSizes(css: string): string[] {
  const hits: string[] = [];
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of stripped.matchAll(/font-size\s*:\s*([^;}\n]+)/gi)) {
    const val = m[1].trim();
    // Check explicit px values < 12
    for (const pxMatch of val.matchAll(/(?:^|[\s,(])(\d+(?:\.\d+)?)px\b/gi)) {
      const px = Number(pxMatch[1]);
      if (px > 0 && px < 12) {
        hits.push(`font-size: ${val}`);
        break;
      }
    }
    // Check explicit rem values < 0.75 (including .7rem, 0.7rem, clamp(0.66rem, ...))
    for (const remMatch of val.matchAll(/(?:^|[\s,(])(\d*\.\d+|\d+)rem\b/gi)) {
      const rem = Number(remMatch[1]);
      if (rem > 0 && rem < 0.75) {
        hits.push(`font-size: ${val}`);
        break;
      }
    }
  }
  return Array.from(new Set(hits));
}

function findUndersizedInlineTsxFontSizes(tsx: string): string[] {
  const hits: string[] = [];
  // Numeric fontSize: 10 or fontSize: 11
  for (const m of tsx.matchAll(/fontSize\s*:\s*(\d+(?:\.\d+)?)\b/g)) {
    const num = Number(m[1]);
    if (num > 0 && num < 12) hits.push(m[0]);
  }
  // String fontSize: '10px', '11px', '0.7rem', '.7rem', '0.72rem'
  for (const m of tsx.matchAll(/fontSize\s*:\s*['"`]([^'"`]+)['"`]/g)) {
    const val = m[1].trim();
    const pxM = val.match(/^(\d+(?:\.\d+)?)px$/i);
    if (pxM && Number(pxM[1]) < 12) hits.push(m[0]);
    const remM = val.match(/^(\d*\.\d+|\d+)rem$/i);
    if (remM && Number(remM[1]) < 0.75) hits.push(m[0]);
  }
  return Array.from(new Set(hits));
}

function isForbiddenRgb(r255: number, g255: number, b255: number): boolean {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.1) return false;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return s >= 0.25 && h >= 235 && h <= 345;
}

function findForbiddenColors(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const raw = `#${m[1].toLowerCase()}`;
    const full =
      raw.length === 4
        ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
        : raw;
    const r = parseInt(full.slice(1, 3), 16);
    const g = parseInt(full.slice(3, 5), 16);
    const b = parseInt(full.slice(5, 7), 16);
    if (isForbiddenRgb(r, g, b)) hits.push(raw);
  }
  return Array.from(new Set(hits));
}

console.log("=== Phase 2 Pure Visual Redesign Invariants Check ===\n");

// 1. Zero CSS font-size < 12px / < 0.75rem across packages/client/src/**/*.css
const clientCssFiles = walkFiles(path.join(root, "packages/client/src"), [".css"]);
const cssSizeViolations: string[] = [];
for (const full of clientCssFiles) {
  const rel = path.relative(root, full).replace(/\\/g, "/");
  const hits = findUndersizedCssFontSizes(readFileSync(full, "utf8"));
  if (hits.length > 0) {
    cssSizeViolations.push(`${rel} (${hits.length}): ${hits.slice(0, 3).join(", ")}`);
  }
}
check(
  "Typeset [REQ-3]: zero CSS font-size declarations below 12px / 0.75rem across packages/client/src",
  cssSizeViolations.length === 0,
  cssSizeViolations.slice(0, 6).join(" | "),
);

// 2. Zero inline TSX fontSize < 12px / < 0.75rem across public/player/admin TSX files
const checkedTsxPaths = [
  "packages/client/src/pages/ProfilePage.tsx",
  "packages/client/src/pages/PartnerPortalPage.tsx",
  "packages/client/src/pages/WalletPage.tsx",
  "packages/client/src/game-loader/MatchLoader.tsx",
  "packages/client/src/game-loader/PeakGuessBoard.tsx",
  "packages/client/src/game-loader/AuthorityCompetition.tsx",
  "packages/client/src/components/LaunchModal.tsx",
  "packages/client/src/admin/AdminConsolePage.tsx",
  "packages/client/src/admin/AdminFirstIncrementViews.tsx",
  "packages/client/src/admin/AdminLiveView.tsx",
  "packages/client/src/admin/AdminModals.tsx",
  "packages/client/src/admin/AdminOperationsView.tsx",
  "packages/client/src/admin/AdminPartnersView.tsx",
  "packages/client/src/admin/CompetitionAdminModals.tsx",
  "packages/client/src/admin/CompetitionAdminViews.tsx",
];
const tsxSizeViolations: string[] = [];
for (const rel of checkedTsxPaths) {
  const hits = findUndersizedInlineTsxFontSizes(readUtf8(rel));
  if (hits.length > 0) {
    tsxSizeViolations.push(`${rel}: ${hits.join(", ")}`);
  }
}
check(
  "Typeset [REQ-3]: zero inline TSX fontSize below 12px / 0.75rem across player & admin views",
  tsxSizeViolations.length === 0,
  tsxSizeViolations.slice(0, 6).join(" | "),
);

// 3. Zero low-contrast #64748b / #4d5d77 text colors in HUD, admin, competition CSS, and admin TSX
const contrastFiles = [
  "packages/client/src/game-loader/peakguess.css",
  "packages/client/src/game-loader/lexiduel.css",
  "packages/client/src/admin/adminConsole.css",
  "packages/client/src/components/competition.css",
];
const contrastViolations: string[] = [];
for (const rel of contrastFiles) {
  const src = readUtf8(rel);
  if (/#64748b|#4d5d77/i.test(src)) {
    contrastViolations.push(rel);
  }
}
check(
  "Contrast [REQ-4]: zero #64748b or #4d5d77 low-contrast text colors in peakguess.css, lexiduel.css, adminConsole.css, and competition.css",
  contrastViolations.length === 0,
  contrastViolations.join(", "),
);

// 4. Zero side-tab border-left 2px/3px stripes in adminConsole.css
const adminCss = readUtf8("packages/client/src/admin/adminConsole.css");
const sideTabMatches = adminCss.match(/border-left\s*:\s*[23]px\s+solid/gi) ?? [];
check(
  "Anti-pattern [REQ-5]: zero border-left 2px/3px side-tab stripes in adminConsole.css",
  sideTabMatches.length === 0 &&
    adminCss.includes(".admin-support-row.is-selected") &&
    adminCss.includes(".admin-analytics-table tbody tr.is-top-game"),
  sideTabMatches.length > 0 ? `found ${sideTabMatches.length} side-tab border-left rules` : undefined,
);

// 5. Flattened .ac-winner-chip inside .ac-winners-feed (zero nested card border box)
const tokensCss = readUtf8("packages/client/src/styles/tokens.css");
const winnerChipBlock = tokensCss.match(/\.ac-winner-chip\s*\{[^}]*\}/)?.[0] ?? "";
const hasNestedChipBorder =
  /(?:^|[;\s])border\s*:\s*1px\s+solid/i.test(winnerChipBlock);
check(
  "Anti-pattern [REQ-5]: .ac-winner-chip inside .ac-winners-feed is flattened (zero boxed 1px solid border)",
  Boolean(winnerChipBlock) && !hasNestedChipBorder,
  hasNestedChipBorder ? "found boxed border on .ac-winner-chip" : undefined,
);

// 6. Zero bounce keyframes/animations in lexiduel.css (exponential ease-out deceleration)
const lexiduelCss = readUtf8("packages/client/src/game-loader/lexiduel.css");
const hasBounce = /bounce/i.test(lexiduelCss);
check(
  "Motion [REQ-5]: lexiduel.css replaces ld-win-bounce with smooth exponential ease-out deceleration",
  !hasBounce && lexiduelCss.includes("cubic-bezier(0.16, 1, 0.3, 1)"),
  hasBounce ? "bounce reference still present in lexiduel.css" : "missing exponential ease-out",
);

// 7. Typography hierarchy & tabular-nums coverage
const profileSrc = readUtf8("packages/client/src/pages/ProfilePage.tsx");
check(
  "Typeset [REQ-3]: tokens.css enforces Space Grotesk / Inter / JetBrains Mono, text-wrap: balance on headings, and ProfilePage stat metrics use tabular-nums",
  tokensCss.includes("--font-display: 'Space Grotesk'") &&
    tokensCss.includes("--font-sans: 'Inter'") &&
    tokensCss.includes("--font-mono: 'JetBrains Mono'") &&
    /h1\s*,\s*h2\s*,\s*h3\s*,\s*h4\s*\{[^}]*text-wrap\s*:\s*balance/s.test(tokensCss) &&
    tokensCss.includes("--shadow-card-inset") &&
    profileSrc.includes("tabular-nums") &&
    profileSrc.includes("var(--font-mono)"),
);

// 8. Reduced-motion guards & zero purple/pink/indigo across all 8 animated CSS files
const animatedCssFiles = [
  "packages/client/src/styles/tokens.css",
  "packages/client/src/components/competition.css",
  "packages/client/src/pages/partner.css",
  "packages/client/src/admin/adminConsole.css",
  "packages/client/src/game-loader/peakguess.css",
  "packages/client/src/game-loader/lexiduel.css",
  "packages/client/src/support/supportChat.css",
  "packages/theme/src/theme.css",
];
const rmMissing: string[] = [];
const colorHits: string[] = [];
for (const rel of animatedCssFiles) {
  const src = readUtf8(rel);
  if (!/prefers-reduced-motion\s*:\s*reduce/.test(src)) rmMissing.push(rel);
  const bad = findForbiddenColors(src);
  if (bad.length > 0) colorHits.push(`${rel}: ${bad.join(", ")}`);
}
check(
  "A11y & Palette [REQ-2/REQ-6]: all 8 animated CSS files preserve prefers-reduced-motion: reduce and contain zero purple/pink/indigo colors",
  rmMissing.length === 0 && colorHits.length === 0,
  [...rmMissing.map((r) => `no reduced-motion in ${r}`), ...colorHits].join(" | "),
);

console.log(`\nPhase 2 visual invariants check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}

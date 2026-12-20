// Read-only brand invariant check: enforces complete Derasarium (derasarium.com)
// brand identity across tracked files, workspace packages, icons/PNGs, SEO/CSP,
// and server defaults while keeping historical migrations 0000-0023 untouched.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expectedMigrations } from "../packages/server/src/config/migrationIdentity";
import { STAGING_CLIENT_ORIGIN } from "../packages/server/src/config/deploymentIdentity";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEGACY_BRAND_RE = new RegExp(["fug", "luck"].join(""), "i");
const LEGACY_SCOPE = `@${["fug", "luck"].join("")}/`;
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

function isHistoricalMigrationFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized === "packages/server/drizzle/meta/_journal.json") return true;
  const match = normalized.match(/^packages\/server\/drizzle\/(\d{4})_[^/]+\.sql$/);
  if (!match) return false;
  const seq = Number(match[1]);
  return seq >= 0 && seq <= 23;
}

function isBinaryAsset(relPath: string): boolean {
  return /\.(?:png|jpe?g|ico|webp|gif|woff2?|ttf|otf|mp4|webm|pdf|zip)$/i.test(relPath);
}

function isPurpleOrPinkHex(hex: string): boolean {
  const clean = hex.replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return false;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  // Purple/violet/magenta/pink hue band (250deg..345deg) with noticeable saturation
  return s >= 0.25 && h >= 250 && h <= 345;
}

console.log("=== Derasarium Brand Invariant Check ===\n");

// 1. Zero legacy brand occurrences across all git-tracked files (excluding 0000-0023 migrations & _journal.json)
const trackedFiles = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
  .split(/\r?\n/)
  .map((f) => f.trim())
  .filter(Boolean);

const legacyHits: string[] = [];
for (const relPath of trackedFiles) {
  if (isHistoricalMigrationFile(relPath) || isBinaryAsset(relPath)) continue;
  const fullPath = path.join(root, relPath);
  if (!existsSync(fullPath)) continue;
  const content = readFileSync(fullPath, "utf8");
  if (LEGACY_BRAND_RE.test(content)) {
    legacyHits.push(relPath);
  }
}
check(
  "Zero case-insensitive legacy brand matches in git-tracked files outside historical migrations 0000-0023",
  legacyHits.length === 0,
  legacyHits.length > 0
    ? `${legacyHits.length} file(s): ${legacyHits.slice(0, 12).join(", ")}${legacyHits.length > 12 ? ", ..." : ""}`
    : undefined,
);

// 2. All 6 package.json files declare derasarium / @derasarium/* names with zero legacy scope dependencies
const expectedPackages: Array<[string, string]> = [
  ["package.json", "derasarium"],
  ["packages/shared/package.json", "@derasarium/shared"],
  ["packages/server/package.json", "@derasarium/server"],
  ["packages/client/package.json", "@derasarium/client"],
  ["packages/theme/package.json", "@derasarium/theme"],
  ["games/package.json", "@derasarium/games"],
];
const pkgIssues: string[] = [];
for (const [pkgPath, expectedName] of expectedPackages) {
  const raw = readUtf8(pkgPath);
  const parsed = JSON.parse(raw) as { name?: string };
  if (parsed.name !== expectedName) {
    pkgIssues.push(`${pkgPath} name=${parsed.name} (expected ${expectedName})`);
  }
  if (raw.includes(LEGACY_SCOPE) || LEGACY_BRAND_RE.test(raw)) {
    pkgIssues.push(`${pkgPath} still contains legacy brand reference`);
  }
}
check(
  "All 6 workspace package.json files declare derasarium/@derasarium/* and zero legacy dependencies",
  pkgIssues.length === 0,
  pkgIssues.join("; "),
);

// 3. Historical migrations 0000-0023 remain intact with 24 expected migrations
const migrations = expectedMigrations();
const expectedHead = migrations.at(-1)?.tag ?? "";
const missingMigrations = migrations
  .map((m) => `packages/server/drizzle/${m.tag}.sql`)
  .filter((p) => !existsSync(path.join(root, p)));
check(
  "Historical migrations 0000-0023 remain intact (count=24, head=0023_partner_referrals_and_commissions)",
  migrations.length === 24 &&
    expectedHead === "0023_partner_referrals_and_commissions" &&
    missingMigrations.length === 0,
  `count=${migrations.length}, head=${expectedHead}, missing=${missingMigrations.length}`,
);

// 4. Client HTML inline script CSP SHA-256 hash, SEO, manifests, and dark-arena favicon.svg
const indexHtml = readUtf8("packages/client/index.html");
const vercelJsonRaw = readUtf8("packages/client/vercel.json");
const inlineScriptMatch = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
const expectedScriptHash = inlineScriptMatch
  ? `'sha256-${createHash("sha256").update(inlineScriptMatch[1], "utf8").digest("base64")}'`
  : "";
check(
  "packages/client/index.html inline robots script uses derasarium.com and matches vercel.json CSP SHA-256 hash",
  Boolean(inlineScriptMatch) &&
    inlineScriptMatch![1].includes("'derasarium.com'") &&
    inlineScriptMatch![1].includes("'www.derasarium.com'") &&
    vercelJsonRaw.includes(expectedScriptHash),
  `computed=${expectedScriptHash}`,
);

const robotsTxt = readUtf8("packages/client/public/robots.txt");
const sitemapXml = readUtf8("packages/client/public/sitemap.xml");
const seoTs = readUtf8("packages/client/src/lib/seo.ts");
const manifest1 = JSON.parse(readUtf8("packages/client/public/manifest.webmanifest")) as {
  name?: string;
  short_name?: string;
};
const manifest2 = JSON.parse(readUtf8("packages/client/public/site.webmanifest")) as {
  name?: string;
  short_name?: string;
};
check(
  "Client SEO, vercel.json, robots.txt, sitemap.xml, and webmanifests all target Derasarium / derasarium.com",
  indexHtml.includes("https://derasarium.com/") &&
    vercelJsonRaw.includes("https://api-staging.derasarium.com") &&
    vercelJsonRaw.includes("wss://api-staging.derasarium.com") &&
    vercelJsonRaw.includes("^staging\\\\.derasarium\\\\.com$") &&
    robotsTxt.includes("Sitemap: https://derasarium.com/sitemap.xml") &&
    sitemapXml.includes("https://derasarium.com/") &&
    !LEGACY_BRAND_RE.test(sitemapXml) &&
    seoTs.includes("https://derasarium.com") &&
    seoTs.includes("Derasarium") &&
    manifest1.name === "Derasarium" &&
    manifest1.short_name === "Derasarium" &&
    manifest2.name === "Derasarium" &&
    manifest2.short_name === "Derasarium",
);

const faviconSvg = readUtf8("packages/client/public/favicon.svg");
const svgHexColors = [...faviconSvg.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)].map(
  (m) => `#${m[1]}`,
);
const forbiddenSvgColors = svgHexColors.filter(isPurpleOrPinkHex);
check(
  "packages/client/public/favicon.svg uses dark-arena obsidian/emerald/gold palette with zero purple/pink hex colors",
  forbiddenSvgColors.length === 0 &&
    faviconSvg.includes("#070a10") &&
    (faviconSvg.includes("#10b981") || faviconSvg.includes("#34d399")),
  forbiddenSvgColors.length > 0 ? `forbidden colors: ${forbiddenSvgColors.join(", ")}` : undefined,
);

// 5. All 6 client PNG assets begin with genuine PNG magic bytes
const pngFiles = [
  "packages/client/public/favicon-16x16.png",
  "packages/client/public/favicon-32x32.png",
  "packages/client/public/apple-touch-icon.png",
  "packages/client/public/icon-192.png",
  "packages/client/public/icon-512.png",
  "packages/client/public/og-image.png",
];
const badPngs: string[] = [];
for (const rel of pngFiles) {
  const full = path.join(root, rel);
  if (!existsSync(full)) {
    badPngs.push(`${rel} (missing)`);
    continue;
  }
  const head = readFileSync(full).subarray(0, 8);
  if (!head.equals(PNG_SIGNATURE)) {
    badPngs.push(`${rel} (magic=${head.toString("hex")})`);
  }
}
check(
  "All 6 client PNG assets exist and start with valid PNG signature bytes (89 50 4E 47 0D 0A 1A 0A)",
  badPngs.length === 0,
  badPngs.join("; "),
);

// 6. Server JWT, CORS, deployment identity, email sender, and root API metadata
const jwtSrc = readUtf8("packages/server/src/auth/jwt.ts");
const corsSrc = readUtf8("packages/server/src/config/cors.ts");
const emailSrc = readUtf8("packages/server/src/email/emailService.ts");
const serverIndexSrc = readUtf8("packages/server/src/index.ts");

check(
  "Server JWT issuer/audience uses derasarium: prefix",
  jwtSrc.includes("`derasarium:${") && !LEGACY_BRAND_RE.test(jwtSrc),
);
check(
  "Server CORS fallback origins target https://derasarium.com, www.derasarium.com, and staging.derasarium.com",
  corsSrc.includes("https://derasarium.com") &&
    corsSrc.includes("https://www.derasarium.com") &&
    corsSrc.includes("https://staging.derasarium.com") &&
    !LEGACY_BRAND_RE.test(corsSrc),
);
check(
  "Server STAGING_CLIENT_ORIGIN equals https://staging.derasarium.com",
  STAGING_CLIENT_ORIGIN === "https://staging.derasarium.com",
  `actual=${STAGING_CLIENT_ORIGIN}`,
);
check(
  "Server default email sender is Derasarium <noreply@derasarium.com> and root API reports Derasarium API Server",
  emailSrc.includes("Derasarium <noreply@derasarium.com>") &&
    !LEGACY_BRAND_RE.test(emailSrc) &&
    serverIndexSrc.includes("Derasarium API Server") &&
    !LEGACY_BRAND_RE.test(serverIndexSrc),
);

console.log(`\nBrand invariant check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}

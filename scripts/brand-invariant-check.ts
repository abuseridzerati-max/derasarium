// Read-only brand invariant check: enforces complete Derasarium (derasarium.com)
// brand identity across tracked files, workspace packages, icons/PNGs, SEO/CSP,
// and server defaults while keeping historical migrations 0000-0023 untouched.
import { completedMatch, dailyGame, localDay, progressPrefix, readProgress, recordFinish } from "../packages/client/src/lib/playerProgress";
import { type MatchResolvedPayload, POLICY_NAV_ITEMS, GAME_MANIFESTS } from "@derasarium/shared";
import { formatGameDuration, LIBRARY_CATEGORIES, selectLibraryGames } from "../packages/client/src/lib/library";
import { parseShelf, shelfKey, subscribeShelf, updateShelf } from "../packages/client/src/lib/arcadeShelf";
import { featuredBracket, type HomeCatalog } from "../packages/client/src/lib/featuredBracket";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
  if (d < 0.1) return false;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  // Purple/violet/indigo/magenta/pink hue band (235deg..345deg) with noticeable saturation
  return s >= 0.25 && h >= 235 && h <= 345;
}

function isPurpleOrPinkHex(hex: string): boolean {
  const clean = hex.replace(/^#/, "").toLowerCase();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (full.length !== 6) return false;
  if (BANNED_TINT_HEXES.has(`#${full}`)) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return isForbiddenRgb(r, g, b);
}

function walkColorFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        out.push(...walkColorFiles(full));
      }
    } else if (/\.(?:ts|tsx|css)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function findForbiddenColors(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    const raw = `#${m[1]}`;
    if (isPurpleOrPinkHex(raw)) hits.push(raw);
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
const facets = JSON.parse(readUtf8("packages/client/src/components/brand-mark.json")) as Array<{ d: string; fill: string }>;
check(
  "Header and browser icon use the same vector master",
  facets.length > 0 && facets.every(({ d, fill }) => faviconSvg.includes(`fill="${fill}" d="${d}"`)) &&
    readUtf8("packages/client/src/components/icons.tsx").includes("./brand-mark.json"),
);
check(
  "Sharing metadata identifies the wide card with accessible text on both networks",
  indexHtml.includes('name="twitter:card" content="summary_large_image"') &&
    ["og:image", "twitter:image"].every((name) =>
      indexHtml.includes(`"${name}" content="https://derasarium.com/og-image.png"`) &&
      indexHtml.includes(`"${name}:alt" content="Derasarium`)),
);
const nav = readFileSync(path.join(root, "packages/client/src/components/Navbar.tsx"), "utf8");
check("Brand is the home control with no extra game or guide menu",
  nav.includes('aria-label="Derasarium Home"') && nav.includes("onNavigateHome()") &&
  !/GamepadIcon|arena-games|how-it-works|ac-primary-navigation|ac-nav__destinations/.test(nav));
const explore = POLICY_NAV_ITEMS.filter(item => item.category !== "LEGAL");
check("How it works leads Explore and support exactly once",
  explore[0]?.path === "/how-it-works" && explore.filter(item => item.path === "/how-it-works").length === 1);
const master = JSON.parse(readFileSync(path.join(root, "packages/client/src/components/brand-mark.json"), "utf8")) as Array<{ d: string; fill: string }>;
check("Favicon contains every facet of the shared mark", master.length > 0 &&
  master.every(({ d, fill }) => faviconSvg.includes(`<path fill="${fill}" d="${d}"/>`)));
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

// 5. All 6 client PNG assets begin with genuine PNG magic bytes and exact IHDR dimensions
const expectedPngFiles: Array<[string, number, number]> = [
  ["packages/client/public/favicon-16x16.png", 16, 16],
  ["packages/client/public/favicon-32x32.png", 32, 32],
  ["packages/client/public/apple-touch-icon.png", 180, 180],
  ["packages/client/public/icon-192.png", 192, 192],
  ["packages/client/public/icon-512.png", 512, 512],
  ["packages/client/public/og-image.png", 1200, 630],
];
const badPngs: string[] = [];
for (const [rel, expW, expH] of expectedPngFiles) {
  const full = path.join(root, rel);
  if (!existsSync(full)) {
    badPngs.push(`${rel} (missing)`);
    continue;
  }
  const buf = readFileSync(full);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    badPngs.push(`${rel} (invalid signature)`);
    continue;
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== expW || h !== expH) {
    badPngs.push(`${rel} (${w}x${h}, expected ${expW}x${expH})`);
  }
}
check(
  "All 6 client PNG assets exist with valid PNG signature bytes and exact IHDR dimensions",
  badPngs.length === 0,
  badPngs.join("; "),
);

// 5b. Zero purple/pink/indigo/lavender colors across theme and client sources
const colorAuditFiles = [
  ...walkColorFiles(path.join(root, "packages/theme/src")),
  ...walkColorFiles(path.join(root, "packages/client/src")),
  path.join(root, "packages/client/public/favicon.svg"),
];
const colorViolations: string[] = [];
for (const full of colorAuditFiles) {
  const hits = findForbiddenColors(readFileSync(full, "utf8"));
  if (hits.length > 0) {
    colorViolations.push(`${path.relative(root, full).replace(/\\/g, "/")}: ${hits.join(", ")}`);
  }
}
check(
  "Zero purple/pink/indigo/lavender hex or rgb() values across packages/theme/src, packages/client/src, and favicon.svg",
  colorViolations.length === 0,
  colorViolations.slice(0, 8).join(" | "),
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

// The arcade should expose each registered game once, including with saved browser data.
const gameIds = GAME_MANIFESTS.map(game => game.id);
const grouped = LIBRARY_CATEGORIES.flatMap(({ id }) => selectLibraryGames(GAME_MANIFESTS, { category: id }));
check("Every game has one library category", grouped.length === gameIds.length && new Set(grouped.map(g => g.id)).size === gameIds.length);
check("Football search finds Penalty Clash", selectLibraryGames(GAME_MANIFESTS, { query: "FOOTBALL" })[0]?.id === "penalty-clash");
check("Spelled-out Connect Four search", selectLibraryGames(GAME_MANIFESTS, { query: "connect-four" })[0]?.id === "connect-4");
check("Category and search combine", !selectLibraryGames(GAME_MANIFESTS, { category: "board", query: "football" }).length);
check("Precise short and mixed durations", formatGameDuration(45) === "45 sec" && formatGameDuration(90) === "1 min 30 sec");
check("Separate guest and player storage", new Set([shelfKey(), shelfKey("guest"), shelfKey("other")]).size === 3);
check("Corrupt preferences recover", !parseShelf("{").favorites.length && !parseShelf("null").recent.length);
const saved = parseShelf(JSON.stringify({ favorites: [gameIds[0], gameIds[0], "unknown", 42], recent: [...gameIds].reverse() }));
check("Unique registered favorites", saved.favorites.length === 1 && selectLibraryGames(GAME_MANIFESTS, { ...saved, category: "favorites" })[0]?.id === gameIds[0]);
check("Six most recent games in play order", saved.recent.length === 6 && selectLibraryGames(GAME_MANIFESTS, { ...saved, category: "recent" }).every((g, i) => g.id === saved.recent[i]));
// Reproduce the child effect subscribing before the pending play is saved.
// Use isolated storage so this read-only check never touches a real profile.
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
try {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
  const player = shelfKey("delayed-session");
  const renders: string[][] = [];
  const stop = subscribeShelf(player, data => renders.push(data.recent));
  updateShelf(player, "played", gameIds[1]);
  check("Pending solo play updates Replay and Recent without remount", renders[0]?.length === 0 && renders[1]?.[0] === gameIds[1]);
  updateShelf(shelfKey(), "played", gameIds[0]);
  check("Guest writes do not refresh the player shelf", renders.length === 2);
  stop();
  updateShelf(player, "played", gameIds[2]);
  check("Unmounted home stops receiving updates", renders.length === 2);
  const remounted: string[][] = [];
  const unsubscribe = subscribeShelf(player, data => remounted.push(data.recent));
  check("A write before subscription also appears newest first", remounted[0]?.join() === [gameIds[2], gameIds[1]].join());
  unsubscribe();

  const monday = localDay(new Date(2026, 11, 21, 23, 59));
  check("Local midnight advances the challenge", localDay(new Date(2026, 11, 22)) === monday + 1);
  check("Calendar days survive clock changes", localDay(new Date(2026, 2, 9)) - localDay(new Date(2026, 2, 8)) === 1);
  const rotation = GAME_MANIFESTS.filter(game => game.modes.includes("practice"));
  check("Each practice game gets a day", new Set(rotation.map((_, i) => dailyGame(monday + i).id)).size === rotation.length);
  const daily = dailyGame(monday).id;
  storage.set(progressPrefix(player) + daily, "bad");
  check("Malformed progress is empty", readProgress(player, monday).streak === 0);
  check("Unknown games ignored", !recordFinish(player, "unknown", monday) && !readProgress(player, monday).streak);
  check("First non-challenge finish", !!recordFinish(player, dailyGame(monday + 1).id, monday)?.includes("First finish") && !readProgress(player, monday).dailyDone);
  check("Challenge feedback once", !!recordFinish(player, daily, monday)?.includes("Daily challenge complete") && recordFinish(player, daily, monday) === undefined);
  check("One active day for multiple games", readProgress(player, monday).week.join() === "true,false,false,false,false,false,false");
  check("Guest and other accounts isolated", [shelfKey(), shelfKey("other")].every(key => !readProgress(key, monday).streak));
  check("Tomorrow keeps streak but resets daily", !readProgress(player, monday + 1).dailyDone && readProgress(player, monday + 1).streak === 1);
  recordFinish(player, dailyGame(monday + 1).id, monday + 1);
  check("Three distinct days reach goal", !!recordFinish(player, dailyGame(monday + 2).id, monday + 2)?.includes("Weekly goal reached"));
  for (let i = 3; i < 7; i++) recordFinish(player, dailyGame(monday + i).id, monday + i);
  const nextWeek = readProgress(player, monday + 7);
  check("Monday resets goal independently", !nextWeek.week.some(Boolean) && nextWeek.streak === 7);
  check("Five milestones earned", nextWeek.achievements.filter(a => a.value === a.target).length === 5);
  check("Missing a day retains best", !readProgress(player, monday + 8).streak && readProgress(player, monday + 8).bestStreak === 7);
  check("Future finishes excluded", readProgress(player, monday).bestStreak === 1);
  const match = (outcome: string, reason: string, status = "completed") =>
    completedMatch({ outcome, you: { reason, status } } as MatchResolvedPayload);
  check("Completed losses count", match("loss", "collision") && match("win", "resignation"));
  check("Void and abandoned games excluded", !match("void", "collision") && !match("loss", "collision", "forfeited") &&
    ["quit", "backgrounded", "disconnect", "resignation", "forfeit"].every(reason => !match("loss", reason)));
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  recordFinish(shelfKey(), daily, monday);
  const temporary = readProgress(shelfKey(), monday);
  check("Blocked storage retains progress in memory", temporary.temporary && temporary.dailyDone && !readProgress(player, monday).dailyDone);
} finally {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
}

const catalog: HomeCatalog = {
  playerMode: "coins", joiningAvailable: true,
  templates: [{ id: "bracket", currency: "COINS", gameId: gameIds[0], enabled: true }],
  rooms: [{ templateId: "bracket", currency: "COINS", currentParticipants: 2, participantCapacity: 4, status: "PENDING_ENTRANTS", viewerJoined: false }],
};
check("Feature a real open Coins bracket", featuredBracket(catalog)?.game.id === gameIds[0]);
check("Hide unavailable competition modes", !featuredBracket({ ...catalog, joiningAvailable: false }) && !featuredBracket({ ...catalog, playerMode: "sandbox" }));
check("Hide empty, full and overfilled brackets", [0, 4, 5].every(currentParticipants => !featuredBracket({ ...catalog, rooms: [{ ...catalog.rooms[0], currentParticipants }] })));
check("Hide joined brackets", !featuredBracket({ ...catalog, rooms: [{ ...catalog.rooms[0], viewerJoined: true }] }));
check("Hide missing and disabled templates", !featuredBracket({ ...catalog, templates: [] }) && !featuredBracket({ ...catalog, templates: [{ ...catalog.templates[0], enabled: false }] }));

console.log(`\nBrand invariant check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}

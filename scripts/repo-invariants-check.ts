// Read-only repository invariants check: verifies doc-to-code parity, no broken
// doc file paths, AGENTS.md bloat cap, engine test-coverage completeness, Vite
// IPv4 binding, and key client/wallet boundaries without touching any database.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  COIN_STAKE_PRESETS,
  GAME_MANIFESTS,
  SIGNUP_COIN_GRANT,
} from "@derasarium/shared";
import { expectedMigrations } from "../packages/server/src/config/migrationIdentity";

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

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        out.push(...walkSourceFiles(full));
      }
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

console.log("=== Repository Invariants & Doc-Parity Check ===\n");

// 1. AGENTS.md size cap and no stock client template README
const agentsPath = path.join(root, "AGENTS.md");
const agentsContent = readUtf8("AGENTS.md");
const agentsBytes = statSync(agentsPath).size;
const agentsLines = agentsContent.split(/\r?\n/).length;
check(
  "AGENTS.md stays concise (<= 60 lines and <= 3500 bytes)",
  agentsLines <= 60 && agentsBytes <= 3500,
  `actual: ${agentsLines} lines, ${agentsBytes} bytes`,
);
check(
  "Stock Vite template packages/client/README.md is removed",
  !existsSync(path.join(root, "packages/client/README.md")),
);

// 2. Broken backticked repo paths in tracked agent/engineering docs
const auditedDocs = [
  "AGENTS.md",
  "README.md",
  "docs/ARCHITECTURE.md",
  "docs/ADDING_A_GAME.md",
  "docs/DEPLOYMENT.md",
  "docs/DECISION_RULE_MARCH_1.md",
  "docs/LEGAL_REVIEW_REQUIRED.md",
];

const repoPathRe = /`((?:packages|games|scripts|docs)\/[A-Za-z0-9._/*${}<>-]+|AGENTS\.md|README\.md|render\.yaml|package\.json)`/g;
const brokenRefs: string[] = [];
for (const doc of auditedDocs) {
  const text = readUtf8(doc);
  for (const match of text.matchAll(repoPathRe)) {
    const raw = match[1];
    // Skip glob patterns, template placeholders, and gitignored local .env files
    if (/[*<>{}$]/.test(raw) || raw.includes("...")) continue;
    if (/(?:^|\/)\.env(?:\.local)?$/.test(raw)) continue;
    const normalized = raw.replace(/#.*$/, "").replace(/\/+$/, "");
    if (!existsSync(path.join(root, normalized))) {
      brokenRefs.push(`${doc}: \`${raw}\``);
    }
  }
}
check(
  "All backticked repository paths in tracked docs exist on disk",
  brokenRefs.length === 0,
  brokenRefs.join("; "),
);

// 3. Banned stale / phantom doc references
const staleDocs = auditedDocs.filter((d) => d !== "docs/LEGAL_REVIEW_REQUIRED.md");
const staleTokens = [
  "PROGRESS.md",
  "GAMES.md",
  "scoreValidator",
  "replayAdapters",
  "RunnerEngine",
  "DashEngine",
  "lib/supabase.ts",
  "arcadeclash.com",
  "neon-runner",
  "pixel-ninja-dash",
  "speed-trivia",
  "tf-sprint",
  "DIAMONDS_RAKE_PERCENT",
];
const staleHits: string[] = [];
for (const doc of staleDocs) {
  const text = readUtf8(doc);
  for (const token of staleTokens) {
    if (text.includes(token)) {
      staleHits.push(`${doc} -> ${token}`);
    }
  }
}
check(
  "Tracked engineering docs contain no deleted/stale file or engine references",
  staleHits.length === 0,
  staleHits.join("; "),
);

// 4. Doc-to-code parity (migrations & game catalog)
const migrations = expectedMigrations();
const expectedHead = migrations.at(-1)?.tag ?? "";
const deploymentDoc = readUtf8("docs/DEPLOYMENT.md");
check(
  `docs/DEPLOYMENT.md matches migration count (${migrations.length}) and head (${expectedHead})`,
  deploymentDoc.includes(String(migrations.length)) && deploymentDoc.includes(expectedHead),
);

const readmeDoc = readUtf8("README.md");
const archDoc = readUtf8("docs/ARCHITECTURE.md");
const manifestCount = GAME_MANIFESTS.length;
check(
  `README.md and docs/ARCHITECTURE.md match GAME_MANIFESTS count (${manifestCount})`,
  readmeDoc.includes(`${manifestCount}`) &&
    archDoc.includes(`${manifestCount}`) &&
    archDoc.includes("packages/shared/src/games/registry.ts"),
);

// 5. Game exports & canvas engine test-coverage completeness
const gamesPkg = JSON.parse(readUtf8("games/package.json")) as {
  exports?: Record<string, unknown>;
};
const gameExports = gamesPkg.exports ?? {};
const missingManifestExports = GAME_MANIFESTS.map((m) => m.id).filter(
  (id) => !(`./${id}` in gameExports),
);
check(
  "Every GAME_MANIFESTS entry is exported from games/package.json",
  missingManifestExports.length === 0,
  missingManifestExports.join(", "),
);

const engineGameIds = readdirSync(path.join(root, "games"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(path.join(root, "games", d.name, "engine.ts")))
  .map((d) => d.name)
  .sort();

const lifecycleCheckSrc = readUtf8("scripts/game-module-lifecycle-check.ts");
const canvasCheckSrc = readUtf8("scripts/canvas-render-check.ts");
const determinismCheckSrc = readUtf8("scripts/determinism-check.ts");

const uncoveredEngines: string[] = [];
for (const id of engineGameIds) {
  if (!GAME_MANIFESTS.some((m) => m.id === id)) uncoveredEngines.push(`${id}:missing-manifest`);
  if (!(`./${id}/engine` in gameExports)) uncoveredEngines.push(`${id}:missing-engine-export`);
  if (!lifecycleCheckSrc.includes(`games/${id}`)) uncoveredEngines.push(`${id}:missing-lifecycle-check`);
  if (!canvasCheckSrc.includes(`games/${id}/engine`)) uncoveredEngines.push(`${id}:missing-canvas-check`);
  if (!determinismCheckSrc.includes(`games/${id}/engine`)) uncoveredEngines.push(`${id}:missing-determinism-check`);
}
check(
  `All ${engineGameIds.length} canvas engine games are exported and exercised by lifecycle/canvas/determinism checks`,
  uncoveredEngines.length === 0,
  uncoveredEngines.join(", "),
);

// 6. Vite IPv4 dev-server binding
const viteConfigSrc = readUtf8("packages/client/vite.config.ts");
check(
  "packages/client/vite.config.ts binds IPv4/all hosts via server.host = true",
  /server\s*:\s*\{[\s\S]*?\bhost\s*:\s*true\b/.test(viteConfigSrc),
);

// 7. Client architectural invariants
const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
const navLeftMatch = navbarSrc.match(/className="ac-nav__left"[\s\S]*?<\/div>/);
check(
  "Navbar left side stays clean (brand logo only; no standalone Home, Leaderboards, Friends, or Invites buttons)",
  Boolean(navLeftMatch) &&
    !navbarSrc.includes("ac-nav__links") &&
    !/navigation\.home|navigation\.friends|navigation\.invites|leaderboards\.title|\bLeaderboards\b|\bFriends\b|\bInvites\b/.test(
      navLeftMatch![0],
    ),
);

const matchLoaderSrc = readUtf8("packages/client/src/game-loader/MatchLoader.tsx");
check(
  "MatchLoader rehydrates balances via refreshUser() on match resolution",
  matchLoaderSrc.includes("void refreshUser()"),
);

const clientSourceFiles = walkSourceFiles(path.join(root, "packages/client/src"));
const supabaseImports = clientSourceFiles
  .filter((file) => /@supabase|lib\/supabase/.test(readFileSync(file, "utf8")))
  .map((file) => path.relative(root, file));
check(
  "Client source contains zero Supabase client imports (HttpOnly cookie session only)",
  supabaseImports.length === 0,
  supabaseImports.join(", "),
);

const oxlintConfig = JSON.parse(readUtf8("packages/client/.oxlintrc.json")) as {
  rules?: Record<string, unknown>;
};
check(
  "Client .oxlintrc.json enforces no-restricted-imports against @supabase",
  JSON.stringify(oxlintConfig.rules ?? {}).includes("@supabase"),
);

// 8. Wallet / currency / guest wager read-only invariants
check("SIGNUP_COIN_GRANT equals 1000", SIGNUP_COIN_GRANT === 1000);
check(
  "COIN_STAKE_PRESETS is non-empty, non-negative integers, sorted ascending",
  COIN_STAKE_PRESETS.length > 0 &&
    COIN_STAKE_PRESETS.every(
      (n, i) => Number.isInteger(n) && n >= 0 && (i === 0 || n > COIN_STAKE_PRESETS[i - 1]),
    ),
);

const ledgerSrc = readUtf8("packages/server/src/wallet/ledger.ts");
check(
  "packages/server/src/wallet/ledger.ts keeps COINS_RAKE_PERCENT = 0",
  /export const COINS_RAKE_PERCENT\s*=\s*0\s*;/.test(ledgerSrc),
);

const queueSrc = readUtf8("packages/server/src/matchmaking/queue.ts");
check(
  "packages/server/src/matchmaking/queue.ts enforces guests_cannot_wager guard",
  queueSrc.includes("guests_cannot_wager"),
);

console.log(`\nRepository invariants check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}

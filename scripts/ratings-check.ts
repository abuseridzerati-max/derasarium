import fs from "node:fs";
import path from "node:path";
import {
  GAME_MANIFESTS,
  RATING_DEFAULT,
  RATING_INACTIVITY_C,
  RATING_MAX,
  RATING_MAX_SINGLE_DELTA,
  RATING_MIN,
  RATING_PROVISIONAL_GAMES,
  RATING_PROVISIONAL_RD_THRESHOLD,
  RATING_RD_DEFAULT,
  RATING_RD_MAX,
  RATING_RD_MIN,
  RATING_TIERS,
  RATING_TOURNAMENT_MULTIPLIER,
  computeEffectiveRd,
  computeGlickoPairUpdate,
  expectedScore,
  formatRatingDisplay,
  getRatingTier,
  isProvisionalRating,
  type GlickoPlayerSnapshot,
} from "../packages/shared/src/index";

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

function makeSnapshot(overrides: Partial<GlickoPlayerSnapshot> = {}): GlickoPlayerSnapshot {
  const rating = overrides.rating ?? RATING_DEFAULT;
  return {
    rating,
    ratingDeviation: overrides.ratingDeviation ?? RATING_RD_DEFAULT,
    peakRating: overrides.peakRating ?? rating,
    gamesPlayed: overrides.gamesPlayed ?? 0,
    wins: overrides.wins ?? 0,
    losses: overrides.losses ?? 0,
    draws: overrides.draws ?? 0,
    currentStreak: overrides.currentStreak ?? 0,
    bestStreak: overrides.bestStreak ?? 0,
    lastMatchAt: overrides.lastMatchAt ?? null,
  };
}

console.log("\n=== Behavioral Tests: Per-Game Glicko-1 Rating Engine ===\n");

// 1. Constants & defaults
check(
  "Constants match locked Chess.com-inspired Glicko-1 parameters",
  RATING_DEFAULT === 1200 &&
    RATING_MIN === 100 &&
    RATING_MAX === 3500 &&
    RATING_RD_DEFAULT === 350 &&
    RATING_RD_MIN === 45 &&
    RATING_RD_MAX === 350 &&
    RATING_INACTIVITY_C === 15 &&
    RATING_PROVISIONAL_GAMES === 10 &&
    RATING_PROVISIONAL_RD_THRESHOLD === 110 &&
    RATING_TOURNAMENT_MULTIPLIER === 1.25 &&
    RATING_MAX_SINGLE_DELTA === 200,
);

// 2. Provisional status & display formatting
check(
  "Provisional status is true before 10 games even with low RD, and true when RD >= 110",
  isProvisionalRating(0, 350) === true &&
    isProvisionalRating(9, 60) === true &&
    isProvisionalRating(10, 110) === true &&
    isProvisionalRating(15, 115) === true,
);
check(
  "Provisional status becomes false once gamesPlayed >= 10 and RD < 110",
  isProvisionalRating(10, 109.9) === false && isProvisionalRating(25, 65) === false,
);
check(
  "formatRatingDisplay appends '?' for provisional ratings and omits it for established ratings",
  formatRatingDisplay(1245, true) === "1245?" && formatRatingDisplay(1480, false) === "1480",
);

// 3. Equal-rating symmetry
const equalWin = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1200, ratingDeviation: 200, gamesPlayed: 5 }),
  p2: makeSnapshot({ rating: 1200, ratingDeviation: 200, gamesPlayed: 5 }),
  outcome: "p1_win",
  source: "CASUAL_PVP",
});
check(
  "Equal-rating PvP win/loss produces exact opposite non-zero deltas and updated counters",
  equalWin.p1.ratingDelta > 0 &&
    equalWin.p2.ratingDelta === -equalWin.p1.ratingDelta &&
    equalWin.p1.ratingAfter === equalWin.p1.ratingBefore + equalWin.p1.ratingDelta &&
    equalWin.p2.ratingAfter === equalWin.p2.ratingBefore + equalWin.p2.ratingDelta &&
    equalWin.p1.gamesPlayed === 6 &&
    equalWin.p1.wins === 1 &&
    equalWin.p1.currentStreak === 1 &&
    equalWin.p1.bestStreak === 1 &&
    equalWin.p2.losses === 1 &&
    equalWin.p2.currentStreak === -1,
  `p1Delta=${equalWin.p1.ratingDelta}, p2Delta=${equalWin.p2.ratingDelta}`,
);

// 4. Upset vs favorite scaling
const upsetWin = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1000, ratingDeviation: 120, gamesPlayed: 12 }),
  p2: makeSnapshot({ rating: 1500, ratingDeviation: 120, gamesPlayed: 12 }),
  outcome: "p1_win",
  source: "CASUAL_PVP",
});
const favoriteWin = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1500, ratingDeviation: 120, gamesPlayed: 12 }),
  p2: makeSnapshot({ rating: 1000, ratingDeviation: 120, gamesPlayed: 12 }),
  outcome: "p1_win",
  source: "CASUAL_PVP",
});
check(
  "Upset win (1000 beats 1500) grants strictly larger gain than favorite win (1500 beats 1000)",
  upsetWin.p1.ratingDelta > favoriteWin.p1.ratingDelta && favoriteWin.p1.ratingDelta > 0,
  `upset=${upsetWin.p1.ratingDelta}, favorite=${favoriteWin.p1.ratingDelta}`,
);

// 5. Expected score monotonicity
const expUnderdog = expectedScore(1000, 1500, 100);
const expEqual = expectedScore(1200, 1200, 100);
const expFavorite = expectedScore(1500, 1000, 100);
check(
  "expectedScore is symmetric around 0.5 and monotonic with rating difference",
  Math.abs(expEqual - 0.5) < 1e-9 &&
    expUnderdog > 0 &&
    expUnderdog < 0.5 &&
    expFavorite > 0.5 &&
    expFavorite < 1 &&
    Math.abs(expUnderdog + expFavorite - 1) < 1e-9,
  `underdog=${expUnderdog}, equal=${expEqual}, favorite=${expFavorite}`,
);

// 6. Draw between unequal players
const unequalDraw = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1100, ratingDeviation: 100, gamesPlayed: 15, currentStreak: 3, bestStreak: 3 }),
  p2: makeSnapshot({ rating: 1500, ratingDeviation: 100, gamesPlayed: 15, currentStreak: -2, bestStreak: 4 }),
  outcome: "draw",
  source: "CASUAL_PVP",
});
check(
  "Draw between unequal players raises lower-rated player, lowers higher-rated player, and resets currentStreak",
  unequalDraw.p1.ratingDelta > 0 &&
    unequalDraw.p2.ratingDelta < 0 &&
    unequalDraw.p1.draws === 1 &&
    unequalDraw.p2.draws === 1 &&
    unequalDraw.p1.currentStreak === 0 &&
    unequalDraw.p1.bestStreak === 3 &&
    unequalDraw.p2.currentStreak === 0 &&
    unequalDraw.p2.bestStreak === 4,
  `p1Delta=${unequalDraw.p1.ratingDelta}, p2Delta=${unequalDraw.p2.ratingDelta}`,
);

// 7. Monotonic RD convergence & inactivity decay
let runner = makeSnapshot({ rating: 1200, ratingDeviation: RATING_RD_DEFAULT, gamesPlayed: 0 });
let rdMonotonic = true;
let prevRd = runner.ratingDeviation;
const establishedOpp = makeSnapshot({ rating: 1200, ratingDeviation: 60, gamesPlayed: 30 });
for (let i = 0; i < 12; i++) {
  const step = computeGlickoPairUpdate({
    p1: runner,
    p2: establishedOpp,
    outcome: i % 2 === 0 ? "p1_win" : "p2_win",
    source: "CASUAL_PVP",
  });
  if (!(step.p1.rdAfter < prevRd && step.p1.rdAfter >= RATING_RD_MIN)) {
    rdMonotonic = false;
  }
  prevRd = step.p1.rdAfter;
  runner = {
    rating: step.p1.ratingAfter,
    ratingDeviation: step.p1.rdAfter,
    peakRating: step.p1.peakRating,
    gamesPlayed: step.p1.gamesPlayed,
    wins: step.p1.wins,
    losses: step.p1.losses,
    draws: step.p1.draws,
    currentStreak: step.p1.currentStreak,
    bestStreak: step.p1.bestStreak,
    lastMatchAt: null,
  };
}
check(
  "RD decreases monotonically across repeated games, stays >= 45, and graduates out of provisional status",
  rdMonotonic && runner.ratingDeviation >= RATING_RD_MIN && !isProvisionalRating(runner.gamesPlayed, runner.ratingDeviation),
  `finalRd=${runner.ratingDeviation}, games=${runner.gamesPlayed}`,
);

const rd0 = computeEffectiveRd(80, 0);
const rd30 = computeEffectiveRd(80, 30);
const rd365 = computeEffectiveRd(80, 365);
const rd1000 = computeEffectiveRd(80, 1000);
check(
  "Inactivity RD decay grows with elapsed days and caps cleanly at RATING_RD_MAX (350)",
  rd0 === 80 && rd30 > rd0 && rd30 < RATING_RD_MAX && rd365 <= RATING_RD_MAX && rd1000 === rd365 && rd1000 <= RATING_RD_MAX,
  `rd0=${rd0}, rd30=${rd30}, rd365=${rd365}, rd1000=${rd1000}`,
);

// 8. Tournament 1.25x weighting & single-delta cap
const casualEqual = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1300, ratingDeviation: 140, gamesPlayed: 8 }),
  p2: makeSnapshot({ rating: 1300, ratingDeviation: 140, gamesPlayed: 8 }),
  outcome: "p1_win",
  source: "CASUAL_PVP",
});
const tourneyEqual = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 1300, ratingDeviation: 140, gamesPlayed: 8 }),
  p2: makeSnapshot({ rating: 1300, ratingDeviation: 140, gamesPlayed: 8 }),
  outcome: "p1_win",
  source: "TOURNAMENT",
});
const cappedUpset = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 600, ratingDeviation: 350, gamesPlayed: 0 }),
  p2: makeSnapshot({ rating: 2600, ratingDeviation: 50, gamesPlayed: 50 }),
  outcome: "p1_win",
  source: "TOURNAMENT",
});
check(
  "Tournament multiplier (1.25x) yields strictly larger magnitude than casual PvP and respects +-200 cap",
  tourneyEqual.p1.ratingDelta > casualEqual.p1.ratingDelta &&
    Math.abs(tourneyEqual.p1.ratingDelta) <= RATING_MAX_SINGLE_DELTA &&
    cappedUpset.p1.ratingDelta <= RATING_MAX_SINGLE_DELTA &&
    cappedUpset.p1.ratingDelta > 0,
  `casual=${casualEqual.p1.ratingDelta}, tourney=${tourneyEqual.p1.ratingDelta}, capped=${cappedUpset.p1.ratingDelta}`,
);

// 9. Floor & ceiling clamping
const floorLoss = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 105, ratingDeviation: 350, peakRating: 1200, gamesPlayed: 3 }),
  p2: makeSnapshot({ rating: 105, ratingDeviation: 100, gamesPlayed: 20 }),
  outcome: "p2_win",
  source: "TOURNAMENT",
});
const ceilingWin = computeGlickoPairUpdate({
  p1: makeSnapshot({ rating: 3490, ratingDeviation: 350, peakRating: 3490, gamesPlayed: 3 }),
  p2: makeSnapshot({ rating: 3490, ratingDeviation: 100, gamesPlayed: 20 }),
  outcome: "p1_win",
  source: "TOURNAMENT",
});
check(
  "Floor (100) and ceiling (3500) clamping preserve exact delta === after - before and peakRating >= after",
  floorLoss.p1.ratingAfter === RATING_MIN &&
    floorLoss.p1.ratingDelta === floorLoss.p1.ratingAfter - floorLoss.p1.ratingBefore &&
    floorLoss.p1.peakRating >= floorLoss.p1.ratingAfter &&
    ceilingWin.p1.ratingAfter === RATING_MAX &&
    ceilingWin.p1.ratingDelta === ceilingWin.p1.ratingAfter - ceilingWin.p1.ratingBefore &&
    ceilingWin.p1.peakRating === RATING_MAX,
  `floorAfter=${floorLoss.p1.ratingAfter}, ceilAfter=${ceilingWin.p1.ratingAfter}`,
);

// 10. Rank tiers coverage & zero purple/pink palette
const tierIds = RATING_TIERS.map((t) => t.id);
const expectedTierIds = ["bronze", "silver", "gold", "platinum", "emerald", "diamond", "grandmaster"];
const boundaryChecks =
  getRatingTier(100).id === "bronze" &&
  getRatingTier(999).id === "bronze" &&
  getRatingTier(1000).id === "silver" &&
  getRatingTier(1199).id === "silver" &&
  getRatingTier(1200).id === "gold" &&
  getRatingTier(1399).id === "gold" &&
  getRatingTier(1400).id === "platinum" &&
  getRatingTier(1599).id === "platinum" &&
  getRatingTier(1600).id === "emerald" &&
  getRatingTier(1799).id === "emerald" &&
  getRatingTier(1800).id === "diamond" &&
  getRatingTier(1999).id === "diamond" &&
  getRatingTier(2000).id === "grandmaster" &&
  getRatingTier(3500).id === "grandmaster";

const forbiddenPurplePinkHex = /#(7c3aed|6d28d9|8b5cf6|a855f7|c084fc|d946ef|ec4899|f472b6|db2777|9333ea|5b21b6)/i;
const allTierColorsClean = RATING_TIERS.every(
  (tier) => !forbiddenPurplePinkHex.test(tier.color) && !forbiddenPurplePinkHex.test(tier.bg) && !forbiddenPurplePinkHex.test(tier.border),
);
check(
  "All 7 Derasarium rank tiers cover [100..3500] cleanly with zero purple/pink colors",
  JSON.stringify(tierIds) === JSON.stringify(expectedTierIds) && boundaryChecks && allTierColorsClean,
  `tiers=${JSON.stringify(tierIds)}`,
);

check("All 13 registered games exist in GAME_MANIFESTS", GAME_MANIFESTS.length === 13, `count=${GAME_MANIFESTS.length}`);

// ============================================================================
// Static Invariant Guards (clearly labeled, not behavioral red->green tests)
// ============================================================================
console.log("\n=== Static Invariant Guards ===\n");

const root = process.cwd();
const migrationPath = path.join(root, "packages/server/drizzle/0021_player_game_ratings.sql");
const migrationExists = fs.existsSync(migrationPath);
const migrationSql = migrationExists ? fs.readFileSync(migrationPath, "utf8") : "";
const forbiddenMigrationSql =
  /\b(DROP|TRUNCATE|RENAME|DELETE\s+FROM|UPDATE\s+\S+\s+SET|INSERT\s+INTO|MERGE\s+INTO|COPY\s+|ALTER\s+TABLE\s+\S+\s+ALTER\s+COLUMN)\b/i;

check(
  "[Static Guard] Migration 0021_player_game_ratings.sql exists and is strictly additive schema-only DDL",
  migrationExists &&
    migrationSql.includes("player_game_ratings") &&
    migrationSql.includes("player_rating_events") &&
    migrationSql.includes("uq_player_rating_events_match_user") &&
    migrationSql.includes("REVOKE ALL") &&
    !forbiddenMigrationSql.test(migrationSql),
);

const enJsonPath = path.join(root, "packages/client/src/locales/en.json");
const enJson = JSON.parse(fs.readFileSync(enJsonPath, "utf8")) as Record<string, any>;
check(
  "[Static Guard] en.json defines ratings.* and leaderboards rating-ladder keys (English-only)",
  Boolean(
    enJson.ratings?.sectionTitle &&
      enJson.ratings?.tiers?.grandmaster &&
      enJson.ratings?.provisional &&
      enJson.ratings?.ratingChange &&
      enJson.leaderboards?.ratingLadderTab &&
      enJson.leaderboards?.highScoresTab,
  ),
);

const navbarSrc = fs.readFileSync(path.join(root, "packages/client/src/components/Navbar.tsx"), "utf8");
check(
  "[Static Guard] Navbar.tsx remains minimal and does not import rating components",
  !navbarSrc.includes("RatingBadge") && !navbarSrc.includes("usePlayerRatings"),
);

console.log(`\nRatings Read-Only Check: ${passed} PASS, ${failed} FAIL\n`);
if (failed > 0) {
  process.exit(1);
}

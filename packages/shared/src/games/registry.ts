import {
  AUTHORITY_CAP_TICKS,
  SUDOKU_DURATION_MS,
  BLITZ_2048_AUTHORITY_VERSION,
  BLITZ_CHESS_AUTHORITY_VERSION,
  BRICK_BREAKER_AUTHORITY_VERSION,
  CHECKERS_AUTHORITY_VERSION,
  CONNECT_4_AUTHORITY_VERSION,
  LEXIDUEL_AUTHORITY_VERSION,
  MEMORY_HEIST_AUTHORITY_VERSION,
  NEON_SNAKE_AUTHORITY_VERSION,
  SPOT_AUTHORITY_VERSION,
  PENALTY_CLASH_AUTHORITY_VERSION,
  PRISM_DROP_AUTHORITY_VERSION,
  STACK_TOWER_AUTHORITY_VERSION,
} from "../authority";
import { FIXED_TIMESTEP_SEC } from "../fixedTimestepLoop";
import type { GameGenre, GameManifest } from "./contract";

const DEFAULT_AUTHORITY_DURATION_SEC = Math.round(AUTHORITY_CAP_TICKS * FIXED_TIMESTEP_SEC);

/**
 * Single source of truth for all playable games across shared, client, and server.
 * Adding a game here propagates to GAME_REGISTRY, GAME_COMPETITION_CERTIFICATIONS,
 * catalog views, matchmaking validation, and (when certified) tournament registries.
 */
export const GAME_MANIFESTS: readonly GameManifest[] = [
  {
    id: "prism-drop",
    title: "Prism Drop",
    tagline: "120-second seeded falling-block blitz with combos & hold",
    genre: "falling-block",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.prismDrop",
    thumbnail: "prism-drop",
    modulePath: "./prism-drop/index.ts",
    authorityVersion: PRISM_DROP_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 120,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "penalty-clash",
    title: "Penalty Clash",
    tagline: "Alternating 1v1 penalty shootout with aim, power, timing & diving saves",
    genre: "reflex-timing",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.penaltyClash",
    thumbnail: "penalty-clash",
    modulePath: "./penalty-clash/index.ts",
    authorityVersion: PENALTY_CLASH_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 180,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "stack-tower",
    title: "Stack Tower",
    tagline: "Build a skyline on alternating axes and chain perfect drops",
    genre: "reflex-timing",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.stackTower",
    thumbnail: "stack-tower",
    modulePath: "./stack-tower/index.ts",
    authorityVersion: STACK_TOWER_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: DEFAULT_AUTHORITY_DURATION_SEC,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "2048-blitz",
    title: "2048 Blitz",
    tagline: "Merge tiles and beat the two-minute clock",
    genre: "puzzle",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.blitz2048",
    thumbnail: "2048-blitz",
    modulePath: "./2048-blitz/index.ts",
    authorityVersion: BLITZ_2048_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 120,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "competitive-sudoku",
    title: "Competitive Sudoku",
    tagline: "Race on identical 6×6 grids. Each wrong entry adds five seconds.",
    genre: "puzzle",
    certified: false,
    modes: ["practice", "casual"],
    i18nKeyPrefix: "games.competitiveSudoku",
    thumbnail: "competitive-sudoku",
    modulePath: "./competitive-sudoku/index.ts",
    certificationScope: "OUT_OF_SCOPE",
    matchConfig: {
      defaultDurationSec: SUDOKU_DURATION_MS / 1000,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "neon-snake",
    title: "Neon Snake",
    tagline: "Race through the Neon Temple and chase golden apples in 120 seconds",
    genre: "runner",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.neonSnake",
    thumbnail: "neon-snake",
    modulePath: "./neon-snake/index.ts",
    authorityVersion: NEON_SNAKE_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 120,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "memory-heist",
    title: "Memory Heist",
    tagline: "Study six photos and four illustrated scenes. Recall the evidence, then see how your rival answered.",
    genre: "word-trivia",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.memoryHeist",
    thumbnail: "memory-heist",
    modulePath: "./memory-heist/index.ts",
    authorityVersion: MEMORY_HEIST_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 300,
      tieBreaker: "faster-completion",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "brick-breaker",
    title: "Brick Breaker",
    tagline: "Deterministic neon paddle & armored brick wave breaker",
    genre: "arena-shooter",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.brickBreaker",
    thumbnail: "brick-breaker",
    modulePath: "./brick-breaker/index.ts",
    authorityVersion: BRICK_BREAKER_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 120,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "blitz-chess",
    title: "Blitz Chess",
    tagline: "Live 3+0 blitz, five bot levels and daily chess puzzles",
    genre: "turn-based-board",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.blitzChess",
    thumbnail: "blitz-chess",
    modulePath: "./blitz-chess/index.ts",
    authorityVersion: BLITZ_CHESS_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 360,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "connect-4",
    title: "Connect 4",
    tagline: "Double Duel · Two games, alternating starters, 60 seconds each",
    genre: "turn-based-board",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.connect4",
    thumbnail: "connect-4",
    modulePath: "./connect-4/index.ts",
    authorityVersion: CONNECT_4_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 250,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "checkers",
    title: "Checkers",
    tagline: "English Checkers · 3+1 blitz, tactical puzzles and five bot levels",
    genre: "turn-based-board",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.checkers",
    thumbnail: "checkers",
    modulePath: "./checkers/index.ts",
    authorityVersion: CHECKERS_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 360,
      tieBreaker: "draw",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "lexiduel",
    title: "LexiDuel",
    tagline: "3-minute 1v1 seeded 5-letter word duel — server-authoritative skill play",
    genre: "word-trivia",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.lexiduel",
    thumbnail: "lexiduel",
    modulePath: "./lexiduel/index.ts",
    authorityVersion: LEXIDUEL_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 180,
      tieBreaker: "faster-completion",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
  {
    id: "spot-the-difference",
    title: "Spot the Difference",
    tagline: "Race to find five differences in each illustrated scene",
    genre: "word-trivia",
    certified: true,
    modes: ["practice", "casual", "tournament"],
    i18nKeyPrefix: "games.spot",
    thumbnail: "spot-the-difference",
    modulePath: "./spot-the-difference/index.ts",
    authorityVersion: SPOT_AUTHORITY_VERSION,
    certificationScope: "LEVEL_3_CERTIFIED",
    matchConfig: {
      defaultDurationSec: 300,
      tieBreaker: "faster-completion",
      minPlayers: 2,
      maxPlayers: 2,
    },
  },
];

export const GAME_MANIFEST_MAP: Readonly<Record<string, GameManifest>> = Object.fromEntries(
  GAME_MANIFESTS.map((manifest) => [manifest.id, manifest]),
);

export function getGameManifest(gameId: string): GameManifest | undefined {
  return GAME_MANIFEST_MAP[gameId];
}

export function getCertifiedGameManifests(): GameManifest[] {
  return GAME_MANIFESTS.filter((manifest) => manifest.certified);
}

export function getCertifiedGameIds(): string[] {
  return getCertifiedGameManifests().map((manifest) => manifest.id);
}

export function isCertifiedGame(gameId: string, rulesVersion?: string): boolean {
  const manifest = GAME_MANIFEST_MAP[gameId];
  if (!manifest?.certified) return false;
  return rulesVersion === undefined || manifest.authorityVersion === rulesVersion;
}

export const TURN_BASED_PVP_GAME_IDS: readonly string[] = GAME_MANIFESTS
  .filter((manifest) => manifest.genre === "turn-based-board")
  .map((manifest) => manifest.id);

export function isTurnBasedPvpGame(gameId: string): boolean {
  return GAME_MANIFEST_MAP[gameId]?.genre === "turn-based-board";
}

const GENRE_DISPLAY_ORDER: readonly GameGenre[] = [
  "runner",
  "arena-shooter",
  "puzzle",
  "reflex-timing",
  "quiz",
  "racer",
  "falling-block",
  "physics-table",
  "turn-based-board",
  "word-trivia",
];

/** Returns unique genres present in GAME_MANIFESTS in stable display order. */
export function getAvailableGenres(): GameGenre[] {
  const present = new Set<GameGenre>(GAME_MANIFESTS.map((m) => m.genre));
  const ordered = GENRE_DISPLAY_ORDER.filter((g) => present.has(g));
  for (const genre of present) {
    if (!ordered.includes(genre)) ordered.push(genre);
  }
  return ordered;
}

import type { PenaltyClashKickRecord, PenaltyClashEndReason } from "./games/penaltyClash";
import type { TurnBasedOutcome } from "./games/turnBased";

// Standard interface every mini-game plugs into. "match" mode is accepted
// for forward compatibility but isn't implemented during the games-only
// phase — modules should log and fall back to practice-like behavior if
// they receive it (see PROGRESS.md "Current phase").
export type GameMode = "practice" | "match";

// Canonical virtual viewport across all games — physics, obstacle spawn,
// and server-side validation are locked to this 16:9 resolution (1280x720).
// Client containers letterbox this viewport to guarantee identical physics
// and scoring regardless of client monitor size or aspect ratio.
export const VIRTUAL_VIEWPORT = { width: 1280, height: 720 };

export type NeonSnakeEndCause = "wall" | "body" | "no_space" | "time";

type BoardPracticeOutcome = { outcome: TurnBasedOutcome; resigned?: boolean } & (
  | { game: "blitz-chess" }
  | { game: "connect-4" }
  | { game: "checkers"; allPiecesCaptured: boolean }
);

/** Presentation details emitted by local practice modules. */
export type PracticeOutcome =
  | { game: "2048-blitz"; cause: "time" | "no_moves"; bestTile: number }
  | { game: "brick-breaker"; cause: "time" | "no_lives"; wavesCleared: number }
  | { game: "neon-snake"; cause: NeonSnakeEndCause; orbsEaten: number }
  | { game: "prism-drop"; cause: "time" | "top_out"; linesCleared: number; piecesPlaced?: number; bestCombo?: number; quads?: number; perfectClears?: number; twists?: number; level?: number; dropPoints?: number }
  | { game: "stack-tower"; blocksPlaced: number; maxStreak: number; stats?:import("./authority").TowerSnapshot; replay?:import("./authority").TowerSnapshot[] }
  | BoardPracticeOutcome
  | { game: "penalty-clash"; won: boolean; cause: PenaltyClashEndReason | null; goals: number; opponentGoals: number; saves: number; history?: PenaltyClashKickRecord[] };

export type GameOverPayload = {
  score: number;
  reason: string;
  durationMs: number;
  seed: number;
  practiceOutcome?: PracticeOutcome;
  practiceSummary?: { correct: number; total: number; points: number };
};
export interface GameModule extends EventTarget {
  init(container: HTMLElement, mode: GameMode, opponentSocket: WebSocket | null, seed: number): void;
  start(): void;
  pause(): void;
  destroy(): void;
}

export type GameModuleFactory = () => GameModule;

import { GAME_MANIFESTS, GAME_MANIFEST_MAP, type GameGenre } from "./games";

export type GameCategory = GameGenre;

export type GameRegistryItem = {
  id: string;
  name: string;
  engine: GameCategory | string;
  modulePath: string;
};

/** Derived from the single source-of-truth `GAME_MANIFESTS` registry. */
export const GAME_REGISTRY: GameRegistryItem[] = GAME_MANIFESTS.map((manifest) => ({
  id: manifest.id,
  name: manifest.title,
  engine: manifest.genre,
  modulePath: manifest.modulePath,
}));

export function getGameTitle(gameId: string): string {
  if (gameId === "peakguess") return "PeakGuess (retired)";
  return GAME_MANIFEST_MAP[gameId]?.title ?? gameId;
}



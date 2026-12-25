export const SPOT_GAME_ID = "spot-the-difference" as const;
export const SPOT_ROUNDS = 5;
export const SPOT_ROUND_MS = 45_000;
export const SPOT_REVEAL_MS = 5_000;
export const SPOT_LOAD_MS = 10_000;
export const SPOT_TARGETS = 5;
export const SPOT_HIT = 100;
export const SPOT_MISS = 25;
export const SPOT_COOLDOWN_MS = 250;

export type SpotSeat = "p1" | "p2";
export type SpotPoint = { x: number; y: number };
export type SpotTarget = SpotPoint & { rx: number; ry: number };
export type SpotReadyPayload = { matchId: string; roundId: string };
export type SpotTapPayload = SpotReadyPayload & SpotPoint & { tapId: string };
export type SpotForfeitPayload = { matchId: string };
export type SpotSyncPayload = { matchId: string };
export type SpotErrorPayload = { matchId: string; message: string };
export type SpotPhase = "loading" | "playing" | "reveal" | "ended";
export type SpotRoundStats = { found: number; misses: number; score: number; elapsedMs: number };
export type SpotRoundResult = { roundIndex: number; scene: string; p1: SpotRoundStats; p2: SpotRoundStats };
export type SpotStatePayload = {
  gameId: typeof SPOT_GAME_ID;
  matchId: string;
  roundId: string;
  roundIndex: number; // zero based
  phase: SpotPhase;
  remainingMs: number;
  serverTimeMs: number;
  scene: string;
  imageA: string;
  imageB: string;
  yourSeat: SpotSeat;
  p1Username: string;
  p2Username: string;
  yourScore: number;
  opponentScore: number;
  opponentFound: number;
  found: SpotTarget[];
  solutions: SpotTarget[]; // empty until reveal
  lastTap: (SpotPoint & { tapId: string; hit: boolean }) | null;
  completedRounds: SpotRoundResult[];
};
export type SpotSummary = { username: string; totalScore: number; totalResponseMs: number; found: number; misses: number };
export type SpotEndedPayload = {
  matchId: string;
  gameId: typeof SPOT_GAME_ID;
  reason: "completed" | "forfeit" | "disconnect";
  winnerSeat: SpotSeat | null;
  p1: SpotSummary;
  p2: SpotSummary;
  finalState: SpotStatePayload;
};

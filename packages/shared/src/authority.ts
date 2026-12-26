import type { NeonSnakeEndCause } from './gameModule';
import type { TurnBasedOutcome } from './games/turnBased';

/** RV-001 v1: current controls and current state only; no input history. */
export const SUDOKU_DUEL_VERSION = 'sudoku-duel-v1';
export const SUDOKU_DURATION_MS = 300_000;
export const SUDOKU_PENALTY_MS = 5_000;
// Higher is better in the existing results store. Zero means unfinished.
// The 10 entries/s limit bounds total penalties well below this offset.
export const SUDOKU_SCORE_BASE = 20_000_000;
export interface SudokuSnapshot {
  givens: number[];
  board: number[];
  mistakes: number;
  solvedMs: number | null;
  elapsedMs: number;
  opponent: { name: string; filled: number; mistakes: number; solvedMs: number | null };
}
export const PRISM_DUEL_VERSION = 'prism-duel-v2';
export const PRISM_DROP_AUTHORITY_VERSION = 'prism-drop-rv001-v1';
export const AUTHORITY_VERSION = PRISM_DROP_AUTHORITY_VERSION;
export const CYBER_HOPPER_AUTHORITY_VERSION = 'cyber-hopper-rv001-v1';
export const PENALTY_CLASH_AUTHORITY_VERSION = 'penalty-clash-rv001-v1';
export const STACK_DUEL_VERSION = 'stack-duel-v2';
export const STACK_TOWER_AUTHORITY_VERSION = 'stack-tower-rv001-v1';
export const BLITZ_DUEL_VERSION = 'blitz-duel-v1';
export const BLITZ_2048_AUTHORITY_VERSION = '2048-blitz-rv001-v1';
export const SNAKE_DUEL_VERSION = 'snake-duel-v1';
export const NEON_SNAKE_AUTHORITY_VERSION = 'neon-snake-rv001-v1';
export const MINESWEEPER_SPRINT_AUTHORITY_VERSION = 'minesweeper-sprint-rv001-v1';
export const MEMORY_HEIST_AUTHORITY_VERSION = 'memory-heist-rv002-v2';
export const BRICK_BREAKER_AUTHORITY_VERSION = 'brick-breaker-rv001-v1';
export const BLITZ_CHESS_AUTHORITY_VERSION = 'blitz-chess-rv002-v2';
export const CONNECT_4_AUTHORITY_VERSION = 'connect-4-double-duel-v2';
export const CHECKERS_AUTHORITY_VERSION = 'checkers-rv002-v2';
export const LEXIDUEL_AUTHORITY_VERSION = 'lexiduel-rv001-v1';
export const SPOT_AUTHORITY_VERSION = 'spot-difference-v1';
export const AUTHORITY_CAP_TICKS = 180 * 60;
export type AuthorityState = 'CREATED' | 'READY' | 'ACTIVE' | 'COMPLETED' | 'FORFEITED' | 'VOIDED' | 'EXPIRED';
export interface AuthorityBinding {
  sessionId: string; instanceId: string; matchId: string; gameId: string;
  version: string; nonce: string; epoch: number;
}
export interface AuthorityControls extends AuthorityBinding {
  seq: number; snapshot: number;
  left?: boolean; right?: boolean; up?: boolean; down?: boolean; fire?: boolean;
  hopUp?: boolean; hopDown?: boolean; hopLeft?: boolean; hopRight?: boolean;
  drop?: boolean;
  stackLevel?: number; stackTick?: number;
  sudokuCell?: number; sudokuDigit?: number;
  blitzDir?: BlitzDir;
  snakeDir?: SnakeDirection;
  moveUp?: boolean; moveDown?: boolean; moveLeft?: boolean; moveRight?: boolean;
  softDrop?: boolean; softDropTap?: boolean; hardDrop?: boolean; rotateCw?: boolean; rotateCcw?: boolean; holdPiece?: boolean;
  cellAction?: 'reveal' | 'flag'; cellCol?: number; cellRow?: number;
  moveFrom?: string; moveTo?: string; resign?: boolean;
  dropCol?: number;
  chkFrom?: number; chkTo?: number;
}
export interface CyberHopperObstacleSnapshot {
  id: number; x: number; y: number; width: number; height: number;
  direction: 1 | -1; color: string; active?: boolean; laneIndex?: number; speed?: number;
}
export interface StackTowerBlockSnapshot {
  level: number; x: number; width: number; color: string;
}
export interface StackTowerActiveBlockSnapshot extends StackTowerBlockSnapshot {
  direction: 1 | -1; speed: number;
}
export interface StackTowerFallingPieceSnapshot {
  x: number; y: number; width: number; height: number; vy: number; vx: number; color: string; alpha: number;
}
export interface TowerBlock {
  x: number; z: number; w: number; d: number; level: number;
}
export interface TowerPlacement {
  block: TowerBlock; offset: number; grade: 'perfect' | 'excellent' | 'good' | 'close' | 'critical' | 'miss';
  points: number; axis: 'x' | 'z'; trim?: TowerBlock; early: boolean; recovered: boolean;
}
export interface TowerSnapshot {
  blocks: TowerBlock[]; active: TowerBlock; axis: 'x' | 'z'; velocity: number; tick: number;
  score: number; perfects: number; streak: number; best: number; recoveries: number;
  accuracy: number; meanError: number; over: boolean; last?: TowerPlacement;
}
export type BlitzDir = 'up' | 'down' | 'left' | 'right';
export interface BlitzSlide { from: number; to: number; value: number; merged: boolean }
export interface BlitzEvent { dir: BlitzDir; ms: number }
export interface BlitzState {
  board: number[]; score: number; bestTile: number; moves: number; invalid: number;
  merges: number; streak: number; bestStreak: number; bestMove: number; maxMerges: number;
  escaped: boolean; slides: BlitzSlide[]; spawn: number; points: number; over: boolean;
  elapsed: number; cause?: 'time' | 'no_moves';
}
export type SnakeDirection = 'up' | 'down' | 'left' | 'right';
export interface SnakeEvent { dir: SnakeDirection; tick: number }
export interface SnakeState {
  snake: Array<{ x: number; y: number }>;
  snakeDirection: SnakeDirection;
  food: { x: number; y: number };
  bonusFood: { x: number; y: number } | null;
  bonusFoodTicks: number;
  stepIntervalTicks: number;
  stepAccumulator: number;
  orbsEaten: number;
  bonusEaten: number;
  ticksRemaining: number;
  snakeEndCause: NeonSnakeEndCause | null;
}
export interface AuthoritySnapshot {
  sessionId: string; epoch: number; createdAt: number; emittedAt: number;
  seq: number; serverTime: number; startAt: number | null; deadline: number | null;
  state: AuthorityState; tickCount: number; score: number; gameOver: boolean;
  shipX?: number; shipY?: number;
  bullets?: Array<{ id: number; x: number; y: number; active: boolean }>;
  asteroids?: Array<{ id: number; x: number; y: number; vx: number; vy: number; radius: number; active: boolean }>;
  gridX?: number; gridY?: number; roundsCompleted?: number;
  obstacles?: CyberHopperObstacleSnapshot[];
  tower?: StackTowerBlockSnapshot[];
  stack?: TowerSnapshot;
  stackRival?: { name: string; score: number; height: number; finished: boolean; blocks: TowerBlock[]; perfects: number; best: number; accuracy: number };
  stackAck?: number;
  sudoku?: SudokuSnapshot;
  sudokuDuel?: true;
  blitz?: BlitzState;
  blitzAck?: number;
  blitzRival?: { name: string; score: number; bestTile: number; board: number[]; finished: boolean };
  blitzHistory?: BlitzEvent[];
  blitzSeed?: number;
  blitzDurationMs?: number;
  activeBlock?: StackTowerActiveBlockSnapshot;
  fallingPieces?: StackTowerFallingPieceSnapshot[];
  cameraY?: number;
  blocksPlaced?: number;
  perfectStreak?: number;
  maxStreak?: number;
  perfectPulseTicks?: number;
  lastPulseX?: number;
  lastPulseWidth?: number;
  lastPulseLevel?: number;
  board?: number[];
  mergeFlash?: number[];
  spawnFlash?: number[];
  moves?: number;
  bestTile?: number;
  ticksRemaining?: number;
  snake?: SnakeState['snake'];
  snakeDirection?: SnakeDirection;
  food?: SnakeState['food'];
  bonusFood?: SnakeState['bonusFood'];
  bonusFoodTicks?: number;
  stepIntervalTicks?: number;
  stepAccumulator?: number;
  orbsEaten?: number;
  bonusEaten?: number;
  snakeEndCause?: NeonSnakeEndCause | null;
  snakeAck?: number;
  snakeRival?: SnakeState & { name: string; score: number; finished: boolean; tickCount: number };
  snakeHistory?: SnakeEvent[];
  snakeSeed?: number;
  snakeDurationMs?: number;
  visibleBoard?: number[];
  safeCellsRemaining?: number;
  flagsPlaced?: number;
  detonatedIdx?: number;
  boardCleared?: boolean;
  paddleX?: number;
  ballX?: number;
  ballY?: number;
  ballVx?: number;
  ballVy?: number;
  bricks?: Array<{ id: number; x: number; y: number; width: number; height: number; hp: number; maxHp: number; color: string }>;
  lives?: number;
  wave?: number;
  combo?: number;
  launchTicks?: number;
  trail?: Array<{ x: number; y: number }>;
  chessFen?: string;
  whiteClockTicks?: number;
  blackClockTicks?: number;
  lastMoveFrom?: string | null;
  lastMoveTo?: string | null;
  lastMoveSan?: string | null;
  capturedByWhite?: string[];
  capturedByBlack?: string[];
  turnOutcome?: TurnBasedOutcome;
  inCheck?: boolean;
  turnNumber?: number;
  c4Board?: number[];
  c4ActivePlayer?: 1 | 2;
  p1ClockTicks?: number;
  p2ClockTicks?: number;
  lastMoveCol?: number | null;
  lastMoveRow?: number | null;
  winningCells?: number[];
  chkBoard?: number[];
  chkActivePlayer?: 1 | 2;
  chkChainFromIdx?: number | null;
  chkQuietHalfMoves?: number;
  chkLastMoveFrom?: number | null;
  chkLastMoveTo?: number | null;
  pdPieces?: number;
  pdLockProgress?: number;
  pdRival?: {name:string; score:number; lines:number; finished:boolean; board:number[]};
  pdBoard?: number[];
  pdActive?: { type: number; rot: number; x: number; y: number; ghostY: number } | null;
  pdHold?: number;
  pdHoldLocked?: boolean;
  pdNext?: number[];
  pdLines?: number;
  pdLevel?: number;
  pdCombo?: number;
  pdB2b?: boolean;
  pdClearRows?: number[];
  pdClearFlashTicks?: number;
  pdBannerText?: string;
  pdBannerTicks?: number;
}
export interface AuthorityOutcome { instanceId: string; matchId?:string; status: string; reason: string; winnerUserId: string | null; yourScore?: number | string }

import type { GameMode, GameModule, GameOverPayload } from "@derasarium/shared";
import { adjustedMs, enterDigit, generatePuzzle, startGrid, type Grid, type Puzzle } from "./rules";

// Practice model for the React board. Matches only ever use server snapshots.
export class SudokuPractice extends EventTarget implements GameModule {
  private puzzle?: Puzzle;
  private grid?: Grid;
  private startedAt: number | null = null;
  private elapsed = 0;
  private seed = 0;

  init(_container: HTMLElement, mode: GameMode, _socket: WebSocket | null, seed: number) {
    if (mode !== "practice") throw new Error("Sudoku duels require the match server.");
    this.destroy();
    this.seed = seed;
    this.puzzle = generatePuzzle(seed);
    this.grid = startGrid(this.puzzle);
  }

  start() {
    if (this.grid?.solvedMs === null && this.startedAt === null) this.startedAt = performance.now();
  }

  private clock() {
    return this.elapsed + (this.startedAt === null ? 0 : performance.now() - this.startedAt);
  }

  pause() {
    this.elapsed = this.clock();
    this.startedAt = null;
  }

  snapshot() {
    if (!this.puzzle || !this.grid) return null;
    return { ...this.grid, givens: this.puzzle.givens, elapsedMs: this.grid.solvedMs ?? Math.floor(this.clock()) };
  }

  enter(cell: number, digit: number) {
    if (!this.puzzle || !this.grid || this.startedAt === null) return;
    this.grid = enterDigit(this.puzzle, this.grid, cell, digit, Math.floor(this.clock()));
    const total = adjustedMs(this.grid);
    if (total !== null) {
      this.pause();
      this.dispatchEvent(new CustomEvent<GameOverPayload>("gameOver", {
        detail: { seed: this.seed, reason: "solved", durationMs: this.grid.solvedMs!, score: total },
      }));
    }
  }

  destroy() {
    this.startedAt = null;
    this.elapsed = 0;
    this.grid = undefined;
    this.puzzle = undefined;
  }
}

export default function createSudoku() {
  return new SudokuPractice();
}

import { createSeededRandom, type BlitzDir, type BlitzSlide, type BlitzState } from "@derasarium/shared";
import { BLITZ_DURATION_SEC, CELL_COUNT, GRID_SIZE } from "./constants";

function lineIndex(dir: BlitzDir, line: number, step: number): number {
  switch (dir) {
    case "left": return line * GRID_SIZE + step;
    case "right": return line * GRID_SIZE + GRID_SIZE - 1 - step;
    case "up": return step * GRID_SIZE + line;
    case "down": return (GRID_SIZE - 1 - step) * GRID_SIZE + line;
  }
}

export function preview(board: number[], dir: BlitzDir): { board: number[]; slides: BlitzSlide[]; points: number } {
  const next = Array<number>(CELL_COUNT).fill(0);
  const slides: BlitzSlide[] = [];
  let points = 0;
  for (let line = 0; line < GRID_SIZE; line++) {
    const sources: number[] = [];
    for (let step = 0; step < GRID_SIZE; step++) {
      const from = lineIndex(dir, line, step);
      if (board[from] !== 0) sources.push(from);
    }

    let destination = 0;
    for (let index = 0; index < sources.length; index++) {
      const from = sources[index];
      const to = lineIndex(dir, line, destination++);
      const value = board[from];
      const following = sources[index + 1];
      const merged = following !== undefined && board[following] === value;
      if (merged) {
        next[to] = value * 2;
        points += next[to];
        slides.push({ from, to, value, merged: true }, { from: following, to, value, merged: true });
        index++;
      } else {
        next[to] = value;
        if (from !== to) slides.push({ from, to, value, merged: false });
      }
    }
  }
  return { board: next, slides, points };
}

function hasValidMoves(board: number[]): boolean {
  return board.some((value, index) =>
    value === 0 ||
    (index % GRID_SIZE < GRID_SIZE - 1 && board[index + 1] === value) ||
    board[index + GRID_SIZE] === value,
  );
}

export class BlitzRun {
  private readonly state: BlitzState = {
    board: Array<number>(CELL_COUNT).fill(0), score: 0, bestTile: 0, moves: 0, invalid: 0,
    merges: 0, streak: 0, bestStreak: 0, bestMove: 0, maxMerges: 0, escaped: false,
    slides: [], spawn: -1, points: 0, over: false, elapsed: 0,
  };
  private readonly random;
  private readonly durationMs: number;

  constructor(seed: number, durationMs = BLITZ_DURATION_SEC * 1000, initialBoard?: number[]) {
    this.durationMs = durationMs;
    this.random = createSeededRandom(seed).stream("gameplay");
    if (initialBoard) {
      if (initialBoard.length !== CELL_COUNT) throw Error("BLITZ_BOARD_SIZE");
      this.state.board = initialBoard.slice();
      if (!hasValidMoves(this.state.board)) this.finish("no_moves");
    } else {
      this.spawnTile();
      this.state.spawn = this.spawnTile();
    }
    this.state.bestTile = Math.max(...this.state.board);
  }

  get over(): boolean {
    return this.state.over;
  }

  advance(ms: number): void {
    if (this.over || !Number.isFinite(ms)) return;
    this.state.elapsed = Math.max(this.state.elapsed, Math.floor(ms));
    if (this.durationMs > 0 && this.state.elapsed >= this.durationMs) {
      this.state.elapsed = this.durationMs;
      this.finish("time");
    }
  }

  move(dir: BlitzDir, ms: number): boolean {
    this.advance(ms);
    if (this.over || !Number.isFinite(ms)) return false;

    const state = this.state;
    const result = preview(state.board, dir);
    state.slides = result.slides;
    state.points = result.points;
    state.spawn = -1;
    if (result.slides.length === 0) {
      state.invalid++;
      return false;
    }

    const nearFull = state.board.filter(value => value === 0).length === 1;
    state.board = result.board;
    state.spawn = this.spawnTile();
    const movesMerged = result.slides.filter(slide => slide.merged).length / 2;
    state.moves++;
    state.merges += movesMerged;
    state.maxMerges = Math.max(state.maxMerges, movesMerged);
    state.score += result.points;
    state.bestMove = Math.max(state.bestMove, result.points);
    state.streak = movesMerged > 0 ? state.streak + 1 : 0;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.bestTile = Math.max(...state.board);
    state.escaped ||= nearFull && state.board.filter(value => value === 0).length >= 3;
    if (!hasValidMoves(state.board)) this.finish("no_moves");
    return true;
  }

  snapshot(): BlitzState {
    return {
      ...this.state,
      board: this.state.board.slice(),
      slides: this.state.slides.map(slide => ({ ...slide })),
    };
  }

  private finish(cause: NonNullable<BlitzState["cause"]>): void {
    this.state.over = true;
    this.state.cause = cause;
  }

  private spawnTile(): number {
    const empty = this.state.board.flatMap((value, index) => value === 0 ? [index] : []);
    if (empty.length === 0) return -1;
    const index = empty[Math.floor(this.random() * empty.length)];
    this.state.board[index] = this.random() < 0.9 ? 2 : 4;
    return index;
  }
}

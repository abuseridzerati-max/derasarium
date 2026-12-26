import { mulberry32, SUDOKU_PENALTY_MS } from "@derasarium/shared";

export interface Puzzle {
  givens: number[];
  solution: number[];
}

export interface Grid {
  board: number[];
  mistakes: number;
  solvedMs: number | null;
}

const cells = Array.from({ length: 36 }, (_, i) => i);
const peers = cells.map(i => cells.filter(j =>
  i !== j && (Math.floor(i / 6) === Math.floor(j / 6) || i % 6 === j % 6 ||
    (Math.floor(i / 12) === Math.floor(j / 12) && Math.floor(i % 6 / 3) === Math.floor(j % 6 / 3))),
));

function candidates(board: number[], i: number) {
  let mask = 0b1111110;
  for (const j of peers[i]) mask &= ~(1 << board[j]);
  return mask;
}

// Each removed clue must still be recoverable by forced moves alone.
// This both proves uniqueness and keeps the short race solvable without guesses.
function solvableBySingles(givens: number[]) {
  const grid = givens.slice();
  let progress;
  do {
    progress = false;
    for (const i of cells) {
      if (grid[i]) continue;
      const mask = candidates(grid, i);
      if (mask && !(mask & (mask - 1))) {
        grid[i] = Math.log2(mask);
        progress = true;
      }
    }
  } while (progress);
  return !grid.includes(0);
}

export function generatePuzzle(seed: number): Puzzle {
  const random = mulberry32(seed);
  function shuffle(items: number[]) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  const solution = cells.map(() => 0);
  function fill(i: number): boolean {
    if (i === 36) return true;
    const mask = candidates(solution, i);
    for (const d of shuffle([1, 2, 3, 4, 5, 6])) {
      if (!(mask & (1 << d))) continue;
      solution[i] = d;
      if (fill(i + 1)) return true;
    }
    solution[i] = 0;
    return false;
  }
  if (!fill(0)) throw new Error("Unable to generate Sudoku grid");
  const givens = solution.slice();
  let removed = 0;
  for (const i of shuffle(cells.slice())) {
    givens[i] = 0;
    if (!solvableBySingles(givens)) givens[i] = solution[i];
    else if (++removed === 22) break;
  }
  return { givens, solution };
}

export function startGrid(puzzle: Puzzle): Grid {
  return { board: puzzle.givens.slice(), mistakes: 0, solvedMs: null };
}

export function enterDigit(puzzle: Puzzle, grid: Grid, cell: number, digit: number, elapsedMs: number): Grid {
  if (grid.solvedMs !== null || !Number.isInteger(cell) || cell < 0 || cell >= 36 ||
    !Number.isInteger(digit) || digit < 1 || digit > 6 || grid.board[cell] !== 0) return grid;
  if (puzzle.solution[cell] !== digit) return { ...grid, mistakes: grid.mistakes + 1 };
  const board = grid.board.slice();
  board[cell] = digit;
  return { ...grid, board, solvedMs: board.includes(0) ? null : elapsedMs };
}

export function adjustedMs({ solvedMs, mistakes }: Pick<Grid, "solvedMs" | "mistakes">) {
  return solvedMs === null ? null : solvedMs + mistakes * SUDOKU_PENALTY_MS;
}

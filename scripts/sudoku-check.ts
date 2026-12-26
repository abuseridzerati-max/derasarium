import assert from "node:assert/strict";
import { getGameManifest, type AuthorityControls, type AuthoritySnapshot, SUDOKU_DUEL_VERSION } from "@derasarium/shared";
import { generatePuzzle, enterDigit, startGrid, adjustedMs } from "../games/competitive-sudoku/rules";
import { SudokuDuel } from "../packages/server/src/matchmaking/sudokuDuel";
import { displayGameScore } from "../packages/server/src/games/playerScores";

function check(name: string, test: () => void) {
  test();
  console.log("PASS " + name);
}

// Independent solver counts up to two completions, including non-square boxes.
function countSolutions(grid: number[]): number {
  const i = grid.indexOf(0);
  if (i < 0) return 1;
  const row = Math.floor(i / 6);
  const col = i % 6;
  const box = 12 * Math.floor(row / 2) + 3 * Math.floor(col / 3);
  const used = new Set<number>();
  for (let j = 0; j < 6; j++) {
    used.add(grid[row * 6 + j]);
    used.add(grid[col + j * 6]);
    used.add(grid[box + Math.floor(j / 3) * 6 + j % 3]);
  }
  let total = 0;
  for (let d = 1; d <= 6 && total < 2; d++) {
    if (used.has(d)) continue;
    grid[i] = d;
    total += countSolutions(grid);
    grid[i] = 0;
  }
  return total;
}

check("128 reproducible, varied grids each have one valid solution with 2×3 boxes", () => {
  const layouts = new Set<string>();
  for (let seed = 0; seed < 128; seed++) {
    const puzzle = generatePuzzle(seed);
    assert.deepEqual(puzzle, generatePuzzle(seed));
    const { givens, solution } = puzzle;
    assert.equal(givens.length, 36);
    assert.equal(solution.length, 36);
    assert.ok(givens.filter(n => !n).length >= 16);
    assert.ok(givens.every((n, i) => !n || n === solution[i]));
    for (let i = 0; i < 6; i++) {
      const row = solution.slice(i * 6, i * 6 + 6);
      const col = solution.filter((_, j) => j % 6 === i);
      const box = solution.filter((_, j) => 2 * Math.floor(j / 12) + Math.floor(j % 6 / 3) === i);
      for (const unit of [row, col, box]) assert.equal(unit.sort().join(""), "123456");
    }
    assert.equal(countSolutions(givens.slice()), 1);
    layouts.add(givens.join(""));
  }
  assert.equal(layouts.size, 128);
});

const puzzle = generatePuzzle(619);
const blanks = puzzle.givens.flatMap((digit, i) => digit ? [] : [i]);
const first = blanks[0];
const wrong = puzzle.solution[first] % 6 + 1;
check("fixed digits, invalid input and finished cells cannot change or cost time", () => {
  const grid = startGrid(puzzle);
  for (const [i, d] of [[-1, 2], [36, 5], [first, 0], [first, 7], [first, 1.2], [puzzle.givens.findIndex(Boolean), 1]]) {
    assert.equal(enterDigit(puzzle, grid, i, d, 50), grid);
  }
  const a = enterDigit(puzzle, grid, first, wrong, 81);
  const b = enterDigit(puzzle, a, first, wrong, 82);
  assert.equal(b.board[first], 0);
  assert.equal(b.mistakes, 2);
  assert.equal(adjustedMs(b), null);
  const solved = blanks.reduce((s, i) => enterDigit(puzzle, s, i, puzzle.solution[i], 901), b);
  assert.equal(adjustedMs(solved), 10901);
  assert.equal(enterDigit(puzzle, solved, first, wrong, 999), solved);
  assert.deepEqual(grid.board, puzzle.givens);
});

function race() {
  const duel = new SudokuDuel("id", ["A", "B"], 0, 619);
  const seq = [0, 0];
  const frames = (now: number) => {
    const update = duel.advance(now);
    assert.ok(update && !update.timeout);
    return update;
  };
  const packet = (frame: AuthoritySnapshot, seat: number, move?: { cell: number; digit: number }): AuthorityControls => ({
    matchId: "id", sessionId: "id", instanceId: "id", gameId: "competitive-sudoku",
    version: SUDOKU_DUEL_VERSION, epoch: frame.epoch, seq: ++seq[seat], snapshot: frame.seq, nonce: "",
    ...(move ? { sudokuCell: move.cell, sudokuDigit: move.digit } : {}),
  });
  const ready = frames(0);
  for (const [seat, f] of ready.frames.entries()) {
    assert.equal(f.sudoku, undefined);
    assert.ok(duel.accept(seat, packet(f, seat), 0));
  }
  assert.equal(frames(1).frames[0].sudoku, undefined);
  const start = 3001;
  const active = frames(start);
  const play = (seat: number, cell: number, digit: number, now: number, frame: AuthoritySnapshot) => {
    assert.ok(duel.accept(seat, packet(frame, seat, { cell, digit }), now));
    return frames(now);
  };
  return { duel, packet, frames, play, active, start };
}

check("ready timeout cancels and no clues or private seed leak during countdown", () => {
  const duel = new SudokuDuel("id", ["A", "B"], 0);
  assert.ok(duel.advance(15001)?.timeout);
  assert.equal(duel.advance(16000), undefined);
  race();
});

check("identical clues, private entries, rejected forgeries, stale packets and reconnect replay", () => {
  const { duel, packet, active, start, frames } = race();
  const [a, b] = active.frames;
  assert.deepEqual(a.sudoku?.board, b.sudoku?.board);
  assert.deepEqual(b.sudoku?.board, puzzle.givens);
  const p = packet(a, 0, { cell: first, digit: wrong });
  for (const patch of [{ sessionId: "other" }, { seq: NaN }, { snapshot: -1 }, { score: 100 },
    { sudokuDigit: 8 }, { sudokuCell: -1 }, { sudokuDigit: undefined }, { gameId: "other" }, { version: "old" }]) {
    assert.equal(duel.accept(0, { ...p, ...patch }, start), false);
  }
  assert.ok(duel.accept(0, p, start));
  assert.equal(duel.accept(0, p, start), false);
  const next = frames(start + 2).frames;
  assert.equal(next[0].sudoku?.mistakes, 1);
  assert.equal(next[1].sudoku?.mistakes, 0);
  const correct = packet(next[0], 0, { cell: first, digit: puzzle.solution[first] });
  assert.equal(duel.accept(0, correct, start + 3000), false);
  duel.rebind(0);
  const fresh = frames(start + 3100).frames[0];
  assert.equal(fresh.sudoku?.mistakes, 1);
  assert.equal(duel.accept(0, { ...correct, snapshot: fresh.seq }, start + 3100), false);
  assert.ok(duel.accept(0, packet(fresh, 0, { cell: first, digit: puzzle.solution[first] }), start + 3100));
  const views = frames(start + 3120).frames;
  assert.equal(views[1].sudoku?.board[first], 0);
  assert.equal(views[0].sudoku?.board[first], puzzle.solution[first]);
  assert.deepEqual(Object.keys(views[1].sudoku!.opponent).sort(), ["filled", "mistakes", "name", "solvedMs"]);
  assert.ok(!JSON.stringify(views).match(/solution|seed/i));
});

for (const gap of [3000, 5000, 5001]) {
  check("first solver incurs +5s, rival finishes " + gap + "ms later", () => {
    const { duel, play, frames, active, start } = race();
    let update = play(0, first, wrong, start, active.frames[0]);
    let now = start;
    for (const cell of blanks) {
      now += 250;
      update = play(0, cell, puzzle.solution[cell], now, update.frames[0]);
      if (cell !== blanks.at(-1)) update = play(1, cell, puzzle.solution[cell], now, update.frames[1]);
    }
    assert.equal(update.done, false);
    const live = frames(now + gap);
    const last = blanks.at(-1)!;
    const result = gap > 5000 ? live : play(1, last, puzzle.solution[last], now + gap, live.frames[1]);
    assert.equal(result.done, true);
    const [a, b] = result.frames;
    assert.equal(Math.sign(a.score - b.score), Math.sign(gap - 5000));
    assert.equal(displayGameScore("competitive-sudoku", a.score), ((now - start + 5000) / 1000).toFixed(3) + "s");
    assert.equal(duel.advance(now + 6000), undefined);
  });
}
check("unfinished grids draw at the deadline, late moves rejected", () => {
  const { duel, frames, packet, start } = race();
  const before = frames(start + 299900).frames[0];
  assert.equal(duel.accept(0, packet(before, 0, { cell: first, digit: wrong }), start + 300000), false);
  const result = frames(start + 300000);
  assert.ok(result.done && result.frames.every(f => f.gameOver && f.score === 0));
});
check("practice and head-to-head enabled without tournament certification", () => {
  const game = getGameManifest("competitive-sudoku");
  assert.deepEqual(game?.modes, ["practice", "casual"]);
  assert.equal(game?.certified, false);
});

import { strict as assert } from "node:assert";
import { createSeededRandom, SNAKE_DUEL_VERSION, type AuthoritySnapshot, type SnakeDirection } from "@derasarium/shared";
import { getServerGamePlugin } from "../packages/server/src/games/registry";
import { SnakeDuel } from "../packages/server/src/matchmaking/snakeDuel";
import { determineMatchOutcome } from "../packages/server/src/validation/matchOutcome";
import { NeonSnakeEngine } from "../games/neon-snake/engine";
import { BASE_STEP_TICKS, GRID_COLS, GRID_ROWS } from "../games/neon-snake/constants";

const tick = (engine: NeonSnakeEngine, count = 1) => {
  for (let i = 0; i < count; i++) engine.update(1 / 60, {});
};

const duelControl = (frame: AuthoritySnapshot, seq: number, snakeDir?: SnakeDirection) => ({
  sessionId: frame.sessionId,
  instanceId: frame.sessionId,
  matchId: frame.sessionId,
  gameId: "neon-snake",
  version: SNAKE_DUEL_VERSION,
  nonce: "",
  epoch: frame.epoch,
  snapshot: frame.seq,
  seq,
  snakeDir,
});

const tests: [string, () => void][] = [
  ["turns retain order, compare against the tail of the queue and consume once per step", () => {
    const run = new NeonSnakeEngine(42);
    assert.equal(run.queueTurn("up"), true);
    assert.equal(run.queueTurn("down"), false);
    assert.equal(run.queueTurn("left"), true);
    assert.equal(run.queueTurn("down"), false);
    tick(run, BASE_STEP_TICKS);
    assert.equal(run.direction, "up");
    tick(run, BASE_STEP_TICKS);
    assert.equal(run.direction, "left");
    assert.deepEqual(run.snake[0], { x: 9, y: 8 });
  }],
  ["untimed fixed-speed training wraps across a wall", () => {
    const run = new NeonSnakeEngine(42, { durationSec: 0, fixedStep: 1, invincible: true });
    run.snake = [{ x: GRID_COLS - 1, y: 9 }];
    run.food = { x: 3, y: 1 };
    tick(run);
    assert.equal(run.gameOver, false);
    assert.deepEqual(run.snake[0], { x: 0, y: 9 });
    assert.equal(run.ticksRemaining, 0);
  }],
  ["the clock and an actually full grid end with explicit causes", () => {
    const timed = new NeonSnakeEngine(42, { durationSec: 1, fixedStep: 100 });
    tick(timed, 60);
    assert.equal(timed.endCause, "time");
    const full = new NeonSnakeEngine(42, { fixedStep: 1 });
    full.snake = [{ x: 0, y: 0 }];
    for (let index = 2; index < GRID_COLS * GRID_ROWS; index++) {
      full.snake.push({ x: index % GRID_COLS, y: Math.floor(index / GRID_COLS) });
    }
    full.food = { x: 1, y: 0 };
    tick(full);
    assert.equal(full.endCause, "no_space");
  }],
  ["the vacating tail stays passable on a non-growing move", () => {
    const run = new NeonSnakeEngine(42, { fixedStep: 1 });
    run.snake = [{x: 1, y: 1}, {x: 1, y: 2}, {x: 2, y: 2}, {x: 2, y: 1}];
    run.food = {x: 4, y: 4};
    tick(run);
    assert.deepEqual(run.snake[0], {x: 2, y: 1});
    assert.equal(run.gameOver, false);
  }],
  ["spawn preserves row-major seeded selection, gold points and speed scaling", () => {
    const run = new NeonSnakeEngine(42);
    const rng = createSeededRandom(42).stream("gameplay");
    const emptyCells = Array.from({ length: GRID_COLS * GRID_ROWS }, (_, i) => ({
      x: i % GRID_COLS, y: Math.floor(i / GRID_COLS),
    })).filter(cell => !run.snake.some(segment => cell.x === segment.x && cell.y === segment.y));
    assert.deepEqual(run.food, emptyCells[Math.floor(rng() * emptyCells.length)]);
    for (let i = 0; i < 5; i++) {
      run.food = { x: run.snake[0].x + 1, y: run.snake[0].y };
      tick(run, run.stepIntervalTicks);
    }
    assert.equal(run.score, 500);
    assert.equal(run.orbsEaten, 5);
    assert.equal(run.stepIntervalTicks, BASE_STEP_TICKS - 1);
    assert.ok(run.bonusFood);
    run.food = { x: 31, y: 17 };
    run.bonusFood = { x: run.snake[0].x + 1, y: run.snake[0].y };
    tick(run, run.stepIntervalTicks);
    assert.equal(run.score, 800);
    assert.equal(run.bonusEaten, 1);
    assert.equal(run.snake.length, 9);
  }],
  ["duel readiness, controller rebind, rival feed and replay follow the server clock", () => {
    const duel = new SnakeDuel("fixture", 42, ["Player 1", "Player 2"], 0, 60);
    const ready = duel.advance(0)!.frames!;
    assert.equal(ready[0].snakeDurationMs, 60_000);
    assert.equal(duel.accept(0, duelControl(ready[0], 1, "up"), 0), false);
    assert.equal(duel.accept(0, duelControl(ready[0], 1), 0), true);
    assert.equal(duel.accept(1, duelControl(ready[1], 1), 0), true);
    assert.equal(duel.advance(0)!.frames![0].state, "READY");
    const active = duel.advance(3000)!.frames!;
    assert.equal(active[0].state, "ACTIVE");
    assert.equal(duel.accept(0, duelControl(active[0], 2, "up"), 3001), true);
    assert.equal(duel.accept(0, duelControl(active[0], 3, "left"), 3001), true);
    assert.equal(duel.accept(0, duelControl(active[0], 3, "down"), 3001), false);
    duel.rebind(0);
    assert.equal(duel.accept(0, duelControl(active[0], 4, "down"), 3002), false);
    const rebound = duel.advance(3002)!.frames![0];
    assert.equal(rebound.epoch, active[0].epoch + 1);
    assert.equal(duel.accept(0, duelControl(rebound, 1, "down"), 3503), false);
    const spectating = duel.advance(6200)!;
    assert.equal(spectating.done, false);
    assert.equal(spectating.frames![0].gameOver, true);
    assert.equal(spectating.frames![0].snakeRival?.finished, false);
    assert.equal(spectating.frames![0].snakeRival?.name, "Player 2");
    const final = duel.advance(6400)!;
    assert.equal(final.done, true);
    const frame = final.frames![0];
    assert.equal(frame.snakeSeed, 42);
    assert.deepEqual(frame.snakeHistory, [{ dir: "up", tick: 0 }, { dir: "left", tick: 0 }]);
    const replay = new NeonSnakeEngine(frame.snakeSeed!, { durationSec: frame.snakeDurationMs! / 1000 });
    for (const event of frame.snakeHistory!) assert.equal(replay.queueTurn(event.dir), true);
    tick(replay, frame.tickCount);
    assert.deepEqual(frame.snake, replay.snake);
    assert.equal(frame.score, replay.score);
    assert.equal(frame.snakeEndCause, replay.endCause);
    assert.deepEqual(determineMatchOutcome(frame, final.frames![1]), { a: "draw", b: "draw" });
  }],
  ["tournament input accepts empty heartbeats and orders two discrete turns", () => {
    const plugin = getServerGamePlugin("neon-snake");
    assert.ok(plugin);
    const state = plugin.createState(42);
    const snapshots = new Map([[1, 0]]);
    const packet = duelControl({ sessionId: "fixture", epoch: 1, seq: 1 } as AuthoritySnapshot, 1);
    assert.throws(() => plugin.applyInput(state, { ...packet, moveUp: true, moveDown: true }, 0, snapshots), /INPUT_SHAPE/);
    plugin.applyInput(state, { ...packet, moveUp: true }, 0, snapshots);
    plugin.applyInput(state, { ...packet, seq: 2 }, 0, snapshots);
    plugin.applyInput(state, { ...packet, seq: 3, moveLeft: true }, 0, snapshots);
    for (let i = 0; i < BASE_STEP_TICKS * 2; i++) plugin.tick(state, 1 / 60, i);
    assert.equal(state.engine.direction, "left");
    assert.deepEqual(state.engine.snake[0], { x: 9, y: 8 });
    state.engine.tickCount = 7199;
    assert.equal(plugin.tick(state, 1 / 60, 120_000), false);
    assert.equal(plugin.isFinished(state, 10800), true);
    const frame = plugin.serializeSnapshot(state, {
      ...packet, createdAt: 0, emittedAt: 0, serverTime: 0, startAt: 0, deadline: 180_000,
      state: "COMPLETED", tickCount: 0, score: 0, gameOver: false,
    });
    assert.equal(frame.snakeEndCause, "time");
    assert.equal(frame.deadline, 120_000);
    assert.equal(frame.tickCount, 7200);
    assert.equal(frame.gameOver, true);
  }],
];

for (const [name, test] of tests) {
  test();
  console.info("PASS " + name);
}
console.info(`${tests.length} passed, 0 failed`);

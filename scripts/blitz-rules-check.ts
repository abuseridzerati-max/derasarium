import assert from "node:assert/strict";
import { Blitz2048Engine } from "../games/2048-blitz/engine";
import { BlitzRun, preview } from "../games/2048-blitz/rules";
import { BLITZ_2048_AUTHORITY_VERSION, BLITZ_DUEL_VERSION, getDefaultFriendMatchRules, validateFriendMatchRules, type AuthorityControls, type AuthoritySnapshot, type BlitzDir } from "@derasarium/shared";
import { getServerGamePlugin } from "../packages/server/src/games/registry";
import { BlitzDuel } from "../packages/server/src/matchmaking/blitzDuel";

const dirs = ["up", "right", "down", "left"] as const;
const controls = ["moveUp", "moveRight", "moveDown", "moveLeft"] as const;

function test(label: string, check: () => void): void {
  check();
  console.log("PASS " + label);
}

test("preview merges each tile once and records both contacting tiles", () => {
  const board = [2, 2, 4, 4, 4, 0, 4, 8, 2, 2, 2, 2, 0, 0, 0, 0];
  const move = preview(board, "left");
  assert.deepEqual(move.board, [4, 8, 0, 0, 8, 8, 0, 0, 4, 4, 0, 0, 0, 0, 0, 0]);
  assert.equal(move.points, 28);
  assert.deepEqual(move.slides.slice(0, 2), [
    { from: 0, to: 0, value: 2, merged: true },
    { from: 1, to: 0, value: 2, merged: true },
  ]);
  assert.equal(board[0], 2);
  assert.deepEqual(preview([2, ...Array<number>(15).fill(0)], "left").slides, []);
});

test("seeded move and spawn parity with the certified engine", () => {
  for (const seed of [0, 1, 17, 98321]) {
    const engine = new Blitz2048Engine(seed);
    const run = new BlitzRun(seed);
    assert.deepEqual(run.snapshot().board, engine.board);
    let before = 0;
    for (let i = 0; i < 400 && !engine.gameOver; i++) {
      const directionIndex = (i + Math.floor(i / 7)) % dirs.length;
      engine.update(1 / 60, { [controls[directionIndex]]: true });
      assert.equal(run.move(dirs[directionIndex], i * 17), engine.moves > before);
      before = engine.moves;
      const current = run.snapshot();
      assert.deepEqual(current.board, engine.board);
      assert.equal(current.score, engine.score);
      assert.equal(current.bestTile, engine.bestTile);
      assert.equal(current.moves, engine.moves);
    }
  }
});

test("no-op is tracked without spawning and a deadline is closed", () => {
  const run = new BlitzRun(4, 60, [2, ...Array<number>(15).fill(0)]);
  assert.equal(run.move("left", 10), false);
  assert.equal(run.snapshot().spawn, -1);
  assert.equal(run.snapshot().invalid, 1);
  assert.equal(run.move("right", 60), false);
  const terminal = run.snapshot();
  assert.equal(terminal.cause, "time");
  assert.equal(terminal.elapsed, 60);
  run.advance(500);
  assert.equal(run.move("down", 500), false);
  assert.deepEqual(run.snapshot(), terminal);
});

test("fully locked boards stop, elapsed is monotonic, and snapshots are isolated", () => {
  const run = new BlitzRun(1, 0);
  run.advance(200);
  run.advance(25);
  assert.equal(run.snapshot().elapsed, 200);
  run.snapshot().board.fill(0);
  assert.equal(run.snapshot().board.filter(Boolean).length, 2);
  const locked = new BlitzRun(1, 0, Array.from({ length: 16 }, (_, index) => (index + Math.floor(index / 4)) % 2 ? 2 : 4));
  assert.equal(locked.snapshot().cause, "no_moves");
});

test("friend rules use a 120 second default and allow 60, 120 and 180 only", () => {
  assert.equal(getDefaultFriendMatchRules("2048-blitz").durationSec, 120);
  for (const durationSec of [60, 120, 180]) assert.equal(validateFriendMatchRules("2048-blitz", { durationSec }).ok, true);
  assert.equal(validateFriendMatchRules("2048-blitz", { durationSec: 90 }).ok, false);
});

function packet(frame: AuthoritySnapshot, seq: number, blitzDir?: BlitzDir): AuthorityControls {
  return {
    sessionId: "test", instanceId: "test", matchId: "test", gameId: "2048-blitz",
    version: BLITZ_DUEL_VERSION, nonce: "", epoch: frame.epoch, snapshot: frame.seq, seq,
    ...(blitzDir === undefined ? {} : { blitzDir }),
  };
}

function start(duel: BlitzDuel): AuthoritySnapshot[] {
  const ready = duel.advance(0)?.frames;
  assert.ok(ready);
  duel.accept(0, packet(ready[0], 1), 1);
  assert.equal(duel.advance(50)?.frames?.[0].startAt, null);
  duel.accept(1, packet(ready[1], 1), 51);
  assert.equal(duel.advance(52)?.frames?.[0].state, "READY");
  const playing = duel.advance(3052)?.frames;
  assert.ok(playing);
  assert.equal(playing[0].state, "ACTIVE");
  return playing;
}

test("tournament plugin consumes each accepted command in FIFO order and acknowledges its sequence", () => {
  const plugin = getServerGamePlugin("2048-blitz")!;
  const state = plugin.createState(18);
  const legacy = new Blitz2048Engine(18);
  const duel = new BlitzDuel("test", 18, ["A", "B"], 0);
  const frame = start(duel)[0];
  const p = { ...packet(frame, 1), version: BLITZ_2048_AUTHORITY_VERSION };
  const times = new Map([[p.snapshot, 100]]);
  assert.throws(() => plugin.applyInput(state, { ...p, moveUp: true, moveLeft: true }, 100, times), /INPUT_SHAPE/);
  for (let i = 0; i < controls.length; i++) {
    plugin.applyInput(state, { ...p, seq: i + 1, [controls[i]]: true }, 100, times);
  }
  for (let i = 0; i < controls.length; i++) {
    legacy.update(1 / 60, { [controls[i]]: true });
    plugin.tick(state, 1 / 60, 100);
    const snapshot = plugin.serializeSnapshot(state, frame);
    assert.equal(snapshot.blitzAck, i + 1);
    assert.deepEqual(snapshot.board, legacy.board);
    assert.equal(snapshot.score, legacy.score);
  }
});

test("duel validates binding, time, epoch and order and keeps terminal state immutable", () => {
  const duel = new BlitzDuel("test", 42, ["A", "B"], 0, 60);
  const playing = start(duel);
  const original = playing[0];
  duel.accept(0, { ...packet(original, 2, "up"), version: "old" }, 3055);
  duel.accept(0, { ...packet(original, 2, "up"), sessionId: "bad" }, 3055);
  duel.accept(0, { ...packet(original, 2, "up"), score: 9 } as AuthorityControls, 3055);
  duel.accept(0, packet(original, 2, "up"), 3553);
  assert.equal(duel.advance(3553)?.frames?.[0].blitzAck, undefined);
  const frame = duel.advance(3602)?.frames?.[0];
  assert.ok(frame);
  duel.accept(0, packet(frame, 2, "left"), 3610);
  duel.accept(0, packet(frame, 2, "up"), 3611);
  duel.accept(0, packet(frame, 3, "right"), 3612);
  assert.equal(duel.advance(3620)?.frames?.[0].blitzAck, 3);

  duel.rebind(0);
  const rebound = duel.advance(3625)?.frames?.[0];
  assert.ok(rebound);
  assert.equal(rebound.epoch, 2);
  duel.accept(0, packet(frame, 4, "down"), 3626);
  duel.accept(0, packet(rebound, 1, "down"), 3627);
  assert.equal(duel.advance(3630)?.frames?.[0].blitzAck, 1);

  const nearDeadline = duel.advance(63050)?.frames?.[0];
  assert.ok(nearDeadline);
  duel.accept(0, packet(nearDeadline, 2, "up"), 63052);
  const terminal = duel.advance(63052);
  assert.equal(terminal?.done, true);
  assert.deepEqual(terminal?.frames?.[0].blitzHistory, [
    { dir: "left", ms: 558 },
    { dir: "right", ms: 560 },
    { dir: "down", ms: 575 },
  ]);
  assert.equal(terminal?.frames?.[0].blitz?.elapsed, 60000);
  assert.equal(terminal?.frames?.[1].blitz?.cause, "time");
  assert.equal(terminal?.frames?.[1].blitzHistory?.length, 0);
  duel.accept(0, packet(nearDeadline, 3, "up"), 63053);
  assert.equal(duel.advance(64000), undefined);
});

test("missing compatible ready packet aborts the duel", () => {
  const duel = new BlitzDuel("test", 18, ["A", "B"], 0);
  const initial = duel.advance(0)?.frames?.[0];
  assert.ok(initial);
  duel.accept(0, packet(initial, 1), 15_000);
  assert.equal(duel.advance(15_000)?.timeout, true);
});

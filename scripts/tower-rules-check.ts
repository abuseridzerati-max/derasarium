import assert from 'node:assert/strict'
import { TowerRun, projectBlock } from '../games/stack-tower/rules'
import { TowerDuel } from '../packages/server/src/matchmaking/towerDuel'
import { STACK_DUEL_VERSION, type AuthorityControls, type AuthoritySnapshot } from '@derasarium/shared'

let passed = 0
function check(label: string, run: () => void) {
  run()
  console.log('PASS ' + label)
  passed++
}

function seek(run: TowerRun, target = 0) {
  for (let i = 0; i < 500; i++) {
    const state = run.snapshot()
    const top = state.blocks.at(-1)!
    const dimension = state.axis === 'x' ? top.w : top.d
    const ratio = Math.abs(state.active[state.axis] - top[state.axis]) / dimension
    if (Math.abs(ratio - target) <= 0.05) return state
    run.step()
  }
  throw new Error('Target alignment was unreachable')
}

const stage = 'stack-rules'
const binding = (f: AuthoritySnapshot, seq: number): AuthorityControls => ({
  sessionId: stage, instanceId: stage, matchId: stage, gameId: 'stack-tower',
  version: STACK_DUEL_VERSION, nonce: '', epoch: f.epoch, seq, snapshot: f.seq,
})
const drop = (f: AuthoritySnapshot, seq: number, tick = f.stack!.tick): AuthorityControls => ({
  ...binding(f, seq), drop: true, stackLevel: f.stack!.active.level, stackTick: tick,
})
const frame = (duel: TowerDuel, now: number) => duel.advance(now)!.frames!
function ready(duel: TowerDuel) {
  const readyFrames = frame(duel, 0)
  readyFrames.forEach((f, i) => duel.accept(i, binding(f, 1), 1))
  const countdown = frame(duel, 50)
  assert.equal(countdown[0].startAt, countdown[1].startAt)
  return 3050
}

check('seeded starts alternate axes and project through multiple bounces', () => {
  const left = new TowerRun(42)
  const right = new TowerRun(42)
  const initial = left.snapshot()
  for (let i = 0; i < 400; i++) {
    left.step()
    right.step()
  }
  assert.deepEqual(left.snapshot(), right.snapshot())
  assert.ok(Math.abs(left.snapshot().active.x - projectBlock(initial, 400).x) < 1e-8)
  assert.deepEqual(initial.blocks[0], {x: 0, z: 0, w: 300, d: 300, level: 0})
  seek(left)
  left.step(true)
  assert.equal(left.snapshot().axis, 'z')
  assert.equal(left.snapshot().active.level, 2)
})

check('perfect scores include capped streak and stacked height bonuses', () => {
  const run = new TowerRun(9)
  let expected = 0
  for (let level = 1; level <= 50; level++) {
    seek(run)
    run.step(true)
    expected += 150 + Math.min(200, 25 * (level - 1))
    if (level % 10 === 0) expected += 250
    if (level % 50 === 0) expected += 500
  }
  const state = run.snapshot()
  assert.equal(state.score, expected)
  assert.equal(state.perfects, 50)
  assert.equal(state.best, 50)
  assert.equal(state.recoveries, 0)
  assert.equal(state.blocks.length, 32)
  assert.ok(state.meanError >= 0 && state.meanError <= 15)
})

check('exact overlap produces discarded geometry and a centered recovery', () => {
  const run = new TowerRun(7)
  const before = seek(run, 0.3)
  run.step(true)
  const placed = run.snapshot().last!
  assert.ok(placed.trim)
  assert.ok(Math.abs(placed.block.w + placed.trim.w - 300) < 1e-8)
  assert.equal(placed.block.w, 300 - Math.abs(before.active.x))
  for (let i = 0; i < 7; i++) {
    seek(run)
    run.step(true)
  }
  const recovered = run.snapshot()
  assert.equal(recovered.recoveries, 1)
  assert.equal(recovered.last!.block.w, placed.block.w + 15)
  assert.equal(recovered.last!.block.x, placed.block.x)
})

check('narrow runs remain playable and reject sub-minimum overlaps', () => {
  const run = new TowerRun(3, 1, false)
  for (let i = 0; i < 4; i++) {
    seek(run, 0.65)
    run.step(true)
  }
  assert.ok(run.snapshot().blocks.at(-1)!.w < 45)
  for (let i = 0; i < 8; i++) {
    seek(run)
    run.step(true)
    assert.equal(run.snapshot().last!.grade, 'perfect')
  }
  seek(run, 0.97)
  run.step(true)
  assert.equal(run.snapshot().last!.grade, 'miss')
  assert.equal(run.snapshot().over, true)
})

check('ready requires the seat binding and cannot be triggered by drop', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0)
  const frames = frame(duel, 0)
  duel.accept(0, drop(frames[0], 2), 10)
  duel.accept(0, {...binding(frames[0], 3), nonce: 'wrong'}, 10)
  duel.accept(1, binding(frames[1], 1), 10)
  assert.equal(frame(duel, 50)[0].startAt, null)
  assert.equal(duel.advance(15_001)?.timeout, true)
})

check('180 ms of latency still resolves the alignment at the tap tick', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0)
  const start = ready(duel)
  const elapsed = 900
  const tap = frame(duel, start + elapsed)
  assert.deepEqual(tap[0].stack, tap[1].stack)
  duel.accept(0, drop(tap[0], 2), start + elapsed + 180)
  duel.accept(1, drop(tap[1], 2), start + elapsed)
  const result = frame(duel, start + elapsed + 181)
  assert.equal(result[0].stackAck, 2)
  assert.equal(result[1].stackAck, 2)
  assert.deepEqual(result[0].stack!.last, result[1].stack!.last)
})

check('invalid level, sequence, version, cited frame and timing cannot place', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0)
  const start = ready(duel)
  const f = frame(duel, start + 900)[0]
  const input = drop(f, 2)
  for (const invalid of [
    {...input, stackLevel: 2},
    {...input, seq: 1},
    {...input, seq: 2.5},
    {...input, version: 'wrong'},
    {...input, snapshot: f.seq + 1},
    {...input, epoch: f.epoch + 1},
    {...input, stackTick: f.stack!.tick + 20},
    {...input, stackTick: f.stack!.tick - 1},
  ]) duel.accept(0, invalid, start + 900)
  duel.accept(0, input, start + 1200)
  const next = frame(duel, start + 1201)[0]
  assert.equal(next.stackAck, undefined)
  assert.equal(next.stack!.active.level, 1)
  duel.accept(0, drop(next, 2), start + 1201)
  duel.accept(0, drop(next, 3), start + 1202)
  const placed = frame(duel, start + 1260)[0]
  assert.equal(placed.stackAck, 2)
  assert.equal(placed.stack!.active.level, 2)
})

check('a finished seat remains immutable across a rebind and watches the live rival', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0)
  const start = ready(duel)
  const opening = frame(duel, start)
  duel.accept(0, drop(opening[0], 2), start)
  const later = frame(duel, start + 900)
  assert.equal(later[0].gameOver, true)
  assert.equal(later[0].stackRival!.finished, false)
  duel.rebind(0)
  duel.accept(0, drop(later[0], 3), start + 900)
  duel.accept(1, drop(later[1], 2), start + 900)
  const rebound = frame(duel, start + 950)[0]
  assert.equal(rebound.epoch, later[0].epoch + 1)
  assert.deepEqual(rebound.stack, later[0].stack)
  assert.equal(rebound.stackAck, later[0].stackAck)
  assert.equal(rebound.stackRival!.height, 1)
})

check('active inactivity produces a terminal frame before long deadlines', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0, undefined, 120)
  const start = ready(duel)
  const opening = frame(duel, start)
  assert.equal(opening[0].ticksRemaining, 7200)
  const finish = duel.advance(start + 20_000)
  assert.equal(finish?.done, true)
  assert.ok(finish?.frames?.every((f) => f.gameOver && f.stack!.over))
  assert.equal(duel.advance(start + 20_050), undefined)
})

check('training slows the same seeded motion and recovery can be disabled', () => {
  const regular = new TowerRun(7)
  const training = new TowerRun(7, 0.5, false)
  assert.equal(training.snapshot().velocity, regular.snapshot().velocity / 2)
  seek(training, 0.3)
  training.step(true)
  const before = training.snapshot().blocks.at(-1)!
  for (let i = 0; i < 7; i++) {
    seek(training)
    training.step(true)
  }
  const end = training.snapshot()
  assert.equal(end.recoveries, 0)
  assert.equal(end.blocks.at(-1)!.w, before.w)
})

check('expired snapshot bindings and actions at the exact deadline are rejected', () => {
  const duel = new TowerDuel(stage, 4, ['A', 'B'], 0, 1, 60)
  const start = ready(duel)
  const opening = frame(duel, start)
  duel.accept(0, drop(opening[0], 2), start)
  const recent = frame(duel, start + 900)
  assert.equal(recent[1].ticksRemaining, 6)
  duel.accept(1, drop(opening[1], 2, 54), start + 900)
  duel.accept(1, drop(recent[1], 2), start + 1_000)
  const terminal = frame(duel, start + 1_000)
  assert.equal(terminal[1].stackAck, undefined)
  assert.equal(terminal[1].score, 0)
  assert.equal(terminal[1].gameOver, true)
  assert.equal(terminal[1].ticksRemaining, 0)
})

check('snapshots cannot mutate authoritative locked blocks or trim', () => {
  const run = new TowerRun(7)
  seek(run, 0.3)
  run.step(true)
  const pristine = run.snapshot()
  const leaked = run.snapshot()
  leaked.blocks[0].w = 0
  leaked.active.d = 0
  leaked.last!.block.x = 10000
  leaked.last!.trim!.w = 0
  assert.deepEqual(run.snapshot(), pristine)
})

console.log(`Tower rules: ${passed} passed, 0 failed`)


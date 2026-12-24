import assert from 'node:assert/strict'
import {
  claim,
  classic,
  saveClassic,
  saveSnake,
  snakeBook,
  snakeBadges,
  templeSeed,
  type Tape,
} from '../packages/client/src/lib/snakeProgress'
import { initial, lessonState, markers, playback } from '../packages/client/src/game-loader/snakeSession'
const example: Tape = {
  seed: 17,
  ticks: 9,
  events: [
    { tick: 9, dir: 'up' },
    { tick: 9, dir: 'left' },
  ],
  durationSec: 0,
}
const p = 'playerA',
  q = 'playerB'
saveClassic(p, example)
assert.equal(classic(q), null)
assert.deepEqual(classic(p), example)
console.log('PASS Classic stored separately by identity')
assert.ok(claim(p, 250))
assert.ok(!claim(p, 250))
assert.ok(claim(q, 250))
assert.notEqual(templeSeed(250), templeSeed(251))
console.log('PASS Daily seed and first attempt')
const r = {
  mode: 'Duel',
  score: 400,
  gold: 1,
  speed: 7,
  apples: 1,
  outcome: 'win',
  id: '1',
  cause: 'wall',
  tape: example,
}
saveSnake(p, r)
saveSnake(p, r)
saveSnake(p, { ...r, id: '2', mode: 'Daily retry', score: 999 })
assert.equal(snakeBook(p).wins, 1)
assert.equal(snakeBook(p).score, 400)
assert.equal(snakeBadges(snakeBook(p)).length, 15)
assert.equal(snakeBook(q).history.length, 0)
console.log('PASS Duel deduplication, 15 badges, retries excluded')
for (const i of [0, 1, 3, 4, 5, 6]) {
  const t: Tape = { ...example, ticks: 0, lesson: i, fixedStep: 14, events: [{ tick: 0, dir: 'up' }] }
  const g = initial(t)
  g.queueTurn('up')
  if (i === 3 || i === 4) {
    g.queueTurn('left')
    t.events.push({ tick: 0, dir: 'left' })
  }
  let outcome = ''
  for (let n = 0; n < 120 && !outcome; n++) {
    g.update(1 / 60, {})
    outcome = lessonState(g, t)
  }
  assert.equal(outcome, 'Lesson complete', 'lesson ' + i)
}
console.log('PASS Six targeted steering and pickup drills')
const t: Tape = { ...example, lesson: 6, ticks: 180, fixedStep: 14, events: [{ tick: 0, dir: 'up' }] }
const seek = playback(t)
assert.equal(seek(180).score, 300)
assert.equal(seek(1).score, 0)
assert.equal(seek(180).endCause, 'wall')
assert.deepEqual(
  markers(t).map((m) => m.text),
  ['Gold', 'Hit the wall'],
)
console.log('PASS Replay scrubbing and markers')
const restored = playback(classic(p)!)(example.ticks)
for (let i = 0; i < 18; i++) restored.update(1 / 60, {})
assert.equal(restored.direction, 'left', 'Both pending turns survive a save at the current tick')
console.log('PASS Classic restores both pending turns')

const late: Tape = {
  ...example,
  lesson: 4,
  fixedStep: 14,
  ticks: 42,
  events: [
    { tick: 0, dir: 'up' },
    { tick: 14, dir: 'left' },
  ],
}
const slow = playback(late)
const lateResult = [lessonState(slow(28), late), lessonState(slow(42), late)]
const fast = { ...late, events: late.events.map((e) => ({ ...e, tick: e.tick === 14 ? 13 : 0 })) }
const earlyResult = lessonState(playback(fast)(28), fast)
const name = 'daily-history'
for (let day = 100; day <= 106; day++) {
  assert.ok(claim(name, day))
  saveSnake(name, { ...r, mode: 'Daily', id: String(day), day, score: 0 })
  saveSnake(name, { ...r, mode: 'Daily', id: 'dup' + day, day, score: 0 })
}
assert.ok(claim(name, 167))
const daily = snakeBadges(snakeBook(name)).slice(11, 13)
console.log(
  'Separate turns',
  lateResult,
  'retained daily progress',
  daily.map((b) => b.value),
)
assert.deepEqual(lateResult, ['', 'Try again'])
assert.equal(earlyResult, 'Lesson complete')
console.log('PASS Double turn distinguishes the last buffered tick from the next interval')
assert.deepEqual(
  daily.map((b) => b.value),
  [7, 7],
)
assert.ok(!Object.hasOwn(snakeBook(name).days, 100))
console.log('PASS Earned daily badges survive history expiry without duplicate credit')

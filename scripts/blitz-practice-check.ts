import { getServerGamePlugin } from '../packages/server/src/games/registry'
import { blitzChannel } from '../packages/client/src/game-loader/blitzChannel'
import assert from 'node:assert/strict'
import { BlitzRun } from '../games/2048-blitz/rules'
import { directions, hint, lessonBoard, lessons, solved } from '../games/2048-blitz/tutorial'
import {
  blitzBadges,
  blitzBook,
  claimDaily,
  dailySeed,
  keepClassic,
  resumeClassic,
  saveBlitz,
} from '../packages/client/src/lib/blitzProgress'
const day = 21000,
  seed = dailySeed(day)
assert.notEqual(seed, dailySeed(day + 1))
assert.equal(claimDaily('guest', day), true)
assert.equal(claimDaily('guest', day), false)
assert.equal(claimDaily('account', day), true)
console.log('PASS daily claims isolated per player and UTC board')
const events = directions.map((dir, i) => ({ dir, ms: i * 113 }))
const game = new BlitzRun(seed, 0)
for (const e of events) game.move(e.dir, e.ms)
const tape = { seed, events, elapsed: 400, duration: 0 }
keepClassic('guest', tape)
assert.equal(resumeClassic('account'), null)
const from = resumeClassic('guest')!
const restored = new BlitzRun(from.seed, from.duration)
for (const e of from.events) restored.move(e.dir, e.ms)
for (const dir of directions) {
  game.move(dir, 500)
  restored.move(dir, 500)
}
assert.deepEqual(game.snapshot(), restored.snapshot())
keepClassic('guest', null)
assert.equal(resumeClassic('guest'), null)
console.log('PASS Classic replay restores both board and spawn stream')
const state = game.snapshot()
for (const mode of ['Training', 'Tutorial', 'Daily retry'])
  saveBlitz('guest', { id: 'x', state, tape, mode, won: true })
assert.equal(blitzBook('guest').ids.length, 0)
saveBlitz('guest', { id: 'daily', state, tape, mode: 'Daily', day })
saveBlitz('guest', { id: 'retry', state: { ...state, score: 100000 }, tape, mode: 'Daily', day })
assert.equal(blitzBook('guest').days[day], state.score)
assert.equal(blitzBook('account').days[day], -1)
console.log('PASS assisted runs and daily retries cannot replace records')
for (let i = 0; i < 10; i++) saveBlitz('guest', { id: String(i), state, tape, mode: 'Duel', won: true })
saveBlitz('guest', { id: '9', state, tape, mode: 'Duel', won: true })
const r = blitzBook('guest')
assert.equal(r.history.length, 5)
assert.equal(r.wins, 10)
assert.equal(blitzBadges(r).length, 15)
assert.equal(blitzBook('account').wins, 0)
console.log('PASS bounded local replay history, 15 badges and unique duel awards')
for (let i = 0; i < lessons.length; i++) {
  const run = new BlitzRun(42, i === 8 ? 20000 : 0, lessonBoard(i))
  const seen = new Set<(typeof directions)[number]>()
  let ok = false
  for (const dir of i === 0 ? directions : [directions[[1, 2, 4, 6, 8].includes(i) ? 0 : i === 5 ? 1 : 2]]) {
    if (run.move(dir, 300)) seen.add(dir)
    ok = solved(i, run.snapshot(), seen, dir)
  }
  assert.ok(ok, 'lesson ' + (i + 1))
}
assert.equal(hint(lessonBoard(2)).cells.length, 4)
console.log('PASS nine interactive lessons solvable and hints identify merge sources')

const plugin = getServerGamePlugin('2048-blitz')!
const idle = plugin.createState(101)
const neutral = { moveUp: false, moveRight: false, moveDown: false, moveLeft: false }
const binding = {
  gameId: '2048-blitz',
  sessionId: 's',
  instanceId: 'i',
  matchId: 'm',
  nonce: 'n',
  version: plugin.authorityVersion,
  epoch: 1,
}
// Simulate the opponent thinking for the entire reconnect grace. The authority
// considers the remaining player healthy only for 1s after a valid input.
for (let seq = 1; seq <= 200; seq++) {
  const now = seq * 50
  const channel = blitzChannel(neutral, 0, false)
  if (channel === 'heartbeat')
    plugin.applyInput(idle, { ...binding, seq, snapshot: seq }, now, new Map([[seq, now]]))
  plugin.tick(idle, 1 / 60, now)
}
assert.ok(
  10001 - plugin.getLastInputAt(idle) < 1000,
  'idle survivor must qualify for RECONNECT_EXPIRED instead of NETWORK_UNCERTAIN',
)
const untouched = plugin.serializeSnapshot(idle, {} as import('@derasarium/shared').AuthoritySnapshot)
assert.equal(untouched.blitzAck, undefined)
assert.equal(untouched.blitz?.moves, 0)
assert.equal(untouched.blitz?.invalid, 0)
assert.equal(blitzChannel({ ...neutral, moveUp: true }, 10, false), 'move')
assert.equal(blitzChannel(neutral, 450, false), 'skip')
console.log(
  'PASS tournament idle heartbeat preserves reconnect health without moves or fake acknowledgements',
)

import assert from 'node:assert/strict'
import { StackTowerEngine } from '../games/stack-tower/engine'
import { getServerGamePlugin } from '../packages/server/src/games/registry'
import { saveTower, towerBook } from '../packages/client/src/lib/towerProgress'
import { TowerRun } from '../games/stack-tower/rules'
import { validateFriendMatchRules, type AuthoritySnapshot } from '@derasarium/shared'
const engine = new StackTowerEngine(17)
engine.tower[0].width = 6
Object.assign(engine.activeBlock, { width: 6, x: engine.tower[0].x + 7 })
assert.equal(engine.update(0, { drop: true }), 'collision')
console.log('PASS Classic requires contact even on the narrowest blocks')
const plugin = getServerGamePlugin('stack-tower')!
const state = plugin.createState(17)
state.engine.activeBlock.x = state.engine.tower[0].x
plugin.serializeSnapshot(state, { seq: 1, state: 'ACTIVE' } as AuthoritySnapshot)
const tap = {
  gameId: 'stack-tower',
  matchId: 'm',
  sessionId: 's',
  instanceId: 'i',
  version: plugin.authorityVersion,
  nonce: '',
  seq: 1,
  snapshot: 1,
  epoch: 1,
  stackLevel: 1,
  drop: true,
}
const times = new Map([[1, 100]])
for (let i = 0; i < 6; i++) plugin.tick(state, 1 / 60, 100 + 16 * i)
plugin.applyInput(state, tap, 200, times)
plugin.tick(state, 1 / 60, 216)
assert.equal(state.engine.perfectStreak, 1)
plugin.applyInput(state, { ...tap, seq: 2 }, 220, times)
plugin.tick(state, 1 / 60, 232)
assert.equal(state.engine.gameOver, false)
assert.equal(state.engine.blocksPlaced, 1)
console.log('PASS Classic resolves the displayed position once across duplicate taps')
for (const durationSec of [60, 90, 120, 61])
  assert.equal(validateFriendMatchRules('stack-tower', { durationSec }).ok, durationSec !== 61)
console.log('PASS Duel durations use the server whitelist')
const stats = new TowerRun(1).snapshot()
for (const mode of ['Tutorial', 'Precision', 'Duel', 'Duel'])
  saveTower('guest', { id: '1', mode, won: true, stats })
assert.equal(towerBook('guest').wins, 1)
assert.deepEqual(Object.keys(towerBook('guest').bests), ['Duel'])
assert.equal(towerBook('another').wins, 0)
console.log('PASS Assisted runs excluded and duel awards deduplicated per identity')

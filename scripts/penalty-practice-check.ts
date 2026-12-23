import assert from 'node:assert/strict'
import { PenaltyClashEngine, type Training } from '../games/penalty-clash/engine'
import { penaltyProgress, savePenalty } from '../packages/client/src/lib/penaltyProgress'
let n = 0
function check(label: string, pass: boolean) {
  assert.ok(pass, label)
  n++
  console.log('PASS ' + label)
}
function ticks(e: PenaltyClashEngine, frames: number) {
  for (let i = 0; i < frames; i++) e.update(1 / 60)
}
for (const m of ['Shooting', 'Goalkeeping', 'Pressure', 'Tutorial', 'Shootout'] as Training[]) {
  const e = new PenaltyClashEngine(152, m, 2)
  for (let i = 0; i < 60 * 200 && !e.gameOver; i++) {
    const s = e.state
    if (s.phase === 'aiming') {
      const t = s.serverTimeMs - s.phaseStartedAtMs
      if (s.shooterSeat === 'p1') {
        if (t < 50) e.act('charge')
        else if (t >= 700 && t < 760) e.act('release', 0.78, 0.74)
        else if (t >= 1300) e.act('strike')
      } else e.act('dive', 0, 0.4)
    } else if (s.phase === 'replay') e.act('skip')
    e.update(1 / 60)
  }
  check(m + ' completes', e.gameOver)
  check(
    m + ' has one record per turn',
    e.history.every((k, i) => k.kickIndex === i),
  )
  if (m === 'Shooting' || m === 'Goalkeeping')
    check(
      m + ' provides five consecutive turns in the selected role',
      e.history.length === 5 && e.history.every((k) => k.shooter === (m === 'Shooting' ? 'p1' : 'p2')),
    )
  else
    check(
      m + ' alternates roles',
      e.history.every((k, i) => k.shooter === (i % 2 ? 'p2' : 'p1')),
    )
  if (m === 'Tutorial') check('Both roles taught', e.history.length === 2)
  if (m === 'Shootout') {
    const run = {
      history: e.history,
      seat: 'p1' as const,
      full: true,
      won: e.state.winnerSeat === 'p1',
      id: 'one',
    }
    savePenalty('guest', run)
    const before = penaltyProgress('guest')
    savePenalty('guest', run)
    check('Double receipt is idempotent', JSON.stringify(before) === JSON.stringify(penaltyProgress('guest')))
    check(
      'Records stay local to identity',
      penaltyProgress('account').every((a) => !a.value) && before.some((a) => a.value > 0),
    )
  }
}
const e = new PenaltyClashEngine(88)
ticks(e, 605)
check('Practice inactivity always misses', e.history[0]?.timedOut === true && !e.history[0].scored)
e.reset()
e.act('charge')
ticks(e, 33)
e.act('release', 0.76, 0.65)
ticks(e, 36)
e.act('strike')
check(
  'Contact locks aim and timing',
  e.shot?.aimX === 0.76 && e.shot.timingGrade === 'perfect' && Math.abs(e.shot.power - 0.5) < 0.001,
)
ticks(e, 25)
check('Flight persists before impact', e.state.phase === 'flight' && !!e.state.ball && !e.history.length)
console.log(n + ' practice checks completed')

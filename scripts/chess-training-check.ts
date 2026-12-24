import assert from 'node:assert/strict'
import { validateFen } from 'chess.js'
import {
  chessAt, chessDailyLabel, dailyChessPosition, drillMoves, immediateMates, mateDrills,
  tactics, trainingMoves, trainingStep, utcChessDay,
} from '../packages/client/src/game-loader/chessTraining.ts'

const positions = [...tactics, ...mateDrills]

for (const tactic of tactics) {
  assert.equal(validateFen(tactic.fen).ok, true)
  assert.equal(tactic.line.length, 3)
  const game = chessAt([], tactic.fen)
  const initial = game.move(tactic.line[0], { strict: true })
  assert.match(initial.san, /\+$/)
  const answer = chessAt(tactic.line.slice(0, 2), tactic.fen).move(tactic.line[2], { strict: true })
  assert.ok(answer.captured)
  for (const reply of game.moves()) {
    const variation = chessAt([initial.san, reply], tactic.fen)
    const capture = variation.moves({ verbose: true }).find(move =>
      move.from === answer.from && move.to === answer.to && move.captured === answer.captured,
    )
    assert.ok(capture, `${tactic.id}: no material-winning continuation after ${reply}`)
  }
  const first = trainingStep(tactic, [], initial)
  assert.ok(first)
  assert.deepEqual(first, { moves: tactic.line.slice(0, 2), solved: false })
  assert.deepEqual(trainingStep(tactic, first.moves, answer), { moves: tactic.line, solved: true })
  console.log(`PASS chess tactic ${tactic.id} has a legal line and wins material against every reply`)
}

for (const drill of mateDrills) {
  assert.equal(validateFen(drill.fen).ok, true)
  const start = chessAt([], drill.fen)
  const roots = drillMoves(start, drill.mateIn)
  assert.ok(roots.length)
  assert.equal(start.fen(), drill.fen)

  if (drill.mateIn === 2) assert.equal(immediateMates(start).length, 0)
  for (const root of roots) {
    const step = trainingStep(drill, [], root)
    assert.ok(step)
    if (drill.mateIn === 1) {
      assert.equal(step.solved, true)
      assert.equal(chessAt(step.moves, drill.fen).isCheckmate(), true)
      continue
    }

    assert.equal(step.solved, false)
    const position = chessAt([root.san], drill.fen)
    const responses = position.moves()
    assert.ok(responses.length)
    for (const reply of responses) {
      const mates = trainingMoves(drill, [root.san, reply])
      assert.ok(mates.length, `${drill.id}: no forced mate after ${reply}`)
      for (const mate of mates) {
        const finish = trainingStep(drill, [root.san, reply], mate)
        assert.equal(finish?.solved, true)
        assert.equal(chessAt([root.san, reply, mate.san], drill.fen).isCheckmate(), true)
      }
    }
  }
  console.log(`PASS chess drill ${drill.id} accepts every mate in ${drill.mateIn}`)
}

const promotion = mateDrills.find(drill => drill.id === 'promotion')!
assert.deepEqual(trainingMoves(promotion, []).map(move => move.promotion).sort(), ['q', 'r'])
assert.equal(trainingStep(promotion, [], { from: 'e7', to: 'e8', promotion: 'n' }), null)
console.log('PASS chess promotion accepts queen and rook mate and rejects knight promotion')

const fork = tactics.find(tactic => tactic.id === 'knight-fork')!
assert.ok(chessAt([], fork.fen).moves().includes('Nf6+'))
assert.equal(trainingStep(fork, [], { from: 'd5', to: 'f6' }), null)
assert.equal(trainingStep(fork, [], { from: 'd5', to: 'h1' }), null)
console.log('PASS chess training keeps the position unchanged after a wrong or illegal move')

const currentDay = utcChessDay(Date.parse('2026-12-24T00:00:00.000Z'))
assert.equal(utcChessDay(Date.parse('2026-12-23T23:59:59.999Z')), currentDay - 1)
assert.equal(utcChessDay(Date.parse('2026-12-23T17:00:00-07:00')), currentDay)
assert.equal(chessDailyLabel(currentDay), 'December 24')
console.log('PASS chess daily challenge changes at midnight UTC')

const cycle = Array.from({ length: positions.length }, (_, offset) => dailyChessPosition(currentDay + offset).id)
assert.equal(new Set(cycle).size, positions.length)
assert.equal(dailyChessPosition(currentDay + positions.length).id, cycle[0])
assert.ok(dailyChessPosition(-1))
console.log('PASS chess daily rotation visits every training position exactly once per cycle')

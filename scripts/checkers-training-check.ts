import assert from 'node:assert/strict'
import {
  applyCheckersMovePure, createInitialCheckersBoard, evaluateCheckersTerminal, getLegalCheckersMoves,
} from '@derasarium/games/checkers/engine'
import { analyzeCheckers } from '../packages/client/src/game-loader/checkersAI'
import {
  checkersBoard, checkersPuzzles, checkersStreak, dailyCheckersPuzzle, puzzleSolutions, utcCheckersDay,
} from '../packages/client/src/game-loader/checkersTraining'

type Side = 1 | 2
type Sequence = { path: number[]; board: number[]; captured: number; crowned: boolean }
const other = (side: Side): Side => side === 1 ? 2 : 1

// Independently walk the engine's public hop API, including forced continuation.
function completePaths(board: number[], side: Side, chain: number | null = null): Sequence[] {
  return getLegalCheckersMoves(board, side, chain).flatMap(({ from, to }) => {
    const after = [...board]
    const hop = applyCheckersMovePure(after, side, chain, from, to)
    assert.ok(hop.ok)
    if (hop.nextPlayer !== side) return [{ path: [from, to], board: after, captured: Number(hop.captured), crowned: hop.crowned }]
    return completePaths(after, side, to).map(rest => ({
      ...rest, path: [from, ...rest.path], captured: Number(hop.captured) + rest.captured,
    }))
  })
}

function beatsDefense(after: number[], side: Side, turns: number): boolean {
  const opponent = other(side)
  const end = evaluateCheckersTerminal(after, opponent, null, 0)
  if (end.ended) return end.winner === side
  if (turns < 2) return false
  return completePaths(after, opponent).every(response =>
    completePaths(response.board, side).some(finish => beatsDefense(finish.board, side, turns - 1)))
}

async function main() {
  const boards = new Set<string>()
  const ids = new Set<string>()
  const goals = new Set<string>()
  let passed = 0
  function pass(label: string) {
    passed++
    console.log('PASS ' + label)
  }

  for (const puzzle of checkersPuzzles) {
    const { board, pieces, side, solution, objective } = puzzle
    assert.equal(board.length, 64)
    const tokens = pieces.split(' ')
    assert.ok(tokens.every(token => /^[a-h][1-8][rRbB]$/.test(token)))
    assert.equal(new Set(tokens.map(token => token.slice(0, 2))).size, tokens.length)
    assert.ok(board.every((piece, square) => !piece || ((Math.floor(square / 8) + square % 8) % 2 === 1)))
    assert.ok(board.slice(0, 8).every(piece => piece !== 1))
    assert.ok(board.slice(56).every(piece => piece !== 3))
    for (const perspective of [board.join(''), [...board].reverse().map(piece => [0, 3, 4, 1, 2][piece]).join('')]) {
      assert.ok(!boards.has(perspective), puzzle.id + ' has a duplicate or reversed position')
    }
    boards.add(board.join(''))
    assert.ok(!ids.has(puzzle.id))
    ids.add(puzzle.id)
    goals.add(JSON.stringify(objective))

    const moves = completePaths(board, side)
    assert.ok(moves.length > 1, puzzle.id + ' requires a meaningful choice')
    const matches = moves.filter(move => {
      if (objective.kind === 'capture') return move.captured >= objective.total
      if (objective.kind === 'crown') return move.crowned && (!objective.capture || move.captured > 0)
      if (objective.turns > 1) assert.ok(!beatsDefense(move.board, side, 1), puzzle.id + ' ends early')
      return beatsDefense(move.board, side, objective.turns)
    }).map(move => move.path)
    assert.deepEqual(matches, [solution], puzzle.id)
    assert.deepEqual(puzzleSolutions(board, side, objective), matches)
    pass('position ' + puzzle.title)
  }

  assert.ok(boards.size >= 30)
  assert.ok(goals.size >= 7)
  const day = utcCheckersDay(Date.UTC(2026, 9, 1, 23, 59, 59))
  assert.equal(utcCheckersDay(Date.UTC(2026, 9, 2)), day + 1)
  assert.equal(new Set(checkersPuzzles.map((_, n) => dailyCheckersPuzzle(day + n).id)).size, checkersPuzzles.length)
  assert.equal(dailyCheckersPuzzle(day + checkersPuzzles.length), dailyCheckersPuzzle(day))
  assert.equal(checkersStreak([day, day - 1, day - 2, day - 4], day), 3)
  assert.equal(checkersStreak([day, day - 1, day - 2, day - 4], day + 1), 3)
  assert.equal(checkersStreak([day, day - 1, day - 2, day - 4], day + 2), 0)
  pass('UTC rollover, daily rotation and consecutive streaks')

  for (let level = 1; level <= 5; level++) {
    const board = createInitialCheckersBoard()
    const original = [...board]
    const chosen = await analyzeCheckers(board, 1, null, level, new AbortController().signal)
    assert.ok(completePaths(board, 1).some(move => move.path.join() === chosen.join()))
    assert.deepEqual(board, original)
    pass('bot level ' + level + ' chooses a legal full turn without mutating its input')
  }

  const chainBoard = checkersBoard('d6b d4B f4R d2b f2B e1r')
  const jump = applyCheckersMovePure(chainBoard, 1, null, 60, 42)
  assert.ok(jump.ok && jump.nextChainFromIdx === 42)
  const continuation = await analyzeCheckers(chainBoard, 1, 42, 5, new AbortController().signal)
  assert.ok(completePaths(chainBoard, 1, 42).some(move => move.path.join() === continuation.join()))
  pass('mid-chain analysis returns a full continuation')

  const finish = checkersPuzzles.find(puzzle => puzzle.title === 'King Opposition')
  assert.ok(finish)
  assert.deepEqual(await analyzeCheckers(finish.board, finish.side, null, 5, new AbortController().signal), finish.solution)
  pass('Grandmaster finds a forced two-turn win')

  const abort = new AbortController()
  abort.abort()
  await assert.rejects(analyzeCheckers(createInitialCheckersBoard(), 1, null, 5, abort.signal), { name: 'AbortError' })
  pass('aborted analysis rejects')
  console.log(passed + ' passed, 0 failed')
}

void main().catch(error => {
  console.error('FAIL', error)
  process.exitCode = 1
})

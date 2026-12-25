import assert from 'node:assert/strict'
import { test as nodeTest } from 'node:test'
import { findDropRow, findWinningCells } from '../games/connect-4/engine'
import { suggestColumn } from '../packages/client/src/game-loader/connectAI'
import { searchConnect } from '../packages/client/src/game-loader/connectSearch'
import {
  connectPuzzleChoices, connectPuzzleReply, connectPuzzles, connectStreak, dailyConnectPuzzle, explainConnectPuzzle,
} from '../packages/client/src/game-loader/connectTraining'

type Side = 1 | 2
type Move = { col: number; board: number[]; win: boolean }
const other = (side: Side): Side => side === 1 ? 2 : 1
const columns = [0, 1, 2, 3, 4, 5, 6]
const ordered = (values: readonly number[]) => [...values].sort((a, b) => a - b)

function test(name: string, run: () => void | Promise<void>) {
  nodeTest(name, async () => {
    await run()
    console.log('PASS ' + name)
  })
}

function moves(board: readonly number[], side: Side): Move[] {
  return columns.flatMap(col => {
    const row = findDropRow(board, col)
    if (row < 0) return []
    const next = [...board]
    next[row * 7 + col] = side
    return [{ col, board: next, win: Boolean(findWinningCells(next, side)) }]
  })
}

function force(board: readonly number[], toMove: Side, winner: Side, limit: number): boolean {
  if (limit === 0) return false
  const options = moves(board, toMove)
  if (!options.length) return false
  return toMove === winner
    ? options.some(move => move.win || force(move.board, other(toMove), winner, limit - 1))
    : options.every(move => !move.win && force(move.board, other(toMove), winner, limit - 1))
}

function firstForcedWin(board: readonly number[], side: Side): number[] {
  const available = moves(board, side)
  const empty = board.filter(cell => !cell).length
  for (let depth = 1; depth <= empty; depth += 2) {
    const wins = available.filter(move => move.win || force(move.board, other(side), side, depth - 1))
    if (wins.length) return wins.map(move => move.col)
  }
  return []
}

test('the training library has 50 unique boards in the requested categories', () => {
  const counts: Record<string, number> = {}
  const canonical = new Set<string>()
  const names = new Set<string>()
  for (const puzzle of connectPuzzles) {
    counts[puzzle.kind] = (counts[puzzle.kind] ?? 0) + 1
    const reflected = Array.from({ length: 6 }, (_, row) => puzzle.board.slice(row * 7, row * 7 + 7).reverse().join('')).join('')
    const key = [puzzle.board.join(''), reflected].sort()[0]
    assert.ok(!canonical.has(key), puzzle.id + ' mirrors an earlier board')
    assert.ok(!names.has(puzzle.id), puzzle.id + ' repeats an ID')
    canonical.add(key)
    names.add(puzzle.id)
  }
  assert.deepEqual(counts, { win: 10, block: 10, two: 10, double: 8, escape: 6, endgame: 6 })
  assert.equal(canonical.size, 50)
})

for (const puzzle of connectPuzzles) {
  test(puzzle.title + ' has a legal history and the complete answer set', () => {
    let board = Array<number>(42).fill(0)
    let active: Side = 1
    for (const col of puzzle.history) {
      const move: Move | undefined = moves(board, active).find(move => move.col === col)
      assert.ok(move)
      assert.equal(move.win, false)
      board = move.board
      active = other(active)
    }
    assert.deepEqual(board, puzzle.board)
    assert.equal(active, puzzle.side)
    const defender = other(active)
    const options = moves(board, active)
    let answers: number[]
    switch (puzzle.kind) {
      case 'win':
        answers = options.filter(move => move.win).map(move => move.col)
        break
      case 'block':
        assert.ok(moves(board, defender).some(move => move.win))
        assert.ok(!options.some(move => move.win))
        answers = options.filter(move => moves(move.board, defender).every(reply => !reply.win)).map(move => move.col)
        break
      case 'two':
      case 'double':
        assert.ok(!options.some(move => move.win))
        answers = options.filter(move => {
          if (!force(move.board, defender, active, 2)) return false
          const count = moves(move.board, active).filter(threat => threat.win).length
          return puzzle.kind === 'two' ? count < 2 : count >= 2
        }).map(move => move.col)
        break
      case 'escape':
        assert.ok(!options.some(move => move.win))
        assert.ok(!moves(board, defender).some(move => move.win))
        answers = options.filter(move => !force(move.board, defender, defender, 3)).map(move => move.col)
        assert.equal(answers.length, 1)
        break
      case 'endgame':
        assert.ok(!force(board, active, active, 3))
        answers = firstForcedWin(board, active)
        break
    }
    assert.ok(answers.length > 0)
    assert.deepEqual(ordered(puzzle.answers), answers)
    assert.deepEqual(ordered(connectPuzzleChoices(puzzle, board, 0)), answers)
    for (const answer of answers) {
      const explanation = explainConnectPuzzle(puzzle, answer)
      assert.ok(explanation.startsWith('Column ' + (answer + 1) + ' '))
      assert.ok(!explanation.includes('undefined'))
      if (puzzle.kind !== 'two' && puzzle.kind !== 'double' && puzzle.kind !== 'endgame') continue
      const first = options.find(move => move.col === answer)
      assert.ok(first)
      const defenderReplies = moves(first.board, defender)
      assert.ok(defenderReplies.some(move => move.col === connectPuzzleReply(puzzle, first.board)))
      for (const reply of defenderReplies) {
        assert.ok(!reply.win)
        const continued = connectPuzzleChoices(puzzle, reply.board, 1)
        const expected: number[] = puzzle.kind === 'endgame' ? firstForcedWin(reply.board, active)
          : moves(reply.board, active).filter(move => move.win).map(move => move.col)
        assert.ok(continued.length > 0)
        assert.deepEqual(ordered(continued), expected)
      }
    }
  })
}

test('five AI levels find immediate wins and mandatory blocks at either end of the board', () => {
  const tactical = connectPuzzles.filter(puzzle => puzzle.kind === 'win' || puzzle.kind === 'block')
  for (const puzzle of tactical) {
    const reflected = Array.from({ length: 6 }, (_, row) => puzzle.board.slice(row * 7, row * 7 + 7).reverse()).flat()
    for (let level = 1; level <= 5; level++) {
      assert.ok(puzzle.answers.includes(searchConnect(puzzle.board, puzzle.side, level)), puzzle.id)
      assert.ok(puzzle.answers.includes(6 - searchConnect(reflected, puzzle.side, level)), puzzle.id + ' mirrored')
    }
  }
})

test('worker adapter rejects an already-cancelled search and chooses a legal fallback move', async () => {
  const board = Array<number>(42).fill(0)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(suggestColumn(board, 1, 5, controller.signal), { name: 'AbortError' })
  const col = await suggestColumn(board, 1, 5, new AbortController().signal)
  assert.equal(col, 3)
})

test('daily rotation uses the complete catalogue and streaks survive until the UTC day ends', () => {
  const today = 20_000
  const days = Array.from({ length: 50 }, (_, index) => today + index)
  assert.equal(new Set(days.map(day => dailyConnectPuzzle(day).id)).size, 50)
  assert.equal(dailyConnectPuzzle(today), dailyConnectPuzzle(today + 50))
  assert.equal(connectStreak([today - 2, today, today - 1, today - 1], today), 3)
  assert.equal(connectStreak([today - 2, today - 1], today), 2)
  assert.equal(connectStreak([today - 2], today), 0)
})

test('Grandmaster sees the fastest forced win in each advanced position', () => {
  for (const puzzle of connectPuzzles.filter(puzzle => puzzle.kind === 'endgame')) {
    assert.ok(puzzle.answers.includes(searchConnect(puzzle.board, puzzle.side, 5)), puzzle.id)
  }
})

test('aborting a worker search terminates the worker', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  let started = false
  let terminated = false
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: class {
      postMessage() { started = true }
      terminate() { terminated = true }
    },
  })
  try {
    const controller = new AbortController()
    const analysis = suggestColumn(Array<number>(42).fill(0), 1, 5, controller.signal)
    assert.ok(started)
    controller.abort()
    await assert.rejects(analysis, { name: 'AbortError' })
    assert.ok(terminated)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor)
    else Reflect.deleteProperty(globalThis, 'Worker')
  }
})

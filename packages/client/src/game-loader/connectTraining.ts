import { findDropRow, findWinningCells, isBoardFull } from '@derasarium/games/connect-4/engine'
import { columnOrder, otherConnectSide, type ConnectSide } from './connectSearch'

export const connectGroups = {
  win: { title: 'Win now', objective: 'Complete a line on this move.' },
  block: { title: 'Block', objective: 'Stop the immediate win.' },
  two: { title: 'Win in two', objective: 'Force a win on your second drop.' },
  double: { title: 'Double threat', objective: 'Create two playable winning drops, then finish.' },
  escape: { title: 'Escape', objective: 'Survive the opponent’s next two turns.' },
  endgame: { title: 'Advanced endgame', objective: 'Find the fastest forced win against best defense.' },
}
type PuzzleKind = keyof typeof connectGroups
export type ConnectPuzzle = {
  id: string; kind: PuzzleKind; title: string; history: readonly number[]; board: readonly number[]
  side: ConnectSide; answers: readonly number[]
}

// The one-based game histories reconstruct reachable positions and preserve the red-first rule.
// The second sequence enumerates every accepted opening column.
const positions = {
  win: [
    ['4325553526', '4'],
    ['12353246277117', '1'],
    ['11574427', '3'],
    ['726444727564', '57'],
    ['2564624116674235', '5'],
    ['225356343736', '3'],
    ['637714446264', '6'],
    ['41564315314521', '452'],
    ['51476557747573', '7'],
    ['751625275135531443315', '2'],
  ],
  block: [
    ['64255435325', '4'],
    ['7323254513', '3'],
    ['53417654635', '5'],
    ['675454431173753', '3'],
    ['61452353476', '7'],
    ['4662427411765', '5'],
    ['5333354417566464', '4'],
    ['361556634264342', '4'],
    ['717677673571424', '5'],
    ['526777115534466717', '7'],
  ],
  two: [
    ['74325775255424466676776', '3'],
    ['1313112121666735222724', '4'],
    ['24733653776414435', '5'],
    ['767763254145755171136331', '4'],
    ['35253641771142121', '43'],
    ['5534222435664552463344651211', '3'],
    ['456253533175751231', '6'],
    ['527746557514175464424711522', '3'],
    ['46111243122362572657233', '4'],
    ['752421225362244464566675456751177711', '1'],
  ],
  double: [
    ['7266335413271226276', '57'],
    ['53773351354236', '4'],
    ['7647364173232567146', '3'],
    ['672251252153575567746632', '4'],
    ['631635375657124133', '4'],
    ['346432435124136257762336774', '5'],
    ['26552756343477544', '6'],
    ['515237762355171454434536', '4'],
  ],
  escape: [
    ['61737745212111255553521362473', '7'],
    ['147651632516512232722777141', '5'],
    ['445454445561233753233613', '1'],
    ['35215146165543753', '4'],
    ['4222124632274455633443166556', '3'],
    ['737317671245633776455326266', '5'],
  ],
  endgame: [
    ['423765362733612454132254434655567', '7'],
    ['65437512575463257143344677174335622', '21'],
    ['171271265743617254764117553653266', '3'],
    ['37542655255634717722633365312446261', '1'],
    ['565255611575134311744416423223676', '4'],
    ['131141511623266335424475343467222', '57'],
  ],
} satisfies Record<PuzzleKind, readonly (readonly [string, string])[]>

export function connectDrop(board: readonly number[], side: ConnectSide, col: number) {
  const row = findDropRow(board, col)
  if (row < 0) return undefined
  const last = row * 7 + col
  const next = [...board]
  next[last] = side
  return { board: next, last, winning: findWinningCells(next, side) }
}

const decode = (text: string) => Array.from(text, char => Number(char) - 1)

export const connectPuzzles: readonly ConnectPuzzle[] = (Object.keys(positions) as PuzzleKind[]).flatMap(kind =>
  positions[kind].map(([opening, answers], index) => {
    const history = decode(opening)
    let board = Array<number>(42).fill(0)
    let side: ConnectSide = 1
    for (const col of history) {
      const next = connectDrop(board, side, col)
      if (!next || next.winning || isBoardFull(next.board)) throw new Error('Invalid Connect Four training history')
      board = next.board
      side = otherConnectSide(side)
    }
    return {
      id: kind + '-' + (index + 1), kind, title: connectGroups[kind].title + ' ' + (index + 1),
      history, board, side, answers: decode(answers),
    }
  }),
)

export function legalConnectColumns(board: readonly number[]): number[] {
  return columnOrder.filter(col => findDropRow(board, col) >= 0)
}

export function winningConnectColumns(board: readonly number[], side: ConnectSide): number[] {
  return legalConnectColumns(board).filter(col => connectDrop(board, side, col)?.winning)
}

function tacticScore(board: readonly number[], side: ConnectSide, depth: number, alpha: number, beta: number): number {
  if (depth <= 0 || isBoardFull(board)) return 0
  let score = -Infinity
  for (const col of legalConnectColumns(board)) {
    const move = connectDrop(board, side, col)
    if (!move) continue
    const value = move.winning ? 50 + depth : -tacticScore(move.board, otherConnectSide(side), depth - 1, -beta, -alpha)
    score = Math.max(score, value)
    alpha = Math.max(alpha, score)
    if (alpha >= beta) break
  }
  return score
}

function rankedConnectMoves(board: readonly number[], side: ConnectSide, depth: number) {
  return legalConnectColumns(board).map(col => {
    const move = connectDrop(board, side, col)
    const score = move?.winning ? 50 + depth
      : move ? -tacticScore(move.board, otherConnectSide(side), depth - 1, -Infinity, Infinity) : -Infinity
    return { col, score }
  }).sort((a, b) => b.score - a.score)
}

export function connectPuzzleChoices(puzzle: ConnectPuzzle, board: readonly number[], drops: number): readonly number[] {
  if (drops === 0) return puzzle.answers
  if (puzzle.kind !== 'endgame') return winningConnectColumns(board, puzzle.side)
  const choices = rankedConnectMoves(board, puzzle.side, board.filter(cell => cell === 0).length)
  return choices.filter(move => move.score > 0 && move.score === choices[0]?.score).map(move => move.col)
}

export function connectPuzzleReply(puzzle: ConnectPuzzle, board: readonly number[]): number | undefined {
  const depth = puzzle.kind === 'endgame' ? board.filter(cell => cell === 0).length : 2
  return rankedConnectMoves(board, otherConnectSide(puzzle.side), depth)[0]?.col
}

export function formatConnectColumns(columns: readonly number[]): string {
  return new Intl.ListFormat('en', { style: 'long', type: 'disjunction' }).format(columns.map(col => String(col + 1)))
}

export function explainConnectPuzzle(puzzle: ConnectPuzzle, column: number): string {
  const move = connectDrop(puzzle.board, puzzle.side, column)
  const label = 'Column ' + (column + 1)
  if (!move) return connectGroups[puzzle.kind].objective
  switch (puzzle.kind) {
    case 'win': {
      const step = (move.winning?.[1] ?? 0) - (move.winning?.[0] ?? 0)
      const direction = step === 7 ? 'vertical' : step === 1 ? 'horizontal' : 'diagonal'
      return label + ' completes a ' + direction + ' line of four.'
    }
    case 'block':
      return label + ' occupies the landing cell that would complete the opponent’s four.'
    case 'double': {
      const threats = winningConnectColumns(move.board, puzzle.side)
      return label + ' creates winning drops in columns ' + threats.map(col => col + 1).join(' and ') + '. The defender can cover only one.'
    }
    case 'two': {
      const reply = connectPuzzleReply(puzzle, move.board)
      const defense = reply === undefined ? undefined : connectDrop(move.board, otherConnectSide(puzzle.side), reply)
      const finishers = defense ? winningConnectColumns(defense.board, puzzle.side) : []
      return label + ' leaves a winning drop after every reply. Against column ' + ((reply ?? 0) + 1)
        + ', finish in column ' + formatConnectColumns(finishers) + '.'
    }
    case 'escape': {
      const rival = otherConnectSide(puzzle.side)
      for (const alternative of legalConnectColumns(puzzle.board)) {
        if (alternative === column) continue
        const branch = connectDrop(puzzle.board, puzzle.side, alternative)
        if (!branch) continue
        const trap = rankedConnectMoves(branch.board, rival, 3)[0]
        if (trap?.score > 0) {
          return label + ' avoids the trap. After column ' + (alternative + 1) + ', the opponent can force a win with column ' + (trap.col + 1) + '.'
        }
      }
      return label + ' is the only move that prevents a forced loss over the opponent’s next two turns.'
    }
    case 'endgame': {
      const depth = puzzle.board.filter(cell => cell === 0).length
      const score = rankedConnectMoves(puzzle.board, puzzle.side, depth).find(item => item.col === column)?.score ?? 0
      const plies = depth + 51 - score
      const reply = connectPuzzleReply(puzzle, move.board)
      return label + ' forces a win in ' + Math.ceil(plies / 2) + ' of your drops. Column ' + ((reply ?? 0) + 1) + ' is a best defense.'
    }
  }
}

export const utcConnectDay = () => Math.floor(Date.now() / 86_400_000)

export function dailyConnectPuzzle(day: number): ConnectPuzzle {
  const index = ((day % connectPuzzles.length) + connectPuzzles.length) % connectPuzzles.length
  return connectPuzzles[index]
}

export function connectStreak(days: readonly number[], today: number): number {
  const completed = new Set(days)
  let day = completed.has(today) ? today : today - 1
  let length = 0
  while (completed.has(day--)) length++
  return length
}

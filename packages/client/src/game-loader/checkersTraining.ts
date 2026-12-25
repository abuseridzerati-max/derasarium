import { ownerOfPiece } from '@derasarium/games/checkers/engine'
import { checkersTurns, otherSide, type CheckersSide } from './checkersSearch'

type Objective =
  | { kind: 'capture'; total: number }
  | { kind: 'crown'; capture: boolean }
  | { kind: 'win'; turns: number }

type PositionSpec = {
  title: string
  side: CheckersSide
  pieces: string
  objective: Objective
  solution: number[]
}

export type CheckersPuzzle = PositionSpec & { id: string; board: number[] }
export const utcCheckersDay = (time = Date.now()) => Math.floor(time / 86_400_000)

export function checkersBoard(pieces: string): number[] {
  const board = new Array<number>(64).fill(0)
  for (const token of pieces.split(' ')) {
    const square = (8 - Number(token[1])) * 8 + 'abcdefgh'.indexOf(token[0])
    board[square] = 'rRbB'.indexOf(token[2]) + 1
  }
  return board
}

export function objectiveText(goal: Objective): string {
  switch (goal.kind) {
    case 'capture': return `Capture ${goal.total} pieces in one turn.`
    case 'crown': return goal.capture ? 'Capture and crown your piece in one turn.' : 'Crown a piece this turn.'
    case 'win': return goal.turns === 1 ? 'Win this turn.' : `Force a win in ${goal.turns} turns.`
  }
}

function opposingPiecesRemain(board: number[], side: CheckersSide): boolean {
  return board.some(piece => ownerOfPiece(piece) === otherSide(side))
}

// Opposing responses are adversarial. A line qualifies only if every reply still allows the finish.
export function winningPath(board: number[], side: CheckersSide, remaining: number): number[] | undefined {
  if (remaining <= 0) return undefined
  return checkersTurns(board, side, null).find(turn => forcesWinAfter(turn.board, side, remaining))?.path
}

export function forcesWinAfter(board: number[], side: CheckersSide, remaining: number): boolean {
  if (!opposingPiecesRemain(board, side)) return true
  const defenses = checkersTurns(board, otherSide(side), null)
  return defenses.length === 0 || (
    remaining > 1 && defenses.every(defense => winningPath(defense.board, side, remaining - 1) !== undefined)
  )
}

export function puzzleSolutions(board: number[], side: CheckersSide, objective: Objective): number[][] {
  return checkersTurns(board, side, null).filter(turn => {
    switch (objective.kind) {
      case 'capture': return turn.captures >= objective.total
      case 'crown': return turn.crowned && (!objective.capture || turn.captures > 0)
      case 'win': return forcesWinAfter(turn.board, side, objective.turns)
    }
  }).map(turn => turn.path)
}

const specs: PositionSpec[] = [
  { title: 'Return Route', side: 1, pieces: 'b8b h6r b2b d2B f2b e1R g1r', objective: { kind: 'capture', total: 2 }, solution: [60, 42, 56] },
  { title: 'Corner Swing', side: 2, pieces: 'f8b e7r c5b h4r a3b b2r d2R f2b h2b e1B g1r', objective: { kind: 'capture', total: 2 }, solution: [60, 42, 56] },
  { title: 'Over the Top', side: 1, pieces: 'g7b e5b g5R d4r f4b h4b a3B d2R', objective: { kind: 'capture', total: 2 }, solution: [35, 21, 7] },
  { title: 'Link Break', side: 2, pieces: 'b8b h8b c7B g7r d4R a3r g3b d2r h2B c1B', objective: { kind: 'capture', total: 2 }, solution: [58, 44, 26] },
  { title: 'Cross Board', side: 1, pieces: 'd8b h8b g7r e5B f4b h4b d2b h2r c1R e1r', objective: { kind: 'capture', total: 2 }, solution: [58, 44, 30] },
  { title: 'Down the Rail', side: 2, pieces: 'b6R h6b g5R h4b g3R b2r e1B g1r', objective: { kind: 'capture', total: 2 }, solution: [23, 37, 55] },
  { title: 'Long Climb', side: 1, pieces: 'e7b g7r b6b f6r c5b f4b h4b c3b d2r', objective: { kind: 'capture', total: 3 }, solution: [51, 33, 19, 5] },
  { title: 'Center Cut', side: 2, pieces: 'b8b d8R f8b h8B g7b f6r d4R a3B d2r c1B g1r', objective: { kind: 'capture', total: 3 }, solution: [14, 28, 42, 60] },
  { title: 'Three Way Turn', side: 1, pieces: 'f8R d6B c5B b4b d4b f4r a3B b2B a1R', objective: { kind: 'capture', total: 3 }, solution: [56, 42, 28, 10] },
  { title: 'Across the Gap', side: 2, pieces: 'b8R d8b a7b b6r b4r g3r b2r h2B g1B', objective: { kind: 'capture', total: 3 }, solution: [8, 26, 40, 58] },
  { title: 'Open Diagonal', side: 1, pieces: 'd6b d4B f4R d2b f2B e1r', objective: { kind: 'capture', total: 3 }, solution: [60, 42, 28, 10] },
  { title: 'Fourth Landing', side: 1, pieces: 'c5B e5b d4b c3b g3B d2R f2r c1B', objective: { kind: 'capture', total: 4 }, solution: [51, 33, 19, 37, 55] },
  { title: 'King Circuit', side: 2, pieces: 'h6b c5B b4r f4r g3B b2r d2R', objective: { kind: 'capture', total: 4 }, solution: [26, 40, 58, 44, 30] },
  { title: 'Long Sweep', side: 1, pieces: 'g7r b4b d4B f4b b2b f2B h2r a1R', objective: { kind: 'capture', total: 4 }, solution: [56, 42, 28, 46, 60] },
  { title: 'Last Step', side: 1, pieces: 'b8B d8R h8R g7r h6r a5b e5r', objective: { kind: 'crown', capture: false }, solution: [14, 5] },
  { title: 'Open Corner', side: 2, pieces: 'h6r g5r f4B c3r e3r d2r h2b c1B', objective: { kind: 'crown', capture: false }, solution: [55, 62] },
  { title: 'Clear Approach', side: 1, pieces: 'd8b c7b e7r e5r g5b d4R f4b g3b d2r a1r', objective: { kind: 'crown', capture: false }, solution: [12, 5] },
  { title: 'Far Edge', side: 2, pieces: 'b8B e7r g7b b2b d2B c1R', objective: { kind: 'crown', capture: false }, solution: [49, 56] },
  { title: 'Back Rank Entry', side: 1, pieces: 'b8b c7r d6b h6r f4r a3r e1r', objective: { kind: 'crown', capture: false }, solution: [10, 3] },
  { title: 'Crown by Jump', side: 1, pieces: 'b8b h8R e7b d6r d4b c3r b2r f2r c1B', objective: { kind: 'crown', capture: true }, solution: [19, 5] },
  { title: 'Two Square Step', side: 2, pieces: 'b6b f6R g5b h4B c3b b2R d2r a1R c1B', objective: { kind: 'crown', capture: true }, solution: [42, 60] },
  { title: 'Crown Breakthrough', side: 1, pieces: 'f8B c7b b6R d6r a5r f4r c3b d2r e1B', objective: { kind: 'crown', capture: true }, solution: [19, 1] },
  { title: 'Promotion Route', side: 2, pieces: 'd8B a7b f6b a5b c5r e5r b4r b2r e1r', objective: { kind: 'crown', capture: true }, solution: [24, 42, 56] },
  { title: 'Jump to Safety', side: 1, pieces: 'b8R g7b d6B h6R e5b d4r a3b c3b', objective: { kind: 'crown', capture: true }, solution: [35, 21, 7] },
  { title: 'Seal the Edge', side: 1, pieces: 'h4r f2R h2b', objective: { kind: 'win', turns: 1 }, solution: [53, 62] },
  { title: 'Take the Last', side: 2, pieces: 'g7b g5b h4r c3B', objective: { kind: 'win', turns: 1 }, solution: [14, 21] },
  { title: 'Block the Wing', side: 1, pieces: 'b8R d8R c7b a5r e5b', objective: { kind: 'win', turns: 1 }, solution: [1, 19, 37] },
  { title: 'Close the Exit', side: 2, pieces: 'a7B c3b a1r c1B', objective: { kind: 'win', turns: 1 }, solution: [58, 49] },
  { title: 'Set the Trap', side: 1, pieces: 'g7r d4b a1r e1r', objective: { kind: 'win', turns: 2 }, solution: [60, 51] },
  { title: 'King Opposition', side: 2, pieces: 'f8R e5B', objective: { kind: 'win', turns: 2 }, solution: [28, 21] },
  { title: 'One Against One', side: 1, pieces: 'b6r f4b e1r', objective: { kind: 'win', turns: 2 }, solution: [60, 53] },
  { title: 'Hold the Diagonal', side: 2, pieces: 'd4b g3b f2b a1r', objective: { kind: 'win', turns: 2 }, solution: [35, 42] },
  { title: 'Divide the Board', side: 1, pieces: 'f8R h8b h6r', objective: { kind: 'win', turns: 2 }, solution: [5, 12] },
  { title: 'Lock the Corner', side: 2, pieces: 'd4b e1r', objective: { kind: 'win', turns: 2 }, solution: [35, 44] },
  { title: 'King and Guard', side: 1, pieces: 'c7b d4r', objective: { kind: 'win', turns: 2 }, solution: [35, 26] },
  { title: 'Cut the Retreat', side: 2, pieces: 'd6b b4b c1r g1B', objective: { kind: 'win', turns: 2 }, solution: [33, 42] },
]

export const checkersPuzzles: CheckersPuzzle[] = specs.map(spec => ({
  ...spec,
  id: spec.title.toLowerCase().replaceAll(' ', '-'),
  board: checkersBoard(spec.pieces),
}))

export function dailyCheckersPuzzle(day: number): CheckersPuzzle {
  const cycle = checkersPuzzles.length
  return checkersPuzzles[((day % cycle) + cycle) % cycle]
}

export function checkersStreak(days: number[], today: number): number {
  const solved = new Set(days)
  let cursor = solved.has(today) ? today : today - 1
  while (solved.has(cursor)) cursor--
  return (solved.has(today) ? today : today - 1) - cursor
}

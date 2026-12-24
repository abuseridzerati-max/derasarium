import { Chess, type Color, type Move } from 'chess.js'

export type ChessInput = { from: string; to: string; promotion?: string }
type TrainingBase = { id: string; title: string; prompt: string; fen: string; explanation: string }
export type Tactic = TrainingBase & { kind: 'tactic'; line: string[] }
export type MateDrill = TrainingBase & { kind: 'mate'; mateIn: 1 | 2 }
export type TrainingPosition = Tactic | MateDrill

export const tactics: Tactic[] = [
  {
    kind: 'tactic',
    id: 'knight-fork',
    title: 'Knight fork',
    prompt: 'Check the king and win the rook.',
    fen: 'r3k3/pp3ppp/2p5/3N4/8/8/PPP2PPP/4K3 w - - 0 1',
    line: ['Nc7+', 'Kd7', 'Nxa8'],
    explanation: 'The knight on c7 attacked both the king on e8 and the rook on a8.',
  },
  {
    kind: 'tactic',
    id: 'bishop-skewer',
    title: 'Bishop skewer',
    prompt: 'Drive the king off the diagonal and capture the rook.',
    fen: '8/3r4/2k5/8/P7/8/4B3/6K1 w - - 0 1',
    line: ['Bb5+', 'Kb7', 'Bxd7'],
    explanation: 'The a4 pawn protected the bishop on b5. When the king moved, it exposed the rook on d7.',
  },
  {
    kind: 'tactic',
    id: 'discovered-attack',
    title: 'Discovered attack',
    prompt: 'Give check and uncover an attack on Black’s queen.',
    fen: '6k1/3q1p1p/8/6N1/8/3B4/8/3R2K1 w - - 0 1',
    line: ['Bxh7+', 'Kf8', 'Rxd7'],
    explanation: 'The bishop checked from h7 and cleared the d-file for the rook to take the queen.',
  },
]

export const mateDrills: MateDrill[] = [
  {
    kind: 'mate',
    id: 'back-rank',
    title: 'Back-rank mate',
    prompt: 'Mate in one with a rook.',
    fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
    mateIn: 1,
    explanation: 'Black’s pawns block the king from escaping the back rank.',
  },
  {
    kind: 'mate',
    id: 'queen-and-king',
    title: 'Queen and king',
    prompt: 'Mate in one with the help of your king.',
    fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1',
    mateIn: 1,
    explanation: 'The king protected the queen on g7 while she covered every escape square.',
  },
  {
    kind: 'mate',
    id: 'opening-punishment',
    title: 'Exposed king',
    prompt: 'Mate in one as Black. Look for a weak diagonal.',
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    mateIn: 1,
    explanation: 'White’s two pawn moves opened the diagonal from h4 to e1.',
  },
  {
    kind: 'mate',
    id: 'smothered',
    title: 'Smothered mate',
    prompt: 'Mate in one with a knight.',
    fen: '6rk/6pp/3N4/8/8/8/8/K7 w - - 0 1',
    mateIn: 1,
    explanation: 'The knight’s check cannot be blocked, and the king’s own pieces close off every escape square.',
  },
  {
    kind: 'mate',
    id: 'promotion',
    title: 'Promotion mate',
    prompt: 'Promote your pawn to mate in one.',
    fen: '6k1/4Pppp/8/8/8/8/5PPP/6K1 w - - 0 1',
    mateIn: 1,
    explanation: 'A queen or a rook on e8 controls the entire back rank.',
  },
  {
    kind: 'mate',
    id: 'rook-and-king',
    title: 'Close the box',
    prompt: 'Force mate in two with your rook and king.',
    fen: '8/8/8/8/8/2K5/k7/2R5 w - - 0 1',
    mateIn: 2,
    explanation: 'Keep the black king on the edge. Your king covers the b-file while the rook closes in.',
  },
]

const positions = [...tactics, ...mateDrills]

export function chessAt(moves: string[], fen?: string) {
  const chess = new Chess(fen)
  for (const san of moves) chess.move(san, { strict: true })
  return chess
}

export function immediateMates(chess: Chess): Move[] {
  return chess.moves({ verbose: true }).filter(move => move.san.endsWith('#'))
}

// Two-move drills must work against every legal reply. Any immediate mate also qualifies.
export function drillMoves(chess: Chess, turnsLeft: number) {
  const mates = immediateMates(chess)
  if (turnsLeft <= 1) return mates
  return chess.moves({ verbose: true }).filter(move => {
    if (move.san.endsWith('#')) return true
    chess.move(move)
    const replies = chess.moves({ verbose: true })
    const forced = replies.length > 0 && replies.every(reply => {
      chess.move(reply)
      const mate = immediateMates(chess).length > 0
      chess.undo()
      return mate
    })
    chess.undo()
    return forced
  })
}

export function trainingMoves(position: TrainingPosition, moves: string[]) {
  const chess = chessAt(moves, position.fen)
  if (position.kind === 'mate') return drillMoves(chess, position.mateIn - moves.length / 2)
  return chess.moves({ verbose: true }).filter(move => move.san === position.line[moves.length])
}

export function trainingStep(position: TrainingPosition, moves: string[], input: ChessInput) {
  const move = trainingMoves(position, moves).find(candidate =>
    candidate.from === input.from && candidate.to === input.to && candidate.promotion === input.promotion,
  )
  if (!move) return null
  const nextMoves = [...moves, move.san]
  if (position.kind === 'tactic') {
    const reply = position.line[nextMoves.length]
    if (reply) nextMoves.push(reply)
    return { moves: nextMoves, solved: nextMoves.length === position.line.length }
  }
  if (move.san.endsWith('#')) return { moves: nextMoves, solved: true }
  const reply = chessAt(nextMoves, position.fen).moves()[0]
  if (!reply) return null
  return { moves: [...nextMoves, reply], solved: false }
}

const dayMs = 86_400_000

export function utcChessDay(now = Date.now()) {
  return Math.floor(now / dayMs)
}

export function dailyChessPosition(day: number) {
  return positions[((day % positions.length) + positions.length) % positions.length]!
}

export function chessDailyLabel(day: number) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long', day: 'numeric', timeZone: 'UTC',
  }).format(day * dayMs)
}

export function chessColor(color: Color) {
  return color === 'w' ? 'White' : 'Black'
}

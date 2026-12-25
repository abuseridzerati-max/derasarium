import { applyCheckersMovePure, getLegalCheckersMoves, isKingPiece, ownerOfPiece } from '@derasarium/games/checkers/engine'

export type CheckersSide = 1 | 2
export const otherSide = (side: CheckersSide): CheckersSide => side === 1 ? 2 : 1

type Turn = { path: number[]; board: number[]; captures: number; crowned: boolean }

export function checkersTurns(board: number[], side: CheckersSide, chain: number | null): Turn[] {
  const turns: Turn[] = []
  function branch(current: number[], fromChain: number | null, path: number[], captures: number) {
    for (const { from, to } of getLegalCheckersMoves(current, side, fromChain)) {
      const next = current.slice()
      const hop = applyCheckersMovePure(next, side, fromChain, from, to)
      if (!hop.ok) continue
      const route = path.length ? [...path, to] : [from, to]
      const taken = captures + Number(hop.captured)
      if (hop.nextChainFromIdx === null) {
        turns.push({ path: route, board: next, captures: taken, crowned: hop.crowned })
      } else {
        branch(next, hop.nextChainFromIdx, route, taken)
      }
    }
  }
  branch(board, chain, [], 0)
  return turns
}

const profiles = [
  { depth: 1, milliseconds: 35, choices: 3 },
  { depth: 3, milliseconds: 100, choices: 2 },
  { depth: 5, milliseconds: 260, choices: 1 },
  { depth: 7, milliseconds: 575, choices: 1 },
  { depth: 12, milliseconds: 1_100, choices: 1 },
]

const mate = 20_000
const canceled = Symbol('Checkers search canceled')
type Bound = 'exact' | 'lower' | 'upper'
type Entry = { depth: number; score: number; bound: Bound }
const dark = Array.from({ length: 32 }, (_, index) => index * 2 + (Math.floor(index / 4) % 2 ? 0 : 1))

function evaluate(board: number[], side: CheckersSide, ownMobility: number): number {
  let score = 0
  let remaining = 0
  for (const square of dark) remaining += Number(board[square] !== 0)
  const enemies: Array<{ row: number; col: number }> = []
  const allies: Array<{ row: number; col: number }> = []

  for (const square of dark) {
    const piece = board[square]
    const owner = ownerOfPiece(piece)
    if (!owner) continue
    const row = Math.floor(square / 8)
    const col = square % 8
    const sign = owner === side ? 1 : -1
    const king = isKingPiece(piece)
    const advancement = owner === 1 ? 7 - row : row
    const center = 7 - Math.abs(3.5 - row) - Math.abs(3.5 - col)
    const safeEdge = col === 0 || col === 7
    const value = king
      ? (remaining <= 8 ? 178 : 162) + center * 3
      : 100 + advancement * (remaining <= 8 ? 7 : 3) + center * 2
        + Number(advancement === 6) * 13 + Number(advancement === 0 && remaining > 8) * 7
    score += sign * (value + Number(safeEdge) * (king ? -3 : 4))
    if (remaining <= 6) (sign === 1 ? allies : enemies).push({ row, col })
  }

  // A material lead is easier to convert when the stronger side closes the distance.
  if (allies.length && enemies.length && Math.abs(score) > 75) {
    const nearest = Math.min(...allies.flatMap(ally => enemies.map(enemy =>
      Math.max(Math.abs(ally.row - enemy.row), Math.abs(ally.col - enemy.col)))))
    score -= Math.sign(score) * nearest * 5
  }
  return score + 3 * (ownMobility - getLegalCheckersMoves(board, otherSide(side), null).length)
}

const checkersTurnPriority = (turn: Turn) => turn.captures * 10 + Number(turn.crowned) * 6

export function searchCheckers(board: number[], active: CheckersSide, chain: number | null, level: number): number[] {
  const profile = profiles[Math.max(0, Math.min(profiles.length - 1, Math.floor(level || 1) - 1))]
  const root = checkersTurns(board, active, chain).sort((a, b) => checkersTurnPriority(b) - checkersTurnPriority(a))
  if (root.length < 2) return root[0]?.path ?? []

  const deadline = performance.now() + profile.milliseconds
  const cache = new Map<string, Entry>()
  let visited = 0

  function search(position: number[], side: CheckersSide, depth: number, alpha: number, beta: number, ply: number): number {
    if ((++visited & 63) === 0 && performance.now() >= deadline) throw canceled

    const key = side + ':' + ply + ':' + dark.map(index => position[index]).join('')
    const cached = cache.get(key)
    if (cached && cached.depth >= depth) {
      if (cached.bound === 'exact') return cached.score
      if (cached.bound === 'lower') alpha = Math.max(alpha, cached.score)
      if (cached.bound === 'upper') beta = Math.min(beta, cached.score)
      if (alpha >= beta) return cached.score
    }
    const startAlpha = alpha
    const startBeta = beta
    const hops = getLegalCheckersMoves(position, side, null)
    if (hops.length === 0) return -mate + ply
    if (depth <= 0 && (depth <= -5 || hops[0].capturedIdx === null)) {
      return evaluate(position, side, hops.length)
    }

    let best = -Infinity
    const turns = checkersTurns(position, side, null).sort((a, b) => checkersTurnPriority(b) - checkersTurnPriority(a))
    for (const turn of turns) {
      const value = -search(turn.board, otherSide(side), depth - 1, -beta, -alpha, ply + 1)
      best = Math.max(best, value)
      alpha = Math.max(alpha, best)
      if (alpha >= beta) break
    }
    cache.set(key, { depth, score: best, bound: best <= startAlpha ? 'upper' : best >= startBeta ? 'lower' : 'exact' })
    return best
  }

  let ranked = root.map(turn => ({ turn, score: 0 }))
  // Keep the last complete iteration when the clock expires.
  for (let depth = 1; depth <= profile.depth; depth++) {
    try {
      ranked = ranked.map(({ turn }) => ({
        turn,
        score: -search(turn.board, otherSide(active), depth - 1, -Infinity, Infinity, 1),
      })).sort((a, b) => b.score - a.score)
    } catch (error) {
      if (error !== canceled) throw error
      break
    }
    if (Math.abs(ranked[0].score) > mate - 100 || performance.now() >= deadline) break
  }
  const playable = ranked.slice(0, profile.choices).filter(entry => entry.score >= ranked[0].score - 110)
  return playable[Math.floor(Math.random() * playable.length)].turn.path
}

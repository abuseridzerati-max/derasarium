export type ConnectSide = 1 | 2

export const columnOrder = [3, 2, 4, 1, 5, 0, 6]
export const otherConnectSide = (side: ConnectSide): ConnectSide => side === 1 ? 2 : 1

// Six playable cells and one sentinel bit per column prevent line tests from wrapping.
const columns = Array.from({ length: 7 }, (_, col) => {
  const shift = BigInt(7 * col)
  return { bottom: 1n << shift, mask: 63n << shift }
})
const playable = columns.reduce((mask, col) => mask | col.mask, 0n)
const bottoms = columns.reduce((mask, col) => mask | col.bottom, 0n)
const center = columns[3].mask
const crossingDirections = [6n, 7n, 8n]
const directions = [1n, ...crossingDirections]
const mate = 1000
const maxCache = 90_000
const interrupted = Symbol('connect search deadline')

type Position = { current: bigint; opponent: bigint }
type CacheEntry = { depth: number; score: number; col: number; bound: 'exact' | 'lower' | 'upper' }

function fromBoard(board: readonly number[], side: ConnectSide): Position {
  let current = 0n
  let opponent = 0n
  for (let index = 0; index < 42; index++) {
    const piece = board[index]
    if (piece !== 1 && piece !== 2) continue
    const bit = 1n << BigInt((index % 7) * 7 + 5 - Math.floor(index / 7))
    if (piece === side) current |= bit
    else opponent |= bit
  }
  return { current, opponent }
}

function possible(mask: bigint): bigint {
  return (mask + bottoms) & playable
}

function drop(moves: bigint, col: number): bigint {
  return moves & columns[col].mask
}

function aligned(bits: bigint): boolean {
  return directions.some(shift => {
    const pairs = bits & (bits >> shift)
    return (pairs & (pairs >> (2n * shift))) !== 0n
  })
}

function winningSquares(bits: bigint, mask: bigint): bigint {
  let result = (bits << 1n) & (bits << 2n) & (bits << 3n)
  for (const shift of crossingDirections) {
    const nearLeft = (bits << shift) & (bits << (2n * shift))
    const nearRight = (bits >> shift) & (bits >> (2n * shift))
    result |= nearLeft & ((bits << (3n * shift)) | (bits >> shift))
    result |= nearRight & ((bits >> (3n * shift)) | (bits << shift))
  }
  return result & playable & ~mask
}

function size(bits: bigint): number {
  let count = 0
  for (; bits; bits &= bits - 1n) count++
  return count
}

function candidateMoves(current: bigint, opponent: bigint, mask: bigint, moves: bigint): bigint {
  const wins = winningSquares(current, mask) & moves
  if (wins) return wins
  const dangers = winningSquares(opponent, mask)
  const blocks = dangers & moves
  if (size(blocks) > 1) return moves
  const safe = (blocks || moves) & ~(dangers >> 1n)
  return safe || blocks || moves
}

function evaluation(current: bigint, opponent: bigint, mask: bigint, moves: bigint): number {
  const us = winningSquares(current, mask)
  const them = winningSquares(opponent, mask)
  const centerScore = 4 * (size(current & center) - size(opponent & center))
  return centerScore + 5 * (size(us) - size(them)) + 20 * (size(us & moves) - size(them & moves))
}

const settings = [
  { depth: 2, ms: 30 }, { depth: 4, ms: 65 }, { depth: 6, ms: 170 },
  { depth: 9, ms: 370 }, { depth: 42, ms: 850 },
]

export function quickConnectColumn(board: readonly number[], side: ConnectSide): number {
  return searchConnect(board, side, 2, 18)
}

export function searchConnect(board: readonly number[], side: ConnectSide, level: number, maxMs?: number): number {
  const config = settings[Math.max(0, Math.min(4, Math.trunc(level) - 1))] ?? settings[1]
  const { current, opponent } = fromBoard(board, side)
  const mask = current | opponent
  const moves = possible(mask)
  if (!moves || aligned(current) || aligned(opponent)) return -1
  const local = candidateMoves(current, opponent, mask, moves)
  const candidates = columnOrder.filter(col => drop(local, col))
  const first = candidates[0]
  if (!Number.isInteger(first) || candidates.length === 1) return first ?? -1

  const deadline = performance.now() + (maxMs ?? config.ms)
  const cache = new Map<bigint, CacheEntry>()
  let visits = 0
  function negamax(player: bigint, rival: bigint, depth: number, ply: number, alpha: number, beta: number): CacheEntry {
    if ((visits++ & 63) === 0 && performance.now() >= deadline) throw interrupted
    const occupied = player | rival
    const available = possible(occupied)
    const leaf = (score: number, col = -1): CacheEntry => ({ depth, score, col, bound: 'exact' })
    if (!available) return leaf(0)
    const wins = winningSquares(player, occupied) & available
    if (wins) return leaf(mate - ply, columnOrder.find(col => drop(wins, col)))
    const threats = winningSquares(rival, occupied)
    const blocks = threats & available
    if (size(blocks) > 1) return leaf(-mate + ply + 1, columnOrder.find(col => drop(available, col)))
    const safe = (blocks || available) & ~(threats >> 1n)
    if (!safe) return leaf(-mate + ply + 1, columnOrder.find(col => drop(available, col)))
    if (!depth) return leaf(evaluation(player, rival, occupied, available))

    // Every cache entry in this search has the same ply for a given position.
    const key = player + occupied
    const cached = cache.get(key)
    if (cached && cached.depth >= depth && (
      cached.bound === 'exact' || (cached.bound === 'lower' && cached.score >= beta)
      || (cached.bound === 'upper' && cached.score <= alpha)
    )) return cached

    const startAlpha = alpha
    let score = -Infinity
    let best = -1
    const ordered = columnOrder.filter(col => drop(safe, col)).map(col => {
      const bit = drop(safe, col)
      const threatsCreated = winningSquares(player | bit, occupied | bit)
      return { col, bit, priority: col === cached?.col ? 100 : size(threatsCreated) }
    }).sort((a, b) => b.priority - a.priority)

    for (const { col, bit } of ordered) {
      const child = -negamax(rival, player | bit, depth - 1, ply + 1, -beta, -alpha).score
      if (child > score) {
        score = child
        best = col
      }
      alpha = Math.max(alpha, score)
      if (alpha >= beta) break
    }
    const entry: CacheEntry = {
      depth, score, col: best, bound: score <= startAlpha ? 'upper' : score >= beta ? 'lower' : 'exact',
    }
    if (cache.size < maxCache) cache.set(key, entry)
    return entry
  }

  let best = first
  const remaining = 42 - size(mask)
  for (let depth = 1; depth <= Math.min(config.depth, remaining); depth++) {
    try {
      const answer = negamax(current, opponent, depth, 0, -Infinity, Infinity)
      if (answer.col >= 0) best = answer.col
      if (Math.abs(answer.score) >= mate - 42) break
    } catch (error) {
      if (error !== interrupted) throw error
      break
    }
  }
  return best
}

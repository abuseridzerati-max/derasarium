import type { TowerSnapshot } from '@derasarium/shared'
export type TowerResult = { id: string; mode: string; stats: TowerSnapshot; won?: boolean }
type RecordBook = {
  runs: string[]
  wins: number
  levels: number
  chain: number
  recovery: number
  precision: number
  bests: Record<string, { height: number; score: number }>
}
const memory = new Map<string, RecordBook>()
export function towerBook(prefix: string): RecordBook {
  const key = prefix + 'stack-v2'
  try {
    const r = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (r && Array.isArray(r.runs) && typeof r.bests === 'object' && r.bests) return r
  } catch {
    /* storage disabled */
  }
  return memory.get(key) ?? { runs: [], wins: 0, levels: 0, chain: 0, recovery: 0, precision: 0, bests: {} }
}
export function saveTower(prefix: string, { id, mode, stats: s, won }: TowerResult) {
  if (!['Duel', 'Endless', 'Blitz'].includes(mode)) return
  const r = towerBook(prefix)
  if (r.runs.includes(id)) return
  r.runs = [id, ...r.runs.slice(0, 99)]
  const height = s.blocks.at(-1)!.level
  const previous = r.bests[mode]
  r.bests[mode] = {
    height: Math.max(previous?.height || 0, height),
    score: Math.max(previous?.score || 0, s.score),
  }
  if (won && mode === 'Duel') r.wins++
  r.levels = Math.max(height, r.levels)
  r.chain = Math.max(s.best, r.chain)
  r.recovery = Math.max(s.recoveries, r.recovery)
  if (height >= 10) r.precision = Math.max(Math.round((s.perfects * 1000) / height) / 10, r.precision)
  const key = prefix + 'stack-v2'
  try {
    localStorage.setItem(key, JSON.stringify(r))
  } catch {
    memory.set(key, r)
  }
}
export function towerBadges(r: RecordBook): [string, number, number][] {
  return [
    ['First floor', r.levels, 1],
    ['Triple perfect', r.chain, 3],
    ['25 floors', r.levels, 25],
    ['50 floors', r.levels, 50],
    ['75 floors', r.levels, 75],
    ['100 floors', r.levels, 100],
    ['150 floors', r.levels, 150],
    ['Ten perfects in a row', r.chain, 10],
    ['Recover width', r.recovery, 1],
    ['90% perfect · 10+ floors', r.precision, 90],
    ['First duel win', r.wins, 1],
    ['Ten duel wins', r.wins, 10],
  ]
}

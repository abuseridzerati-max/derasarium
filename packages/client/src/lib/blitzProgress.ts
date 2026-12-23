import type { BlitzEvent, BlitzState } from '@derasarium/shared'
export type Tape = {
  seed: number
  duration: number
  events: BlitzEvent[]
  initial?: number[]
  elapsed: number
}
export type BlitzResult = {
  id: string
  mode: string
  state: BlitzState
  tape: Tape
  won?: boolean
  day?: number
  times?: Record<string, number>
}
type Book = {
  best: Record<string, number>
  fast: Record<string, number>
  wins: number
  tile: number
  merge: number
  chain: number
  escape: number
  multi: number
  single: number
  score: number
  ids: string[]
  history: { mode: string; score: number; tape: Tape }[]
  days: Record<string, number>
}
const temp = new Map<string, string>()
function read<T>(key: string, empty: T): T {
  try {
    return JSON.parse(temp.get(key) ?? localStorage.getItem(key) ?? 'null') ?? empty
  } catch {
    return empty
  }
}
function store(key: string, value: unknown) {
  const raw = JSON.stringify(value)
  try {
    localStorage.setItem(key, raw)
    temp.delete(key)
  } catch {
    temp.set(key, raw)
  }
}
const key = (prefix: string) => prefix + 'blitz:v2:'
export function blitzBook(prefix: string): Book {
  const blank: Book = {
    best: {},
    fast: {},
    wins: 0,
    tile: 0,
    merge: 0,
    chain: 0,
    escape: 0,
    multi: 0,
    single: 0,
    score: 0,
    ids: [],
    history: [],
    days: {},
  }
  const v = read(key(prefix), blank)
  return v.best && v.fast && v.days && Array.isArray(v.ids) && Array.isArray(v.history) ? v : blank
}
export function resumeClassic(prefix: string) {
  const r = read<Tape | null>(key(prefix) + 'classic', null)
  return r &&
    Number.isInteger(r.seed) &&
    Array.isArray(r.events) &&
    r.events.every((e) => e && ['up', 'down', 'left', 'right'].includes(e.dir) && Number.isFinite(e.ms))
    ? r
    : null
}
export function keepClassic(prefix: string, tape: Tape | null) {
  store(key(prefix) + 'classic', tape)
}
export const blitzDay = () => Math.floor(Date.now() / 86400000)
export const dailySeed = (day: number) => Math.imul(day, 0x9e3779b1) >>> 0
export function claimDaily(prefix: string, day: number) {
  const r = blitzBook(prefix)
  if (Object.hasOwn(r.days, day)) return false
  r.days[day] = -1
  for (const d of Object.keys(r.days)) if (+d < day - 60) delete r.days[d]
  store(key(prefix), r)
  return true
}
export function saveBlitz(prefix: string, run: BlitzResult) {
  const { id, state: s, tape, day, mode, times, won } = run
  if (!['Blitz', 'Classic', 'Sprint', 'Daily', 'Duel'].includes(mode)) return
  const r = blitzBook(prefix)
  if (r.ids.includes(id)) return
  if (mode === 'Daily') {
    if (day === undefined || r.days[day] !== -1) return
    r.days[day] = s.score
  }
  r.ids = [id, ...r.ids.slice(0, 99)]
  if (mode === 'Duel' && won) r.wins++
  r.best[mode] = Math.max(r.best[mode] || 0, s.score)
  r.score = Math.max(r.score, s.score)
  r.merge = Math.max(r.merge, s.merges)
  r.tile = Math.max(r.tile, s.bestTile)
  r.chain = Math.max(r.chain, s.bestStreak)
  r.multi = Math.max(r.multi, s.maxMerges)
  r.single = Math.max(r.single, s.bestMove)
  if (s.escaped) r.escape = 1
  for (const [tile, ms] of Object.entries(times ?? {})) r.fast[tile] = Math.min(r.fast[tile] ?? Infinity, ms)
  if (tape.events.length <= 12000) r.history = [{ mode, score: s.score, tape }, ...r.history.slice(0, 4)]
  store(key(prefix), r)
}
export function blitzBadges(r: Book) {
  const list: [string, string, number, number][] = [
    ['First Fusion', 'Complete a merge', r.merge, 1],
    ['Getting Started', 'Make 128', r.tile, 128],
    ['Building Momentum', 'Make 256', r.tile, 256],
    ['Halfway There', 'Make 512', r.tile, 512],
    ['Four Figures', 'Make 1024', r.tile, 1024],
    ['The Golden Tile', 'Make 2048', r.tile, 2048],
    ['Beyond the Limit', 'Make 4096', r.tile, 4096],
    ['Double Trouble', 'Merge twice in one move', r.multi, 2],
    ['Triple Threat', 'Merge three times in one move', r.multi, 3],
    ['Quad Master', 'Merge four times in one move', r.multi, 4],
    ['Chain Reaction', 'Make ten merging moves in a row', r.chain, 10],
    ['Great Escape', 'Recover from one empty cell to three', r.escape, 1],
    ['Five Figures', 'Score 10,000 points', r.score, 10000],
    ['Blitz Champion', 'Win a duel', r.wins, 1],
    ['Puzzle Specialist', 'Win ten duels', r.wins, 10],
  ]
  return list.map(([title, description, value, target], i) => ({
    id: 'blitz-' + i,
    title,
    description: '2048 Blitz · ' + description,
    value: Math.min(value, target),
    target,
  }))
}

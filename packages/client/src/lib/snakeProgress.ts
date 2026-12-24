import type { SnakeDirection } from '@derasarium/games/neon-snake/engine'
export type Tape = {
  seed: number
  durationSec: number
  fixedStep?: number
  invincible?: boolean
  lesson?: number
  ticks: number
  events: { dir: SnakeDirection; tick: number }[]
}
export type RecordRun = {
  id: string
  mode: string
  score: number
  length?: number
  apples: number
  gold: number
  speed: number
  cause: string
  tape: Tape
  day?: number
  outcome?: string
}
const blank = () => ({
  best: {} as Record<string, number>,
  days: {} as Record<string, number>,
  badgeDays: [] as number[],
  history: [] as RecordRun[],
  ids: [] as string[],
  wins: 0,
  losses: 0,
  length: 0,
  apples: 0,
  gold: 0,
  speed: 0,
  ticks: 0,
  complete: 0,
  clean: 0,
  score: 0,
})
type Book = ReturnType<typeof blank>
const temporary = new Map<string, string>()
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(temporary.get(key) ?? localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
function write(key: string, v: unknown) {
  const raw = JSON.stringify(v)
  try {
    localStorage.setItem(key, raw)
    temporary.delete(key)
  } catch {
    temporary.set(key, raw)
  }
}
const key = (p: string) => p + 'snake:v1'
export function snakeBook(p: string): Book {
  const b = read(key(p), blank())
  if (!b.best || !b.days || !Array.isArray(b.history) || !Array.isArray(b.ids)) return blank()
  // Retain only the seven distinct days needed to unlock both lifetime badges.
  if (!Array.isArray(b.badgeDays))
    b.badgeDays = Object.keys(b.days)
      .map(Number)
      .filter((day) => b.days[day] >= 0)
      .slice(0, 7)
  return b
}
export function validTape(t: Tape | null): t is Tape {
  return (
    !!t &&
    Number.isInteger(t.seed) &&
    Number.isInteger(t.ticks) &&
    t.ticks >= 0 &&
    t.ticks <= 216000 &&
    Array.isArray(t.events) &&
    t.events.length <= 60000 &&
    t.events.every(
      (e, i) =>
        e &&
        Number.isInteger(e.tick) &&
        e.tick >= 0 &&
        e.tick <= t.ticks &&
        (!i || e.tick >= t.events[i - 1].tick) &&
        ['up', 'down', 'left', 'right'].includes(e.dir),
    )
  )
}
export function classic(p: string) {
  const t = read<Tape | null>(key(p) + ':classic', null)
  return validTape(t) && t.durationSec === 0 && !t.invincible && !t.fixedStep && t.lesson === undefined
    ? t
    : null
}
export function saveClassic(p: string, t: Tape | null) {
  write(key(p) + ':classic', t)
}
export const utcDay = () => Math.floor(Date.now() / 86400000)
export const templeSeed = (day: number) => Math.imul(day, 0x45d9f3b) >>> 0
export function claim(p: string, day: number) {
  const b = snakeBook(p)
  if (Object.hasOwn(b.days, day)) return false
  b.days[day] = -1
  for (const d in b.days) if (+d < day - 60) delete b.days[d]
  write(key(p), b)
  return true
}
export function saveSnake(p: string, r: RecordRun) {
  if (!['Classic', 'Daily', 'Sprint', 'Blitz', 'Duel'].includes(r.mode)) return
  const b = snakeBook(p)
  if (b.ids.includes(r.id)) return
  b.ids = [r.id, ...b.ids].slice(0, 100)
  if (validTape(r.tape)) b.history = [r, ...b.history].slice(0, 5)
  if (r.mode === 'Daily' && r.day !== undefined) {
    b.days[r.day] = r.score
    if (b.badgeDays.length < 7 && !b.badgeDays.includes(r.day)) b.badgeDays.push(r.day)
  }
  b.best[r.mode] = Math.max(b.best[r.mode] ?? 0, r.score)
  b.score = Math.max(b.score, r.score)
  b.length = Math.max(b.length, r.apples + 4)
  b.ticks = Math.max(b.ticks, r.tape.ticks)
  for (const k of ['apples', 'gold', 'speed'] as const) b[k] = Math.max(b[k], r[k])
  if (r.mode === 'Blitz' && r.cause === 'time') {
    b.complete++
    if (r.gold >= 2) b.clean++
  }
  if (r.outcome === 'win') b.wins++
  if (r.outcome === 'loss') b.losses++
  write(key(p), b)
}
export function snakeBadges(b: Book) {
  const list: [string, string, number, number][] = [
    ['First Bite', 'Eat a red apple', b.apples, 1],
    ['Golden Touch', 'Catch a gold apple', b.gold, 1],
    ['Growing Fast', 'Reach length 15', b.length, 15],
    ['Long Journey', 'Reach length 30', b.length, 30],
    ['Ancient Serpent', 'Reach length 50', b.length, 50],
    ['Treasure Hunter', 'Catch 3 gold apples in a run', b.gold, 3],
    ['Maximum Velocity', 'Reach 15 cells per second', b.speed, 15],
    ['Survivor', 'Finish a full Blitz', b.complete, 1],
    ['Clean Run', 'Finish Blitz with 2 gold apples', b.clean, 1],
    ['High Roller', 'Reach 3,000 points', b.score, 3000],
    ['Temple Guardian', 'Reach 5,000 points', b.score, 5000],
    ['Daily Visitor', 'Complete a daily game', b.badgeDays.length, 1],
    ['Seven Temples', 'Play 7 daily games', b.badgeDays.length, 7],
    ['Rival', 'Win a duel', b.wins, 1],
    ['Champion', 'Win 5 duels', b.wins, 5],
  ]
  return list.map(([title, description, value, target], i) => ({
    id: 'snake-' + i,
    title,
    description: 'Neon Snake · ' + description,
    value,
    target,
  }))
}

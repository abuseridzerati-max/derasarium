import type { MemoryHeistQuestionKind } from '@derasarium/shared'

export type HeistMode = 'photos' | 'classic' | 'daily' | 'academy' | 'endless' | 'changes' | 'perfect'
export type HeistLesson = 'colors' | 'hats' | 'changes' | 'pin'
type CategoryTotals = Partial<Record<MemoryHeistQuestionKind, { correct: number; total: number }>>

export type HeistRun = {
  id: string
  seed: number
  mode: HeistMode
  day?: number
  lesson?: HeistLesson
  rounds: number
  correct: number
  correctMs: number
  bestStreak: number
  categories: CategoryTotals
  combinations: string[]
}
type DailyAttempt = { id: string; correct?: number; rounds?: number }
type BestCase = { correct: number; rounds: number; fastestPerfectMs?: number }
const emptyBook = () => ({
  ids: [] as string[],
  history: [] as HeistRun[],
  daily: {} as Record<number, DailyAttempt>,
  best: {} as Partial<Record<HeistMode, BestCase>>,
  categories: {} as CategoryTotals,
  lessons: {} as Partial<Record<HeistLesson, boolean>>,
  combinations: [] as string[],
  lastDaily: -1,
  dailyStreak: 0,
  bestStreak: 0,
  complete: 0,
})
type HeistBook = ReturnType<typeof emptyBook>
const temporary = new Map<string, string>()
const storageKey = (prefix: string) => prefix + 'heist:v1'

export function readHeistProgress(prefix: string): HeistBook {
  try {
    const raw = temporary.get(prefix) ?? localStorage.getItem(storageKey(prefix))
    return { ...emptyBook(), ...JSON.parse(raw ?? '{}') }
  } catch {
    return emptyBook()
  }
}
function writeBook(prefix: string, book: HeistBook) {
  const raw = JSON.stringify(book)
  try {
    localStorage.setItem(storageKey(prefix), raw)
    temporary.delete(prefix)
  } catch {
    temporary.set(prefix, raw)
  }
}
export const heistDay = (date = new Date()) => Math.floor(date.getTime() / 86_400_000)
export const heistDailySeed = (day: number) => Math.imul(day, 0x45d9f3b) >>> 0

export function claimHeistDaily(prefix: string, day: number, id: string) {
  const book = readHeistProgress(prefix)
  if (Object.hasOwn(book.daily, day)) return false
  book.daily[day] = { id }
  for (const previous of Object.keys(book.daily)) {
    if (Number(previous) < day - 60) delete book.daily[Number(previous)]
  }
  writeBook(prefix, book)
  return true
}

export function saveHeistRun(prefix: string, run: HeistRun) {
  const book = readHeistProgress(prefix)
  if (!run.rounds || book.ids.includes(run.id)) return book
  if (run.mode === 'daily') {
    if (run.day === undefined || book.daily[run.day]?.id !== run.id || book.daily[run.day].correct !== undefined) return book
    if (run.day > book.lastDaily) {
      book.dailyStreak = run.day === book.lastDaily + 1 ? book.dailyStreak + 1 : 1
      book.lastDaily = run.day
    }
    book.daily[run.day] = { id: run.id, correct: run.correct, rounds: run.rounds }
  }
  book.ids = [run.id, ...book.ids].slice(0, 100)
  book.history = [run, ...book.history].slice(0, 8)
  book.combinations = [...new Set([...run.combinations, ...book.combinations])].slice(0, 60)
  book.bestStreak = Math.max(book.bestStreak, run.bestStreak)
  book.complete++
  if (run.lesson && run.correct === run.rounds) book.lessons[run.lesson] = true
  const previous = book.best[run.mode]
  const accuracy = run.correct / run.rounds
  const best = !previous || accuracy >= previous.correct / previous.rounds
    ? { correct: run.correct, rounds: run.rounds, fastestPerfectMs: previous?.fastestPerfectMs }
    : previous
  if (accuracy === 1 && run.rounds >= 10) {
    best.fastestPerfectMs = Math.min(best.fastestPerfectMs ?? Infinity, run.correctMs)
  }
  book.best[run.mode] = best
  for (const kind of Object.keys(run.categories) as MemoryHeistQuestionKind[]) {
    const entry = run.categories[kind]
    if (!entry) continue
    const totals = book.categories[kind] ?? { correct: 0, total: 0 }
    book.categories[kind] = { correct: totals.correct + entry.correct, total: totals.total + entry.total }
  }
  writeBook(prefix, book)
  return book
}

export function heistBadges(book: HeistBook) {
  return [
    { label: 'First Case', earned: book.complete >= 1, detail: 'Complete a case.' },
    { label: 'Perfect Recall', earned: Object.values(book.best).some(best => best.fastestPerfectMs !== undefined), detail: 'Finish with every clue correct.' },
    { label: 'Hot Streak', earned: book.bestStreak >= 5, detail: 'Solve five clues in a row.' },
    { label: 'Daily Detective', earned: book.dailyStreak > 0, detail: 'Finish a Daily case.' },
    { label: 'Academy Graduate', earned: Object.keys(book.lessons).length === 4, detail: 'Pass all four Academy lessons.' },
  ]
}

export function heistSeconds(ms: number) {
  return (ms / 1000).toFixed(3) + 's'
}

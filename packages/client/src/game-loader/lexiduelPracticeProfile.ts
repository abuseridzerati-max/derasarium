import { LEXIDUEL_MAX_GUESSES, type LexiDuelPracticeMode, type LexiDuelPracticeState } from '@derasarium/shared'

export type PracticeResult = {
  mode: LexiDuelPracticeMode
  word: string
  status: 'solved' | 'exhausted' | 'timeout'
  guesses: number
  finishedAt: number
  dailyDate?: string
  solveTimeMs?: number
}

export type PracticeProfile = {
  dailyKey?: string
  daily?: LexiDuelPracticeState
  results: Record<string, PracticeResult>
}

const DAY_MS = 86_400_000

export function practiceProfileKey(identity: string): string {
  return 'derasarium.lexiduel.practice.v1.' + identity
}

export function utcPuzzleDate(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10)
}

export function readPracticeProfile(key: string, fallback: PracticeProfile = { results: {} }): PracticeProfile {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const saved = JSON.parse(raw) as PracticeProfile
      if (saved.results && typeof saved.results === 'object') return saved
    }
  } catch {
    return fallback
  }
  return fallback
}

function savePracticeProfile(key: string, profile: PracticeProfile): void {
  try {
    localStorage.setItem(key, JSON.stringify(profile))
  } catch {
    // The current visit still works when the browser blocks local storage.
  }
}

export function ensureDailyKey(key: string, fallback: PracticeProfile): PracticeProfile & { dailyKey: string } {
  const profile = readPracticeProfile(key, fallback)
  if (profile.dailyKey) return { ...profile, dailyKey: profile.dailyKey }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const dailyKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  const next = { ...profile, dailyKey }
  savePracticeProfile(key, next)
  return next
}

function keepDailyAttempt(previous: LexiDuelPracticeState | undefined, next: LexiDuelPracticeState): boolean {
  if (!previous?.dailyDate || !next.dailyDate) return true
  if (previous.dailyDate !== next.dailyDate) return previous.dailyDate < next.dailyDate
  return !previous.ended && (next.ended || next.guesses.length >= previous.guesses.length)
}

export function recordPracticeState(
  key: string,
  fallback: PracticeProfile,
  state: LexiDuelPracticeState,
): { profile: PracticeProfile; newResultId?: string } {
  const profile = readPracticeProfile(key, fallback)
  const next = { ...profile, dailyKey: profile.dailyKey ?? fallback.dailyKey }
  if (state.mode === 'daily' && keepDailyAttempt(profile.daily, state)) next.daily = state

  let newResultId: string | undefined
  const resultId = state.mode === 'daily' ? 'daily/' + state.dailyDate : state.sessionId
  const { status } = state
  if (state.ended && state.solutionWord && !Object.hasOwn(profile.results, resultId)
    && (status === 'solved' || status === 'exhausted' || status === 'timeout')) {
    next.results = {
      ...profile.results,
      [resultId]: {
        mode: state.mode,
        word: state.solutionWord,
        status,
        guesses: state.guesses.length,
        finishedAt: Date.now(),
        ...(state.dailyDate ? { dailyDate: state.dailyDate } : {}),
        ...(state.mode === 'classic' && status === 'solved' && state.solveTimeMs !== null
          ? { solveTimeMs: state.solveTimeMs }
          : {}),
      },
    }
    newResultId = resultId
  }
  if (next.daily !== profile.daily || newResultId) savePracticeProfile(key, next)
  return { profile: next, newResultId }
}

export function recentPracticeResults(profile: PracticeProfile): PracticeResult[] {
  return Object.values(profile.results).sort((a, b) => b.finishedAt - a.finishedAt)
}

export function summarizePractice(profile: PracticeProfile, today: string) {
  const results = recentPracticeResults(profile)
  const distribution = Array.from({ length: LEXIDUEL_MAX_GUESSES }, () => 0)
  const dailySolved = new Set<string>()
  let solved = 0
  let attemptsToSolve = 0
  let bestClassicTimeMs: number | null = null
  for (const result of results) {
    if (result.status !== 'solved') continue
    solved += 1
    attemptsToSolve += result.guesses
    if (result.guesses >= 1 && result.guesses <= distribution.length) distribution[result.guesses - 1] += 1
    if (result.dailyDate) dailySolved.add(result.dailyDate)
    if (result.mode === 'classic' && result.solveTimeMs !== undefined) {
      bestClassicTimeMs = Math.min(bestClassicTimeMs ?? Infinity, result.solveTimeMs)
    }
  }

  let day = Date.parse(today)
  if (!dailySolved.has(today)) day -= DAY_MS
  let streak = 0
  while (dailySolved.has(utcPuzzleDate(day))) {
    streak += 1
    day -= DAY_MS
  }

  let bestStreak = 0
  let span = 0
  let previous = -Infinity
  for (const date of [...dailySolved].sort()) {
    const current = Date.parse(date)
    span = current - previous === DAY_MS ? span + 1 : 1
    bestStreak = Math.max(bestStreak, span)
    previous = current
  }

  return {
    played: results.length,
    solved,
    averageAttempts: solved ? attemptsToSolve / solved : null,
    bestClassicTimeMs,
    streak,
    bestStreak,
    distribution,
    recent: results.slice(0, 6),
  }
}

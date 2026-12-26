import { GAME_MANIFESTS } from '@derasarium/shared'
import type { PoolClient } from 'pg'
import {
  MAX_INTELLIGENCE_DAYS,
  type IntelligenceDay,
  type IntelligenceGameMetrics,
  type IntelligencePeriod,
  type IntelligencePlatform,
  type IntelligenceRatingDistribution,
  type IntelligenceReport,
  type IntelligenceRetention,
} from '../../../shared/src/intelligence'
import { pool } from '../db/client'
import {
  coverageQuery,
  gameEngagementQuery,
  matchQualityQuery,
  platformQuery,
  ratingsQuery,
  replayQuery,
  tournamentQuery,
} from './intelligenceQueries'

const DAY = 86_400_000
type Range = { period: IntelligencePeriod; endExclusive: string; observedExclusive: string }
type PeriodRow = { period: number }
type TimeRow = PeriodRow & { day: string | null }
type GameRow = PeriodRow & { game_id: string }
type ActivityRow = TimeRow & {
  daily: number | null; weekly: number | null; monthly: number | null; active: number | null
  signups: number | null; returning_players: number | null; retention: IntelligenceRetention | null
}
type EngagementRow = GameRow & TimeRow & {
  players: number; player_matches: number; matches: number
  first_time: number | null; rematches: number | null; retention: IntelligenceRetention | null
}
type MatchRow = GameRow & TimeRow & {
  matches: number; completed: number; abandoned: number
  disconnected: number; forfeited: number; timed: number; seconds: number | null
}
type TournamentRow = GameRow & { evaluated: number; filled: number; players: number | null; entries: number | null }
type ReplayRow = GameRow & { matches: number; bytes: number }
type CoverageRow = Record<keyof IntelligenceReport['coverage'], Date | null>

const gameIds = GAME_MANIFESTS.map(game => game.id)
const dayKey = (milliseconds: number) => new Date(milliseconds).toISOString().slice(0, 10)

function parseDay(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01') return null
  const day = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(day) && dayKey(day) === value ? day : null
}

export function resolveIntelligenceRange(start: unknown, end: unknown, now = new Date()): Range | null {
  const today = Date.parse(dayKey(now.getTime()))
  const useDefault = start === undefined && end === undefined
  const first = useDefault ? today - 30 * DAY : parseDay(start)
  const last = useDefault ? today - DAY : parseDay(end)
  if (first === null || last === null || first > last || last >= today) return null
  const days = (last - first) / DAY + 1
  if (days > MAX_INTELLIGENCE_DAYS) return null
  return {
    period: {
      start: dayKey(first), end: dayKey(last),
      comparisonStart: dayKey(first - days * DAY), comparisonEnd: dayKey(first - DAY),
    },
    endExclusive: dayKey(last + DAY),
    observedExclusive: dayKey(today),
  }
}

const rate = (successes = 0, sample = 0) => ({ successes, sample })
const retention = (values?: IntelligenceRetention | null): IntelligenceRetention => ({
  1: values?.[1] ?? rate(), 7: values?.[7] ?? rate(), 30: values?.[30] ?? rate(),
})

function series(start: string, end: string, activity: Array<ActivityRow | EngagementRow>, matches: MatchRow[], registrations: ActivityRow[], sparse = false): IntelligenceDay[] {
  const dailyActivity = new Map<string, number>()
  const dailyMatches = new Map<string, number>()
  const dailyRegistrations = new Map<string, number>()
  for (const row of activity) {
    if (row.day) dailyActivity.set(row.day, ('players' in row ? Number(row.players) : row.active) ?? 0)
  }
  for (const row of matches) {
    if (row.day) dailyMatches.set(row.day, (dailyMatches.get(row.day) ?? 0) + row.matches)
  }
  for (const row of registrations) {
    if (row.day) dailyRegistrations.set(row.day, row.signups ?? 0)
  }
  const days: IntelligenceDay[] = []
  for (let current = Date.parse(start); current <= Date.parse(end); current += DAY) {
    const day = dayKey(current)
    if (sparse && !dailyActivity.get(day) && !dailyMatches.get(day)) continue
    days.push({
      day, activePlayers: dailyActivity.get(day) ?? 0,
      registrations: dailyRegistrations.get(day) ?? 0, matches: dailyMatches.get(day) ?? 0,
    })
  }
  return days
}

function summarizeGame(engagement?: EngagementRow, match?: MatchRow, tournament?: TournamentRow, replay?: ReplayRow): IntelligenceGameMetrics {
  const players = engagement?.players ?? 0
  const firstTime = engagement?.first_time ?? 0
  const total = match?.matches ?? 0
  return {
    players, firstTimePlayers: firstTime, returningPlayers: players - firstTime,
    recordedPlayerMatches: engagement?.player_matches ?? 0,
    retention: retention(engagement?.retention), rematches: rate(engagement?.rematches ?? 0, engagement?.matches ?? 0),
    matches: total, completion: rate(match?.completed, total), abandonment: rate(match?.abandoned, total),
    disconnects: rate(match?.disconnected, total), forfeits: rate(match?.forfeited, total),
    duration: { seconds: match?.seconds ?? null, sample: match?.timed ?? 0 },
    tournamentFill: rate(tournament?.filled, tournament?.evaluated),
    replay: { bytes: replay?.bytes ?? 0, matches: replay?.matches ?? 0 },
  }
}

function summarizePlatform(activity: ActivityRow | undefined, matches: MatchRow[], tournament: TournamentRow | undefined): IntelligencePlatform {
  return {
    daily: activity?.daily ?? 0, weekly: activity?.weekly ?? 0, monthly: activity?.monthly ?? 0,
    registrations: activity?.signups ?? 0, uniquePlayers: activity?.active ?? 0, returningPlayers: activity?.returning_players ?? 0,
    matches: matches.filter(row => row.day === null).reduce((total, row) => total + row.matches, 0),
    tournamentPlayers: tournament?.players ?? 0, tournamentEntries: tournament?.entries ?? 0,
    retention: retention(activity?.retention),
  }
}

async function readIntelligence<T>(work: (connection: PoolClient) => Promise<T>): Promise<T> {
  const connection = await pool.connect()
  let discard = false
  try {
    await connection.query(`
      BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
      SET LOCAL TIME ZONE 'UTC';
      SET LOCAL statement_timeout = '3000ms';
    `)
    const result = await work(connection)
    await connection.query('COMMIT')
    return result
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => { discard = true })
    throw error
  } finally {
    connection.release(discard)
  }
}

export async function getIntelligenceReport(range: Range): Promise<Omit<IntelligenceReport, 'online' | 'homepage'>> {
  return readIntelligence(async connection => {
    const { period, endExclusive, observedExclusive } = range
    const args = [period.start, endExclusive, period.comparisonStart, observedExclusive]
    const activity = (await connection.query<ActivityRow>(platformQuery, args)).rows
    const games = (await connection.query<EngagementRow>(gameEngagementQuery, [...args, gameIds])).rows
    const matches = (await connection.query<MatchRow>(matchQualityQuery, args)).rows
    const tournaments = (await connection.query<TournamentRow>(tournamentQuery, args)).rows
    const replays = (await connection.query<ReplayRow>(replayQuery, args)).rows
    const coverage = (await connection.query<CoverageRow>(coverageQuery)).rows[0]
    const activityCurrent = activity.filter(row => row.period === 0)
    const activityPrevious = activity.filter(row => row.period === 1)
    const matchesCurrent = matches.filter(row => row.period === 0)
    const matchesPrevious = matches.filter(row => row.period === 1)

    return {
      generatedAt: new Date().toISOString(), period, observedThrough: dayKey(Date.parse(observedExclusive) - DAY),
      coverage: {
        activity: coverage.activity?.toISOString() ?? null,
        registrations: coverage.registrations?.toISOString() ?? null,
        gameActivity: coverage.gameActivity?.toISOString() ?? null,
        matches: coverage.matches?.toISOString() ?? null,
      },
      platform: summarizePlatform(activityCurrent.find(row => row.day === null), matchesCurrent, tournaments.find(row => row.period === 0)),
      previousPlatform: summarizePlatform(activityPrevious.find(row => row.day === null), matchesPrevious, tournaments.find(row => row.period === 1)),
      days: series(period.start, period.end, activityCurrent, matchesCurrent, activityCurrent),
      previousDays: series(period.comparisonStart, period.comparisonEnd, activityPrevious, matchesPrevious, activityPrevious),
      games: GAME_MANIFESTS.map(game => {
        const gameActivity = games.filter(row => row.game_id === game.id)
        const gameMatches = matches.filter(row => row.game_id === game.id)
        return {
          id: game.id, title: game.title,
          current: summarizeGame(
            gameActivity.find(row => row.period === 0 && row.day === null),
            gameMatches.find(row => row.period === 0 && row.day === null),
            tournaments.find(row => row.period === 0 && row.game_id === game.id),
            replays.find(row => row.period === 0 && row.game_id === game.id),
          ),
          previous: summarizeGame(
            gameActivity.find(row => row.period === 1 && row.day === null),
            gameMatches.find(row => row.period === 1 && row.day === null),
            tournaments.find(row => row.period === 1 && row.game_id === game.id),
            replays.find(row => row.period === 1 && row.game_id === game.id),
          ),
          days: series(period.start, period.end, gameActivity.filter(row => row.period === 0), gameMatches.filter(row => row.period === 0), [], true),
          previousDays: series(period.comparisonStart, period.comparisonEnd, gameActivity.filter(row => row.period === 1), gameMatches.filter(row => row.period === 1), [], true),
        }
      }),
    }
  })
}

const ratingLabels = ['Under 1,000', '1,000–1,199', '1,200–1,399', '1,400–1,599', '1,600 and above']

export async function getIntelligenceRatings(gameId: string): Promise<IntelligenceRatingDistribution> {
  return readIntelligence(async connection => {
    const { rows } = await connection.query<{ players: number }>(ratingsQuery, [gameId])
    return {
      generatedAt: new Date().toISOString(),
      bands: rows.map((row, index) => ({ label: ratingLabels[index], players: row.players })),
    }
  })
}





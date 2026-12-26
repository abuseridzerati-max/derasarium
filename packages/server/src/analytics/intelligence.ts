import { measuredWait } from './waits'
import { GAME_MANIFEST_MAP } from '@derasarium/shared'
import { Router } from 'express'
import { requirePermission } from '../auth/permissions'
import { getOnlinePresenceSnapshot } from '../matchmaking/presence'
import { logger } from '../utils/safeLogger'
import { pool } from '../db/client'
import { activitySnapshot } from './activity'
import { getIntelligenceRatings, getIntelligenceReport, resolveIntelligenceRange } from './intelligenceReport'

const MAX_CACHED_RANGES = 16
const CACHE_TTL = 120_000
const RATINGS_TTL = 600_000
const MAX_SIMULTANEOUS_REPORTS = 2

class ReportBusy extends Error {}

class ReportCache<T> {
  private readonly cache = new Map<string, { result: T; expires: number }>()
  private readonly inFlight = new Map<string, Promise<T>>()
  private readonly ttl: number

  constructor(ttl: number) {
    this.ttl = ttl
  }

  async read(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key)
    if (hit && hit.expires > Date.now()) return hit.result
    const existing = this.inFlight.get(key)
    if (existing) return existing
    if (this.inFlight.size >= MAX_SIMULTANEOUS_REPORTS) throw new ReportBusy()
    const task = load()
    this.inFlight.set(key, task)
    try {
      const result = await task
      this.cache.delete(key)
      const oldest = this.cache.keys().next().value
      if (this.cache.size >= MAX_CACHED_RANGES && oldest !== undefined) this.cache.delete(oldest)
      this.cache.set(key, { result, expires: Date.now() + this.ttl })
      return result
    } finally {
      this.inFlight.delete(key)
    }
  }
}

const reports = new ReportCache<Awaited<ReturnType<typeof getIntelligenceReport>>>(CACHE_TTL)
const ratings = new ReportCache<Awaited<ReturnType<typeof getIntelligenceRatings>>>(RATINGS_TTL)

export const intelligenceRouter = Router()
intelligenceRouter.use(requirePermission('ANALYTICS_VIEW'), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

intelligenceRouter.get('/', async (req, res) => {
  const range = resolveIntelligenceRange(req.query.start, req.query.end)
  if (!range) {
    res.status(400).json({ error: 'Choose up to 90 complete UTC days, ending yesterday or earlier.' })
    return
  }
  try {
    const key = `${range.period.start}:${range.period.end}:${range.observedExclusive}`
    const report = await reports.read(key, () => getIntelligenceReport(range))
    const activity = activitySnapshot(pool)
    res.json({
      ...report,
      homepage: {
        since: activity.since,
        games: activity.games.map(({ gameId, counts }) => ({
          gameId, ...measuredWait(gameId), impressions: counts.home_impression, opens: counts.home_open,
        })),
      },
      online: {
        players: getOnlinePresenceSnapshot().filter(player => !player.userId.startsWith('guest_')).length,
        observedAt: new Date().toISOString(),
      },
    })
  } catch (error) {
    if (!(error instanceof ReportBusy)) logger.warn('[intelligence] Unable to load aggregate report')
    res.set('Retry-After', '15').status(503).json({ error: 'Reports are temporarily unavailable. Try again in a moment.' })
  }
})

intelligenceRouter.get('/ratings/:gameId', async (req, res) => {
  const gameId = req.params.gameId
  if (!Object.hasOwn(GAME_MANIFEST_MAP, gameId)) {
    res.status(404).json({ error: 'Game not found.' })
    return
  }
  try {
    res.json(await ratings.read(gameId, () => getIntelligenceRatings(gameId)))
  } catch (error) {
    if (!(error instanceof ReportBusy)) logger.warn('[intelligence] Unable to load aggregate rating distribution')
    res.set('Retry-After', '15').status(503).json({ error: 'Rating distribution is temporarily unavailable. Try again in a moment.' })
  }
})




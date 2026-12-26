import { ACTIVITY_EVENTS, GAME_MANIFESTS, type ActivityCounts, type ActivityEvent, type ActivityReport } from '@derasarium/shared'
import { json, type RequestHandler } from 'express'
import { performance } from 'node:perf_hooks'
import { isOriginAllowed } from '../config/cors'

// Finite dimensions only. No user, URL, IP, cookie, session or event history.
const since = new Date().toISOString()
const games = new Map(GAME_MANIFESTS.map(game => [
  game.id, Object.fromEntries(ACTIVITY_EVENTS.map(key => [key, 0])) as ActivityCounts,
]))
const groups = new Set(['auth','account','matches','competitions','friends','leaderboards','users','support','wallet','admin','health','activity'])
const timings = new Map<string, { requests: number; failures: number; recent: number[] }>()
const samples = 256

export function countActivity(body: unknown): boolean {
  // A single viewport can reveal several cards. Validate the entire batch before counting.
  if (body && typeof body === 'object' && Object.keys(body).length === 1 && Object.hasOwn(body, 'impressions')) {
    const ids = (body as Record<string, unknown>).impressions
    if (!Array.isArray(ids) || !ids.length || ids.length > games.size || new Set(ids).size !== ids.length ||
        !ids.every(id => typeof id === 'string' && games.has(id))) return false
    for (const id of ids) games.get(id)!.home_impression++
    return true
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 2 || !Object.hasOwn(body, 'gameId') || !Object.hasOwn(body, 'event')) return false
  const { event, gameId } = body as Record<string,unknown>
  const counts = typeof gameId === 'string' ? games.get(gameId) : undefined
  if (!counts || typeof event !== 'string' || !Object.hasOwn(counts, event)) return false
  counts[event as ActivityEvent]++
  return true
}

const parseActivity = json({ limit: '1kb', inflate: false })

export const receiveActivity: RequestHandler = (req, res) => {
  const origin = req.get('origin')
  if (!origin || !isOriginAllowed(origin) || req.get('Sec-GPC') === '1' || req.get('DNT') === '1') {
    res.status(204).end()
    return
  }
  // Parser errors can contain raw request text. Never forward them to the server logger.
  parseActivity(req, res, error => {
    const accepted = !error && req.is('application/json') && countActivity(req.body)
    res.status(accepted ? 204 : 400).end()
  })
}

export const measureApi: RequestHandler = (req, res, next) => {
  const segment = req.path.split('/')[1]
  const group = groups.has(segment) ? segment : 'other'
  const start = performance.now()
  res.once('finish', () => {
    const row = timings.get(group) ?? { requests: 0, failures: 0, recent: [] as number[] }
    row.recent[row.requests % samples] = performance.now() - start
    row.requests++
    if (res.statusCode >= 500) row.failures++
    timings.set(group, row)
  })
  next()
}

export function activitySnapshot(pool: { totalCount: number; idleCount: number; waitingCount: number }): ActivityReport {
  return {
    since,
    games: Array.from(games, ([gameId, counts]) => ({ gameId, counts: { ...counts } })),
    api: Array.from(timings, ([group, row]) => ({
      group, requests: row.requests, failures: row.failures,
      p95Ms: Math.ceil([...row.recent].sort((a,b) => a-b)[Math.ceil(row.recent.length * .95) - 1]),
    })).sort((a,b) => b.p95Ms - a.p95Ms),
    pool: { open: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
  }
}

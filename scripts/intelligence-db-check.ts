import cookieParser from 'cookie-parser'
import { fixtureAdminCookie } from './security-test-session'
import { requireOwnerAdmin } from '../packages/server/src/auth/middleware'
import './require-disposable-test-database.ts'
import { deepStrictEqual } from 'node:assert'
import { createServer } from 'node:http'
import express from 'express'
import { GAME_MANIFESTS } from '@derasarium/shared'
import { tournamentTestDatabase } from './tournament-test-database.ts'
import { pool } from '../packages/server/src/db/client'
import { intelligenceRouter } from '../packages/server/src/analytics/intelligence'
import { getIntelligenceRatings, getIntelligenceReport, resolveIntelligenceRange } from '../packages/server/src/analytics/intelligenceReport'

const gameId = GAME_MANIFESTS[0].id
const asAt = new Date('2026-09-11T08:00:00Z')
let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown) {
  try {
    deepStrictEqual(actual, expected)
    passed++
    console.log(`  PASS  ${label}`)
  } catch (error) {
    failed++
    console.error(`  FAIL  ${label}`, error)
  }
}

type Match = {
  id: string; day: string; status: string; players?: [string, string]
  noStart?: boolean; late?: boolean; replay?: boolean
}

async function match({ id, day, status, players = ['fixture-alice', 'fixture-bob'], noStart, late, replay }: Match) {
  const created = `${day}T12:00:00Z`
  await pool.query(
    `INSERT INTO matches_history(id, game_id, player1_id, player2_id, seed, status, created_at, started_at, ended_at, input_log_p1)
     VALUES ($1, $2, $3, $4, 1, $5, $6::timestamptz,
       CASE WHEN $7::boolean THEN NULL ELSE $6::timestamptz END,
       $6::timestamptz + CASE WHEN $8::boolean THEN INTERVAL '1 day' ELSE INTERVAL '1 minute' END,
       CASE WHEN $9::boolean THEN '[{"frame":1}]'::jsonb ELSE NULL END)`,
    [id, gameId, ...players, status, created, Boolean(noStart), Boolean(late), Boolean(replay)],
  )
}

let eventNumber = 0
async function activity(user: string, day: string, kind: string, matchId?: string) {
  const eventId = `fixture-event-${++eventNumber}`
  await pool.query(
    `INSERT INTO product_events(id, user_id, event_name, game_id, match_id, dedupe_key, created_at)
     VALUES ($1::varchar, $2, $3, $4, $5, $1::varchar, $6::timestamptz)`,
    [eventId, user, kind, matchId ? gameId : null, matchId ?? null, `${day}T12:01:00Z`],
  )
}

async function fixtures() {
  await pool.query(`
    INSERT INTO users(id, username, password_hash, role) VALUES
      ('fixture-alice','FixtureAlice','fixture','OWNER'),
      ('fixture-bob','FixtureBob','fixture','SUPPORT'),
      ('fixture-carol','FixtureCarol','fixture','user');
  `)
  await pool.query(`
    INSERT INTO competition_templates(id, game_id, title, format, participant_capacity, currency, entry_fee_minor,
      rules_version, skill_assessment_version, jurisdiction)
    VALUES ('fixture-template', $1, 'Intelligence Fixture', 'TOURNAMENT_BRACKET', 2, 'COINS', 0, 'test', 'test', 'GLOBAL');
  `, [gameId])
  await pool.query(`
    INSERT INTO competition_instances(id, template_id, game_id, format, participant_capacity, currency, entry_fee_minor,
      rules_version, skill_assessment_version, jurisdiction, status)
    SELECT id, 'fixture-template', $1, 'TOURNAMENT_BRACKET', 2, 'COINS', 0, 'test', 'test', 'GLOBAL', 'PENDING_ENTRANTS'
    FROM unnest(ARRAY['fixture-filled','fixture-closed','fixture-open']) AS ids(id);
  `, [gameId])
  await pool.query(`
    INSERT INTO competition_tournaments(instance_id, terms, provenance, state, created_at, captured_at, completed_at) VALUES
      ('fixture-filled','{}','COINS','SETTLED','2026-08-10T01:00Z','2026-08-10T08:00Z','2026-08-10T16:00Z'),
      ('fixture-closed','{}','COINS','CANCELLED','2026-08-11T01:00Z',NULL,'2026-08-12T02:00Z'),
      ('fixture-open','{}','COINS','WAITING','2026-08-11T01:00Z',NULL,NULL);
    INSERT INTO competition_participants(id, instance_id, user_id, seat_index, entry_fee_minor) VALUES
      ('fixture-seat-a','fixture-filled','fixture-alice',0,0),
      ('fixture-seat-b','fixture-filled','fixture-bob',1,0);
  `)

  await match({ id: 'm-prior', day: '2026-08-04', status: 'COMPLETED', players: ['fixture-bob', 'guest_fixture'] })
  await match({ id: 'm-first', day: '2026-08-10', status: 'COMPLETED', replay: true })
  await match({ id: 'm-rematch', day: '2026-08-11', status: 'DRAW' })
  await match({ id: 'm-abort', day: '2026-08-12', status: 'ABORTED', noStart: true })
  await match({ id: 'm-network', day: '2026-08-13', status: 'DISCONNECTED' })
  await match({ id: 'm-forfeit', day: '2026-08-14', status: 'FORFEITED' })
  await match({ id: 'm-authority', day: '2026-08-15', status: 'COMPLETED' })
  await match({ id: 'm-carol', day: '2026-08-16', status: 'COMPLETED', players: ['fixture-carol', 'guest_fixture'], noStart: true })
  await match({ id: 'm-late', day: '2026-08-16', status: 'COMPLETED', late: true })
  await match({ id: 'm-day7', day: '2026-08-17', status: 'COMPLETED' })
  await match({ id: 'm-day30', day: '2026-09-09', status: 'COMPLETED' })

  await pool.query(
    `INSERT INTO competition_authority_runs(id, instance_id, match_id, game_id, version, seed, owner_id, lease_until)
       VALUES ('fixture-run', 'fixture-filled', 'm-authority', $1, 'test', 1, 'fixture', now())`,
    [gameId],
  )
  await pool.query(`
    INSERT INTO competition_authority_decisions(run_id, kind, winner_user_id, reason, result_ids, applied_at)
    VALUES ('fixture-run', 'FORFEIT', 'fixture-bob', 'RECONNECT_EXPIRED', '[]', '2026-08-15T12:01Z')
  `)
  await pool.query(`
    INSERT INTO player_game_ratings(user_id, game_id, rating, peak_rating, games_played, wins) VALUES
      ('fixture-alice', $1, 1450, 1450, 1, 1),
      ('fixture-bob', $1, 950, 1200, 1, 1),
      ('fixture-carol', $1, 1200, 1200, 0, 0)
  `, [gameId])
  await activity('fixture-bob', '2026-08-04', 'signup')
  await activity('fixture-alice', '2026-08-10', 'signup')
  await activity('fixture-carol', '2026-08-16', 'signup')
  await activity('fixture-bob', '2026-08-04', 'match_completed', 'm-prior')
  for (const user of ['fixture-alice', 'fixture-bob']) {
    await activity(user, '2026-08-10', 'match_completed', 'm-first')
    await activity(user, '2026-08-11', 'match_completed', 'm-rematch')
    await activity(user, '2026-08-11', 'rematch_completed', 'm-rematch')
  }
  await activity('fixture-alice', '2026-08-11', 'match_completed', 'm-rematch')
  await activity('fixture-carol', '2026-08-16', 'match_completed', 'm-carol')
  await activity('fixture-alice', '2026-08-17', 'match_completed', 'm-day7')
  await activity('fixture-alice', '2026-09-09', 'match_completed', 'm-day30')
}

async function routeChecks() {
  const app = express()
  app.use(cookieParser(), requireOwnerAdmin)
  app.use('/intelligence', intelligenceRouter)
  const server = createServer(app)
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No HTTP address for fixture')
    const base = `http://127.0.0.1:${address.port}/intelligence`
    const get = async (suffix: string, actor?: string) => fetch(base + suffix, { headers: actor ? { Cookie: await fixtureAdminCookie(actor) } : {} })
    check('Report requires authentication', (await get('')).status, 401)
    check('Ratings require analytics permission', (await get(`/ratings/${gameId}`, 'fixture-bob')).status, 403)
    check('Report requires analytics permission', (await get('', 'fixture-bob')).status, 403)
    check('Old and invalid calendar ranges are rejected', (await get('?start=2026-02-30&end=2026-03-01', 'fixture-alice')).status, 400)
    check('Unknown game IDs are rejected', (await get('/ratings/unknown', 'fixture-alice')).status, 404)
    const ok = await get(`/ratings/${gameId}`, 'fixture-alice')
    check('Authorized rating request succeeds', ok.status, 200)
    check('Report responses are private and no-store', ok.headers.get('cache-control'), 'private, no-store')
  } finally {
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()) })
  }
}

async function main() {
  const cleanup = await tournamentTestDatabase()
  try {
    await fixtures()
    const range = resolveIntelligenceRange('2026-08-10', '2026-08-16', asAt)
    if (!range) throw new Error('Fixture period is invalid')
    check('Periods are inclusive, adjacent and equal in length', range.period, {
      start: '2026-08-10', end: '2026-08-16', comparisonStart: '2026-08-03', comparisonEnd: '2026-08-09',
    })
    check('Open UTC days are rejected', resolveIntelligenceRange('2026-09-11', '2026-09-11', asAt), null)
    check('More than ninety days are rejected', resolveIntelligenceRange('2026-06-01', '2026-09-10', asAt), null)
    const report = await getIntelligenceReport(range)
    const game = report.games.find(row => row.id === gameId)
    if (!game) throw new Error('Fixture game is missing')
    check('Current registrations use the selected range', report.platform.registrations, 2)
    check('Previous registrations use only the previous range', report.previousPlatform.registrations, 1)
    check('Active counts are distinct within each rolling window', [report.platform.daily, report.platform.weekly, report.platform.monthly], [1, 3, 3])
    check('Previous/current tournament participants and fill exclude open brackets', [
      report.platform.tournamentPlayers, report.platform.tournamentEntries, report.previousPlatform.tournamentPlayers, game.current.tournamentFill,
    ], [2, 2, 0, { successes: 1, sample: 2 }])
    check('Daily totals use UTC, unique participants, and one match per durable result',
      report.days.find(day => day.day === '2026-08-11'), { day: '2026-08-11', registrations: 0, activePlayers: 2, matches: 1 })
    check('Historical registration and match coverage use the first observed record', [
      report.coverage.registrations?.slice(0, 10), report.coverage.matches?.slice(0, 10),
    ], ['2026-08-04', '2026-08-04'])
    check('First-time and returning players partition the real registered player sample', [
      game.current.players, game.current.firstTimePlayers, game.current.returningPlayers, game.current.recordedPlayerMatches,
    ], [3, 2, 1, 5])
    check('Rematches are deduplicated across seats and duplicate events', game.current.rematches, { successes: 1, sample: 3 })
    check('Retention admits later returns and excludes an immature day 30 anchor', game.current.retention, {
      1: { successes: 1, sample: 2 }, 7: { successes: 1, sample: 2 }, 30: { successes: 1, sample: 1 },
    })
    check('Previous cohort receives equivalent follow-up time', game.previous.retention[7], { successes: 1, sample: 1 })
    check('Overall registration cohort handles matured and immature returns', report.platform.retention[30], { successes: 1, sample: 1 })
    check('Match outcomes use all finalized attempts and count tournament forfeits separately from completion', [
      game.current.matches, game.current.completion, game.current.abandonment, game.current.disconnects, game.current.forfeits,
    ], [7, { successes: 3, sample: 7 }, { successes: 1, sample: 7 }, { successes: 2, sample: 7 }, { successes: 2, sample: 7 }])
    check('Only completed matches with valid start and end timestamps contribute to duration', game.current.duration, { seconds: 60, sample: 2 })
    check('Replay sizing uses currently retained logs', game.current.replay.matches === 1 && game.current.replay.bytes > 0, true)
    check('Only played ratings contribute to the aggregate distribution', (await getIntelligenceRatings(gameId)).bands.map(band => band.players), [1, 0, 0, 1, 0])
    check('Aggregate data omits player IDs and replay input logs', /fixture-(alice|bob|carol)|"frame":/.test(JSON.stringify(report)), false)
    await routeChecks()
  } finally {
    await cleanup()
  }
}

void main().catch(error => {
  failed++
  console.error('  FAIL  Intelligence fixture setup or uncaught error', error)
}).finally(() => {
  console.log(`Intelligence DB checks | ${passed} passed | ${failed} failed`)
  if (failed) process.exitCode = 1
})


import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { GAME_MANIFESTS, hasPermission, validateSupportBody } from '@derasarium/shared'
import { requirePermission } from '../auth/permissions'
import { db, pool } from '../db/client'
import { eq, sql } from 'drizzle-orm'
import { adminAuditLogs, supportThreads, supportMessages, users } from '../db/schema'
import { emitSupportUpdateToStaff, emitSupportUpdateToUser } from '../support/realtime'
import { coinCatalogCandidates } from '../competitions/tournamentPersistence'
import { SERVER_GAME_PLUGINS } from '../games/registry'
import { getOperationsTelemetry } from '../competitions/operationsTelemetry'
import { buildLiveMonitorSnapshot } from '../matchmaking/liveMonitor'
import { activitySnapshot } from '../analytics/activity'

export const commandRouter = Router()

// Only role-independent aggregates enter this bounded, process-local cache.
function summary<T>(read: () => Promise<T>, ttl = 60_000) {
  let entry: { expires: number; work: Promise<T> } | undefined
  return () => {
    if (!entry || entry.expires < Date.now()) {
      const work = read().catch((error) => {
        if (entry?.work === work) entry = undefined
        throw error
      })
      entry = { expires: Date.now() + ttl, work }
    }
    return entry.work
  }
}

const capacity = summary(async () => {
  const {
    rows: [stats],
  } = await pool.query(`
    SELECT pg_database_size(current_database())::float8 AS bytes,
      numbackends AS connections, deadlocks, stats_reset AS "statsSince",
      pg_total_relation_size('matches_history')::float8 AS "matchBytes",
      (SELECT count(*)::int FROM support_threads WHERE status IN ('OPEN','PENDING_PLAYER')) AS tickets,
      (SELECT count(*)::int FROM competition_authority_decisions WHERE applied_at IS NULL) AS pending,
      (SELECT count(*)::int FROM commercial_risk_cases WHERE status IN ('OPEN','IN_REVIEW','RESTRICTED')) AS reviews,
      (SELECT count(*)::int FROM commercial_provider_events WHERE status IN ('MISMATCH','UNMATCHED','OUT_OF_ORDER')) AS anomalies
      FROM pg_stat_database WHERE datname=current_database()`)
  const workload = activitySnapshot(pool)
  const cpu = process.cpuUsage()
  return {
    ...stats,
    at: new Date(),
    rss: process.memoryUsage().rss,
    uptime: process.uptime(),
    cpuSeconds: (cpu.system + cpu.user) / 1e6,
    api: workload.api,
    pool: workload.pool,
    incidents: getOperationsTelemetry().authorityErrors.length,
  }
})
commandRouter.get('/capacity', requirePermission('ADMIN_VIEW_AUDIT'), async (_req, res) => {
  const snapshot = await capacity()
  res.json({ ...snapshot, ...buildLiveMonitorSnapshot().summary })
})

const circulation = summary(
  async () =>
    (
      await pool.query(`
  SELECT coalesce(sum(amount),0)::text AS circulation,
    coalesce(sum(amount) FILTER(WHERE amount>0 AND created_at >= now()-interval '30 days'),0)::text AS credits,
    coalesce(-sum(amount) FILTER(WHERE amount<0 AND created_at >= now()-interval '30 days'),0)::text AS debits,
    now() AS at FROM ledger_entries WHERE currency='COINS'`)
    ).rows[0],
  300_000,
)
commandRouter.get('/coins', requirePermission('WALLET_VIEW'), async (_req, res) => {
  res.json(await circulation())
})

const health = summary(async () => {
  const expected = coinCatalogCandidates()
  const { rows } = await pool.query(
    `SELECT t.id, t.game_id, t.rules_version, t.participant_capacity, t.enabled,
    t.format, t.currency, p.provenance, p.terms->>'capacity' AS seats
    FROM competition_templates t JOIN competition_products p ON p.template_id=t.id WHERE t.id=ANY($1::text[])`,
    [expected.flatMap((p) => [p.id, p.legacyId])],
  )
  return expected.map((p) => {
    const row =
      rows.find((r) => r.id === p.id) ??
      rows.find((r) => r.id === p.legacyId && r.rules_version === p.version)
    const engine = SERVER_GAME_PLUGINS[p.game_id]?.authorityVersion
    return {
      game: p.game_id,
      capacity: p.terms.capacity,
      version: p.version,
      engine,
      issue:
        engine !== p.version
          ? 'Engine mismatch'
          : !row
            ? 'Not provisioned'
            : row.game_id !== p.game_id ||
                row.rules_version !== p.version ||
                row.format !== 'TOURNAMENT_BRACKET' ||
                row.provenance !== 'COINS' ||
                row.currency !== 'COINS' ||
                Number(row.seats) !== p.terms.capacity ||
                row.participant_capacity !== p.terms.capacity
              ? 'Template mismatch'
              : !row.enabled
                ? 'Disabled'
                : null,
    }
  })
}, 30_000)
commandRouter.get('/brackets', requirePermission('COMPETITIONS_VIEW'), async (_req, res) => {
  const { rows } = await pool.query(`
    WITH recent AS (SELECT id, game_id, status, participant_capacity, rules_version
      FROM competition_instances WHERE currency='COINS' ORDER BY created_at DESC LIMIT 30)
    SELECT i.id,i.game_id AS game,i.status,i.participant_capacity AS capacity,i.rules_version AS version,
      EXISTS(SELECT 1 FROM private_tournaments p WHERE p.instance_id=i.id) AS private,
      (SELECT count(*)::int FROM competition_participants p WHERE p.instance_id=i.id) AS registered,
      (SELECT json_agg(json_build_object('round',b.round,'slot',b.position,'state',b.state,
        'first',u.username,'second',v.username,'winner',w.username,'failures',b.failures,'attempt',b.attempt)
        ORDER BY b.round,b.position) FROM competition_bracket_matches b
        LEFT JOIN users u ON u.id=b.player1_id LEFT JOIN users v ON v.id=b.player2_id
        LEFT JOIN users w ON w.id=b.winner_user_id WHERE b.instance_id=i.id) AS bracket
    FROM recent i`)
  res.json({ catalog: await health(), rooms: rows })
})

commandRouter.get('/staff', requirePermission('ADMIN_MANAGE_ADMINS'), async (_req, res) => {
  res.json(
    (
      await pool.query(`SELECT id,username,role,status FROM users
    WHERE role IN ('OWNER','SUPER_ADMIN','ADMIN','SUPPORT','MODERATOR') ORDER BY role,username LIMIT 200`)
    ).rows,
  )
})

commandRouter.get('/player/:id', requirePermission('USERS_VIEW'), async (req, res) => {
  const id = req.params.id
  const [ratings, games, threads] = await Promise.all([
    pool.query(
      `SELECT game_id AS game,rating_before AS before,rating_after AS after,created_at AS at
      FROM player_rating_events WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`,
      [id],
    ),
    pool.query(
      `SELECT game_id AS game,count(*)::int AS played,max(ended_at) AS last,
      count(*) FILTER (WHERE status='DISCONNECTED' AND winner_id IS NOT NULL AND winner_id<>$1)::int AS dropped
      FROM (SELECT game_id,status,ended_at,winner_id FROM matches_history WHERE (player1_id=$1 OR player2_id=$1)
      AND ended_at IS NOT NULL ORDER BY created_at DESC LIMIT 100) m GROUP BY game_id ORDER BY played DESC`,
      [id],
    ),
    hasPermission(req.sessionUser!.role, 'SUPPORT_VIEW')
      ? pool.query(
          `SELECT id,subject,status,category FROM support_threads
      WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 10`,
          [id],
        )
      : { rows: [] },
  ])
  res.json({
    ratings: ratings.rows,
    games: games.rows,
    threads: threads.rows,
    presence: buildLiveMonitorSnapshot().onlineUsers.find((u) => u.userId === id)?.status ?? 'offline',
  })
})

const investigations = summary(async () => {
  const { rows } = await pool.query(`
    WITH incidents AS (SELECT CASE WHEN winner_id=player1_id THEN player2_id ELSE player1_id END AS id,
      id AS match, ended_at FROM matches_history WHERE status='DISCONNECTED' AND winner_id IN (player1_id,player2_id)
      AND created_at>=now()-interval '7 days' ORDER BY created_at DESC LIMIT 2000)
    SELECT u.id,u.username,count(*)::int AS count,(array_agg(i.match ORDER BY i.ended_at DESC))[1:5] AS matches
    FROM incidents i JOIN users u ON u.id=i.id GROUP BY u.id HAVING count(*)>=3 ORDER BY count(*) DESC LIMIT 50`)
  const disputes = await pool.query(`SELECT id,user_id AS player,subject,category,status FROM support_threads
    WHERE category IN ('FAIR_PLAY','MATCH_ISSUE','TOURNAMENT') ORDER BY updated_at DESC LIMIT 50`)
  return { flags: rows, disputes: disputes.rows }
})
commandRouter.get(
  '/integrity',
  requirePermission('MATCHES_VIEW'),
  requirePermission('SUPPORT_VIEW'),
  async (_req, res) => {
    res.json(await investigations())
  },
)

// Terminal, allowlisted evidence only. No private inputs, seeds, controller credentials or live state.
commandRouter.get('/evidence/:id', requirePermission('MATCHES_VIEW'), async (req, res) => {
  const {
    rows: [match],
  } = await pool.query(
    `
    SELECT m.started_at AS started,m.ended_at AS ended,m.status_reason AS reason,r.version,
      d.kind,d.reason AS decision,d.applied_at AS applied,
      (SELECT json_agg(json_build_object('id',s.user_id,'reason',v.reason,'score',v.score,'ticks',v.ticks,'at',v.created_at)
        ORDER BY v.created_at) FROM competition_authority_sessions s
        JOIN competition_authority_results v ON v.session_id=s.id WHERE s.run_id=r.id) AS receipts
    FROM matches_history m LEFT JOIN competition_authority_runs r ON r.match_id=m.id
    LEFT JOIN competition_authority_decisions d ON d.run_id=r.id
    WHERE m.id=$1 AND m.ended_at IS NOT NULL AND m.status NOT IN ('ACTIVE','WAITING')`,
    [req.params.id],
  )
  if (!match) {
    res.status(404).json({ error: 'No terminal evidence available.' })
    return
  }
  res.json(match)
})

const service = summary(
  async () =>
    (
      await pool.query(`
  WITH sample AS (SELECT t.id,t.created_at,t.closed_at,
    (SELECT min(m.created_at) FROM support_messages m WHERE m.thread_id=t.id AND m.sender_role='STAFF') AS first
    FROM support_threads t WHERE t.created_at>=now()-interval '30 days' ORDER BY t.created_at DESC LIMIT 1000)
  SELECT count(*)::int AS total,count(first)::int AS replies,count(closed_at)::int AS closed,
    round(avg(extract(epoch FROM first-created_at))/60)::int AS response,
    round(avg(extract(epoch FROM closed_at-created_at))/60)::int AS resolution FROM sample`)
    ).rows[0],
  300000,
)
commandRouter.get('/service', requirePermission('SUPPORT_VIEW'), async (_req, res) => {
  res.json(await service())
})

// Store staff-authored decisions as immutable events. Never join these into player-facing chat.
const lifecycle = [
  'Development',
  'Experimental',
  'Active',
  'Featured',
  'Under Review',
  'Maintenance',
  'Retired',
]
const forms = {
  player: { table: 'users', actions: ['Note', 'Review', 'Decision', 'Appeal'] },
  support: {
    table: 'support_threads',
    actions: ['Internal note', 'Low', 'Normal', 'High', 'Urgent', 'Match', 'Tournament'],
  },
  game: { table: '', actions: lifecycle },
  reply: { table: '', actions: ['Saved reply'] },
  capacity: { table: '', actions: ['Database MiB', 'Memory MiB', 'API p95 ms'] },
} as const
const formKey = (value: string): value is keyof typeof forms => Object.hasOwn(forms, value)
commandRouter
  .route('/journal/:type/:id')
  .all(requirePermission('ADMIN_VIEW_AUDIT'), async (req, res, next) => {
    const type = String(req.params.type)
    const id = String(req.params.id)
    if (!formKey(type) || !id || id.length > 128) {
      res.status(400).json({ error: 'Invalid record.' })
      return
    }
    const access =
      type === 'game'
        ? 'ANALYTICS_VIEW'
        : type === 'player'
          ? 'USERS_VIEW'
          : type === 'capacity'
            ? 'ADMIN_VIEW_AUDIT'
            : 'SUPPORT_VIEW'
    if (!hasPermission(req.sessionUser!.role, access)) {
      res.sendStatus(403)
      return
    }
    if (
      type === 'game'
        ? !GAME_MANIFESTS.some((m) => m.id === id)
        : forms[type].table
          ? !(await pool.query('SELECT 1 FROM ' + forms[type].table + ' WHERE id=$1', [id])).rowCount
          : id !== 'platform'
    ) {
      res.status(404).json({ error: 'Record not found.' })
      return
    }
    next()
  })
  .get(async (req, res) => {
    const type = String(req.params.type) as keyof typeof forms
    const { rows } = await pool.query(
      `SELECT ${type === 'capacity' ? "DISTINCT ON (a.details->>'kind')" : ''} a.details->>'kind' AS kind,a.reason AS body,a.created_at AS at,u.username AS author
      FROM admin_audit_logs a JOIN users u ON u.id=a.admin_user_id
      WHERE a.target_type=$1 AND a.target_id=$2 AND a.action='COMMAND_ENTRY'
      ORDER BY ${type === 'capacity' ? "a.details->>'kind'," : ''} a.created_at DESC LIMIT 40`,
      ['cc_' + type, req.params.id],
    )
    res.json({ choices: forms[type].actions, entries: rows })
  })
  .post(async (req, res) => {
    const type = String(req.params.type) as keyof typeof forms
    const { kind, body, confirm } = req.body ?? {}
    const access =
      type === 'game' || type === 'capacity'
        ? 'ADMIN_MANAGE_ADMINS'
        : type === 'player' && kind !== 'Note'
          ? 'USERS_SUSPEND'
          : 'SUPPORT_MANAGE'
    if (!hasPermission(req.sessionUser!.role, access)) {
      res.sendStatus(403)
      return
    }
    if (
      !(forms[type].actions as readonly string[]).includes(kind) ||
      typeof body !== 'string' ||
      !body.trim() ||
      body.length > 1000 ||
      confirm !== true ||
      (type === 'capacity' && !/^[1-9][0-9]{0,7}$/.test(body.trim()))
    ) {
      res.status(400).json({ error: 'Check the entry, select a valid action and confirm.' })
      return
    }
    if (type === 'support' && ['Match', 'Tournament'].includes(kind)) {
      const table = kind === 'Match' ? 'matches_history' : 'competition_instances'
      if (!(await pool.query('SELECT 1 FROM ' + table + ' WHERE id=$1', [body.trim()])).rowCount) {
        res.status(404).json({ error: 'Linked record not found.' })
        return
      }
    }
    await pool.query(
      `INSERT INTO admin_audit_logs(id,admin_user_id,action,target_type,target_id,reason,details)
      VALUES($1,$2,'COMMAND_ENTRY',$3,$4,$5,$6)`,
      [randomUUID(), req.userId, 'cc_' + type, req.params.id, body.trim(), { kind }],
    )
    res.status(201).json({ saved: true })
  })

commandRouter.get('/lifecycle', requirePermission('ANALYTICS_VIEW'), async (_req, res) => {
  res.json(
    (
      await pool.query(`SELECT DISTINCT ON (target_id) target_id AS game,details->>'kind' AS stage,created_at AS at
    FROM admin_audit_logs WHERE target_type='cc_game' AND action='COMMAND_ENTRY' ORDER BY target_id,created_at DESC`)
    ).rows,
  )
})

// The player sees only this explicit warning. Investigation entries are never copied into the conversation.
commandRouter.post(
  '/warnings/:id',
  requirePermission('USERS_SUSPEND'),
  requirePermission('SUPPORT_MANAGE'),
  async (req, res) => {
    const id = String(req.params.id)
    const raw = req.body?.message
    const text = validateSupportBody(
      typeof raw === 'string' && raw.trim() ? 'Account warning: ' + raw.trim() : '',
    )
    if (!text.valid || req.body?.confirm !== true) {
      res.status(400).json({ error: 'Confirm a valid warning.' })
      return
    }
    const actor = req.userId!
    const message = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(1094927181,hashtext(${id}))`)
      const [user] = await tx
        .select({ role: users.role, status: users.status })
        .from(users)
        .where(eq(users.id, id))
        .for('update')
      if (user?.role !== 'user' || user.status !== 'active') return null
      const now = new Date()
      const [thread] = await tx
        .insert(supportThreads)
        .values({
          id: 'sup_' + randomUUID(),
          userId: id,
          subject: 'Account warning',
          category: 'FAIR_PLAY',
          status: 'PENDING_PLAYER',
          assignedAdminId: actor,
          lastMessageAt: now,
          lastMessageBy: 'STAFF',
          staffLastReadAt: now,
          playerLastReadAt: new Date(now.getTime() - 1),
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      const [item] = await tx
        .insert(supportMessages)
        .values({
          id: 'smsg_' + randomUUID(),
          threadId: thread.id,
          senderUserId: actor,
          senderRole: 'STAFF',
          body: text.value,
          createdAt: now,
        })
        .returning()
      await tx
        .insert(adminAuditLogs)
        .values({
          id: 'audit_' + randomUUID(),
          adminUserId: actor,
          action: 'ADMIN_PLAYER_WARNING',
          targetType: 'user',
          targetId: id,
          reason: 'Warning sent through support',
          details: { threadId: thread.id, messageId: item.id },
        })
      return item
    })
    if (!message) {
      res.status(409).json({ error: 'Only an active player can receive a warning.' })
      return
    }
    const payload = {
      threadId: message.threadId,
      playerUserId: id,
      event: 'message' as const,
      status: 'PENDING_PLAYER' as const,
      senderRole: 'STAFF' as const,
      updatedAt: message.createdAt.toISOString(),
      message: {
        ...message,
        senderRole: 'STAFF' as const,
        senderUsername: 'Derasarium Support',
        createdAt: message.createdAt.toISOString(),
      },
    }
    emitSupportUpdateToUser(id, payload)
    emitSupportUpdateToStaff(payload)
    res.status(201).json({ threadId: message.threadId })
  },
)

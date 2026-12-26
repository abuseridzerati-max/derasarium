import { useState } from 'react'
import { GAME_MANIFESTS, hasPermission, ROLE_PERMISSIONS } from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'
import type { Tab, AdminUser } from './adminTypes'
import { Journal, RecordView, type Go } from './CommandRecords'

const fmt = (x: number | string) => Number(x).toLocaleString()
const mib = (n: number) => Math.round(n / 1048576)
const time = (s: string) => new Date(s).toLocaleString()
type Capacity = {
  bytes: number
  matchBytes: number
  rss: number
  connections: number
  cpuSeconds: number
  uptime: number
  pool: { waiting: number; idle: number; open: number }
  api: { group: string; requests: number; failures: number; p95Ms: number }[]
  incidents: number
  tickets: number
  pending: number
  reviews: number
  anomalies: number
  at: string
  onlineUsersCount: number
  activeMatchesCount: number
  queuedPlayersCount: number
}
function CapacityView({ go, summary, edit }: { go: Go; summary: boolean; edit: boolean }) {
  const [epoch, setEpoch] = useState(0)
  return (
    <RecordView<Capacity> path="capacity">
      {(c) => {
        const failures = c.api.reduce((n, r) => n + r.failures, 0)
        const alerts = [
          [c.tickets, 'Open or pending', 'support'],
          [c.pending, 'Pending results', 'competitions_instances'],
          [c.incidents, 'Recorded incidents', 'operations'],
          [c.reviews + c.anomalies, 'Finance exceptions', 'operations'],
          [failures, 'API errors', 'capacity'],
        ] as const
        return (
          <>
            {summary && (
              <div className="cc-pulse">
                <button onClick={() => go('live')}>
                  <b>{c.activeMatchesCount} live</b>
                  <small>Matches · {c.queuedPlayersCount} queued</small>
                </button>
                {alerts.map(([value, label, target]) => (
                  <button key={label} onClick={() => go(target)} data-alert={!!value}>
                    <b>{fmt(value)}</b>
                    <small>{label}</small>
                  </button>
                ))}
              </div>
            )}
            <RecordView<{ entries: { kind: string; body: string }[] }>
              key={epoch}
              path="journal/capacity/platform"
            >
              {({ entries }) => {
                const limits = [
                  ['Database MiB', mib(c.bytes)],
                  ['Memory MiB', mib(c.rss)],
                  ['API p95 ms', Math.max(...c.api.map((r) => r.p95Ms), 0)],
                ] as const
                return (
                  <div className="cc-signals">
                    {limits.map(([key, value]) => {
                      const threshold = Number(entries.find((e) => e.kind === key)?.body)
                      return (
                        <button key={key} data-alert={value >= threshold} onClick={() => go('capacity')}>
                          {key} <b>{fmt(value)}</b>
                          {threshold > 0 &&
                            (value >= threshold
                              ? ' · Warning'
                              : ' · ' + fmt(threshold - value) + ' to warning')}
                        </button>
                      )
                    })}
                    <small>As of {time(c.at)} · Process counters since restart</small>
                  </div>
                )
              }}
            </RecordView>
            {!summary && (
              <>
                <p>
                  API process · {Math.round(c.uptime / 60)} min uptime · {Math.round(c.cpuSeconds)} CPU
                  seconds · {c.incidents} recent authority errors (last 40)
                </p>
                <p>
                  PostgreSQL · {c.connections} connections · {mib(c.matchBytes)} MiB match table including
                  indexes · Pool {c.pool.open} open / {c.pool.idle} idle / {c.pool.waiting} waiting
                </p>
                <div className="cc-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>API group</th>
                        <th>Requests</th>
                        <th>5xx</th>
                        <th>p95 · last 256</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.api.map((r) => (
                        <tr key={r.group}>
                          <th>{r.group}</th>
                          <td>{fmt(r.requests)}</td>
                          <td>{r.failures}</td>
                          <td>{r.p95Ms} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  Render plan limits, Supabase query timings, Vercel transfer and monthly provider history are
                  unavailable. Warning thresholds are operational targets, not plan quotas.
                </p>
                <h2>Capacity warnings</h2>
                <Journal type="capacity" id="platform" canEdit={edit} onSave={() => setEpoch((n) => n + 1)} />
              </>
            )}
          </>
        )
      }}
    </RecordView>
  )
}

type Catalog = { game: string; version: string; engine: string; capacity: number; issue: string | null }
type Room = {
  id: string
  game: string
  version: string
  capacity: number
  registered: number
  private: boolean
  status: string
  bracket:
    | {
        round: number
        slot: number
        first: string
        second: string
        winner: string
        state: string
        attempt: number
        failures: number
      }[]
    | null
}
export function BracketHealth({ navigate }: { navigate?: Go }) {
  return (
    <RecordView<{ catalog: Catalog[]; rooms: Room[] }> path="brackets">
      {({ catalog, rooms }) => (
        <section className="cc-record">
          <h2>
            Official Coin formats · {catalog.filter((c) => !c.issue).length}/{catalog.length} current
          </h2>
          <p>
            One certified rules version per game, independent of entry capacity. Archived templates stay in
            history.
          </p>
          <details open={catalog.some((c) => c.issue)}>
            <summary>Template and engine checks</summary>
            {GAME_MANIFESTS.map((g) => {
              const rows = catalog.filter((c) => c.game === g.id)
              return (
                <p key={g.id}>
                  {g.title} · {rows[0]?.version} ·{' '}
                  {rows.map((r) => r.capacity + ' seats ' + (r.issue || '✓')).join(' / ')}
                </p>
              )
            })}
          </details>
          <h3>Recent public and private brackets</h3>
          {!rooms.length && <p>No registered brackets yet.</p>}
          {rooms.map((r) => (
            <details key={r.id}>
              <summary>
                {r.game} · {r.private ? 'Private' : 'Public'} · {r.registered}/{r.capacity} · {r.status}
              </summary>
              {navigate && <button onClick={() => navigate('competitions_instances', r.id)}>Inspect {r.id}</button>}
              {r.bracket?.map((b) => (
                <p key={b.round + '-' + b.slot}>
                  R{b.round} · {b.first || 'TBD'} / {b.second || 'TBD'} · {b.state} {b.winner} · Attempt{' '}
                  {b.attempt} · {b.failures} failures
                </p>
              ))}
            </details>
          ))}
        </section>
      )}
    </RecordView>
  )
}

export function CoinsSummary() {
  return (
    <RecordView<{ circulation: string; credits: string; debits: string; at: string }> path="coins">
      {(s) => (
        <div className="cc-signals">
          <strong>Circulating Coins · {fmt(s.circulation)}</strong>
          <span>30d credits {fmt(s.credits)}</span>
          <span>30d debits {fmt(s.debits)}</span>
          <small>Includes stake transfers · {time(s.at)}</small>
        </div>
      )}
    </RecordView>
  )
}

type Preview = {
  usersToppedUp: number
  usersUntouched: number
  totalCoinsGranted: number
  totalUsersScanned: number
  previewToken: string
}
function Maintenance() {
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  async function execute(form?: HTMLFormElement) {
    if (busy) return
    setBusy(true)
    setMsg('')
    try {
      const path = '/api/admin/wallet/reset-coins-all'
      if (!form) {
        setPreview(await apiFetch<Preview>(path + '/preview'))
        return
      }
      if (!preview) return
      const result = await apiFetch<Preview>(path, {
        method: 'POST',
        body: JSON.stringify({
          reason: new FormData(form).get('reason'),
          idempotencyKey: crypto.randomUUID(),
          confirm: true,
          previewToken: preview.previewToken,
        }),
      })
      setMsg(
        'Applied ' + fmt(result.totalCoinsGranted) + ' Coins across ' + result.usersToppedUp + ' accounts.',
      )
      setPreview(undefined)
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Unable to confirm. Check the audit trail before retrying.')
      setPreview(undefined)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="cc-record">
      <h2>Global Coin allowance</h2>
      <p>Top up all balances below 1,000 Coins. Higher balances and TEST GEL are unchanged.</p>
      {!preview ? (
        <button disabled={busy} onClick={() => execute()}>
          Preview impact
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void execute(e.currentTarget)
          }}
        >
          <p>
            {preview.usersToppedUp} of {preview.totalUsersScanned} accounts · +
            {fmt(preview.totalCoinsGranted)} Coins · {preview.usersUntouched} unchanged
          </p>
          <label>
            Reason <input name="reason" required minLength={4} maxLength={500} />
          </label>
          <label>
            {' '}
            Type TOP UP ALL <input required pattern="TOP UP ALL" autoComplete="off" />
          </label>
          <button disabled={busy || !preview.usersToppedUp}>Confirm global top-up</button>{' '}
          <button type="button" onClick={() => setPreview(undefined)}>
            Cancel
          </button>
        </form>
      )}
      <p role="status">{msg}</p>
    </section>
  )
}

type Review = {
  flags: { id: string; username: string; count: number; matches: string[] }[]
  disputes: { id: string; category: string; subject: string; status: string }[]
}
export default function CommandPanels({ tab, go, user }: { tab: Tab; go: Go; user: AdminUser }) {
  const [game, setGame] = useState<string>(GAME_MANIFESTS[0].id)
  const [version, refresh] = useState(0)
  const edit = hasPermission(user.role, 'ADMIN_MANAGE_ADMINS')
  if (tab === 'maintenance') return <Maintenance />
  if (tab === 'staff')
    return (
      <RecordView<AdminUser[]> path="staff">
        {(rows) => (
          <section className="cc-record">
            <h2>Staff directory</h2>
            <details>
              <summary>Permissions by role</summary>
              {Object.entries(ROLE_PERMISSIONS)
                .filter(([, perms]) => perms.length)
                .map(([role, perms]) => (
                  <p key={role}>
                    <strong>{role}</strong> ·{' '}
                    {perms.map((p) => p.toLowerCase().replaceAll('_', ' ')).join(', ')}
                  </p>
                ))}
            </details>
            {rows.map((r) => (
              <p key={r.id}>
                <button onClick={() => go('users', r.id)}>{r.username}</button> {r.role} · {r.status}
              </p>
            ))}
            <p>
              Review individual permissions and change roles from the player profile. Owner access is
              protected.
            </p>
          </section>
        )}
      </RecordView>
    )
  if (tab === 'integrity')
    return (
      <RecordView<Review> path="integrity">
        {({ flags, disputes }) => (
          <section className="cc-record">
            <h2>Review queue</h2>
            <p>
              Three or more disconnect losses among the last 2,000 disconnects in seven days. Investigate the
              circumstances before acting. No automatic restrictions.
            </p>
            {!flags.length && <p>No repeat indicators in this sample.</p>}
            {flags.map((f) => (
              <p key={f.id}>
                <button onClick={() => go('users', f.id)}>
                  {f.username} · {f.count} losses
                </button>{' '}
                {f.matches.map((m, i) => (
                  <button key={m} onClick={() => go('matches', m)}>
                    Match {i + 1}
                  </button>
                ))}
              </p>
            ))}
            <h2>Recent player reports</h2>
            {!disputes.length && <p>No recent competition disputes.</p>}
            {disputes.map((t) => (
              <p key={t.id}>
                <button onClick={() => go('support', t.id)}>{t.subject}</button> {t.category} · {t.status}
              </p>
            ))}
          </section>
        )}
      </RecordView>
    )
  if (tab === 'lifecycle')
    return (
      <section className="cc-record">
        <h2>Catalogue decisions</h2>
        <p>
          Staff planning status only. Public availability changes require a separately reviewed release. No
          game is removed automatically.
        </p>
        <RecordView<{ game: string; stage: string }[]> key={version} path="lifecycle">
          {(rows) => (
            <div className="cc-catalog">
              {GAME_MANIFESTS.map((g) => (
                <button key={g.id} aria-pressed={g.id === game} onClick={() => setGame(g.id)}>
                  {g.title}
                  <small>{rows.find((r) => r.game === g.id)?.stage ?? 'No decision recorded'}</small>
                </button>
              ))}
            </div>
          )}
        </RecordView>
        <h3>{GAME_MANIFESTS.find((g) => g.id === game)?.title}</h3>
        <Journal type="game" id={game} key={game} canEdit={edit} onSave={() => refresh((n) => n + 1)} />
      </section>
    )
  return <CapacityView go={go} summary={tab === 'dashboard'} edit={edit} />
}

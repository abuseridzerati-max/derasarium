import { useEffect, useState, type ReactNode } from 'react'
import { apiFetch, ApiError } from '../lib/api'

export type Go = (tab: string, id?: string) => void
function failure(error: unknown) {
  return error instanceof ApiError ? error.message : 'Request failed. Check your connection and retry.'
}

export function RecordView<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const [state, setState] = useState<{ path: string; value?: T; error?: string }>()
  const [request, setRequest] = useState(0)
  useEffect(() => {
    const ac = new AbortController()
    void apiFetch<T>('/api/admin/command/' + path, { signal: ac.signal })
      .then((value) => {
        if (!ac.signal.aborted) setState({ path, value })
      })
      .catch((e) => {
        if (!ac.signal.aborted) setState({ path, error: failure(e) })
      })
    return () => ac.abort()
  }, [path, request])
  if (!state || path !== state.path) return <p role="status">Loading records…</p>
  if (state.error)
    return (
      <p role="alert" className="cc-error">
        {state.error}{' '}
        <button
          onClick={() => {
            setState(undefined)
            setRequest((n) => n + 1)
          }}
        >
          Retry
        </button>
      </p>
    )
  return <>{children(state.value!)}</>
}

type Entry = { kind: string; body: string; at: string; author: string }
type JournalData = { choices: string[]; entries: Entry[] }
export function Journal({
  type,
  id,
  go,
  canInspectTournament = false,
  canEdit = true,
  onChoose,
  onSave,
}: {
  type: 'player' | 'support' | 'game' | 'reply' | 'capacity'
  id: string
  go?: Go
  canInspectTournament?: boolean
  canEdit?: boolean
  onChoose?: (text: string) => void
  onSave?: () => void
}) {
  const [nonce, refresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = 'journal/' + type + '/' + encodeURIComponent(id)
  async function save(form: HTMLFormElement) {
    const fields = new FormData(form)
    if (
      busy ||
      !window.confirm('Add this ' + String(fields.get('kind')) + ' entry to the permanent staff audit trail?')
    )
      return
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/admin/command/' + path, {
        method: 'POST',
        body: JSON.stringify({ kind: fields.get('kind'), body: fields.get('body'), confirm: true }),
      })
      refresh((n) => n + 1)
      onSave?.()
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <RecordView<JournalData> path={path} key={nonce}>
      {({ entries, choices }) => (
        <>
          {canEdit && (
            <form
              className="cc-line"
              onSubmit={(e) => {
                e.preventDefault()
                void save(e.currentTarget)
              }}
            >
              <select name="kind" aria-label="Entry type">
                {choices.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <input
                required
                maxLength={1000}
                type={type === 'capacity' ? 'number' : 'text'}
                min={1}
                name="body"
                aria-label="Entry text"
                placeholder={
                  type === 'capacity'
                    ? 'Warning threshold'
                    : type === 'support'
                      ? 'Note, priority reason or record ID'
                      : type === 'reply'
                        ? 'Text to insert into a draft'
                        : 'Reason or internal note'
                }
              />
              <button disabled={busy}>{busy ? 'Saving…' : 'Record'}</button>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
          {!entries.length && <p>No entries yet.</p>}
          <div className="cc-history">
            {entries.map((e, i) => (
              <div key={i}>
                <small>
                  {new Date(e.at).toLocaleString()} · {e.author}
                </small>{' '}
                <strong>{e.kind}</strong> {e.body}
                {onChoose && <button onClick={() => onChoose(e.body)}>Insert draft</button>}
                {go && (e.kind === 'Match' || (canInspectTournament && e.kind === 'Tournament')) && (
                  <button
                    onClick={() => go(e.kind === 'Match' ? 'matches' : 'competitions_instances', e.body)}
                  >
                    Inspect
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </RecordView>
  )
}

type PlayerContext = {
  presence: string
  games: { game: string; played: number; last: string; dropped: number }[]
  ratings: { at: string; game: string; before: number; after: number }[]
  threads: { id: string; category: string; status: string; subject: string }[]
}
export function PlayerContext({ id, go, revoke }: { id: string; go: Go; revoke: boolean }) {
  const [status, setStatus] = useState('')
  async function warning() {
    const message = window.prompt('Enter a warning to send in the player’s support conversation')
    if (!message?.trim() || !window.confirm('Send this warning to the player?\n' + message.trim())) return
    try {
      await apiFetch('/api/admin/command/warnings/' + encodeURIComponent(id), {
        method: 'POST',
        body: JSON.stringify({ message, confirm: true }),
      })
      setStatus('Warning sent through support.')
    } catch (e) {
      setStatus(failure(e))
    }
  }
  async function revokeSessions() {
    const reason = window.prompt('Reason for revoking every session on this account')
    if (!reason?.trim() || !window.confirm('Sign this account out on every device?')) return
    try {
      await apiFetch('/api/admin/users/' + encodeURIComponent(id) + '/sessions/revoke-all', {
        method: 'POST',
        body: JSON.stringify({ reason, confirm: true }),
      })
      setStatus('Sessions revoked.')
    } catch (e) {
      setStatus(failure(e))
    }
  }
  return (
    <div className="cc-record">
      <RecordView<PlayerContext> path={'player/' + encodeURIComponent(id)}>
        {({ presence, games, ratings, threads }) => {
          const last = games
            .map((g) => g.last)
            .sort()
            .at(-1)
          const drops = games.reduce((n, g) => n + g.dropped, 0)
          return (
            <>
              <p>
                <strong>{presence}</strong> · Last finished match{' '}
                {last ? new Date(last).toLocaleString() : 'unavailable'}
              </p>
              <p>
                Most played in last 100 results ·{' '}
                {games
                  .slice(0, 3)
                  .map((g) => g.game + ' (' + g.played + ')')
                  .join(', ') || 'No results'}{' '}
                · {drops} disconnect losses
              </p>
              <details>
                <summary>Recent ratings ({ratings.length})</summary>
                {ratings.map((r, i) => (
                  <p key={i}>
                    {new Date(r.at).toLocaleDateString()} · {r.game} · {r.before} → {r.after}
                  </p>
                ))}
              </details>
              <details>
                <summary>Support & disputes ({threads.length})</summary>
                {threads.map((t) => (
                  <button key={t.id} onClick={() => go('support', t.id)}>
                    {t.category} · {t.subject} · {t.status}
                  </button>
                ))}
              </details>
            </>
          )
        }}
      </RecordView>
      <details>
        <summary>Internal notes, decisions & appeals</summary>
        <Journal id={id} type="player" />
      </details>
      {revoke && <button onClick={warning}>Send warning</button>}{' '}
      {revoke && <button onClick={revokeSessions}>Revoke all sessions</button>}{' '}
      <span role="status">{status}</span>
    </div>
  )
}

type Evidence = {
  started: string
  ended: string
  version: string
  kind: string
  decision: string
  reason: string
  applied: string
  receipts: { id: string; score: number; reason: string; ticks: number; at: string }[] | null
}
export function Evidence({ id }: { id: string }) {
  return (
    <RecordView<Evidence> path={'evidence/' + encodeURIComponent(id)}>
      {(m) => (
        <section className="cc-record">
          <h3>Server result</h3>
          <p>
            {m.started && new Date(m.started).toLocaleString()} → {new Date(m.ended).toLocaleString()} ·{' '}
            {m.version || 'Match history'}
          </p>
          {m.receipts?.map((r) => (
            <p key={r.id}>
              {new Date(r.at).toLocaleTimeString()} · {r.id} · {r.score} points · {r.reason} · {r.ticks} ticks
            </p>
          ))}
          <p>
            {m.kind} {m.decision || m.reason || 'No recorded explanation'}{' '}
            {m.kind && (m.applied ? ' · Applied' : ' · Pending')}
          </p>
        </section>
      )}
    </RecordView>
  )
}

export function SupportStats() {
  return (
    <RecordView<{
      total: number
      replies: number
      closed: number
      response: number | null
      resolution: number | null
    }> path="service">
      {(s) => (
        <p>
          Last 30 days · {s.total} newest cases (up to 1,000) · Mean first response {s.response ?? '—'} min (
          {s.replies}) · Mean time to close {s.resolution ?? '—'} min ({s.closed})
        </p>
      )}
    </RecordView>
  )
}

import { useState } from 'react'
import { getGameManifest, type ActivityReport } from '@derasarium/shared'
import { getLibraryTitle } from '../lib/library'

function rate(matches: number, starts: number) {
  const value = starts && matches <= starts ? Math.round(100 * matches / starts) + '%' : '—'
  return <>{value} <span className="admin-analytics-sub">({matches}/{starts})</span></>
}

export default function ActivityReportView({ activity }: { activity: ActivityReport }) {
  const [activeOnly, setActiveOnly] = useState(true)
  const games = activity.games.filter(game => !activeOnly || Object.values(game.counts).some(Boolean))
  const { pool } = activity
  return (
    <section className="admin-analytics-table-card" aria-label="Live activity">
      <div className="admin-analytics-table-head">
        <div>
          <h3 className="admin-analytics-table-title">Live activity</h3>
          <p className="admin-analytics-legend">Since {new Date(activity.since).toLocaleString()} on this server. Resets on restart.</p>
          <p className="admin-analytics-legend">Anonymous browser events include guests. Counts can be incomplete. Rates compare matches with attempts, including pending attempts.</p>
        </div>
        <label className="admin-analytics-sub">
          <input type="checkbox" checked={activeOnly} onChange={e => setActiveOnly(e.target.checked)} /> Active games only
        </label>
      </div>
      <div className="admin-live-table-wrap" tabIndex={0} role="region" aria-label="Game activity">
        <table className="admin-analytics-table">
          <thead>
            <tr>
              <th scope="col">Game</th>
              {['Home views', 'Home opens / views', 'Hub views', 'Selections', 'Solo starts', 'Finishes', 'Early exits', 'Invite matches', 'Queue matches', 'Load errors'].map(label =>
                <th key={label} scope="col" className="is-num">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {!games.length && <tr><td colSpan={11}>No game activity recorded yet.</td></tr>}
            {games.map(({ gameId, counts: c }) => {
              const game = getGameManifest(gameId)
              return (
                <tr key={gameId}>
                  <th scope="row">{game ? getLibraryTitle(game) : gameId}</th>
                  <td className="is-num">{c.home_impression}</td>
                  <td className="is-num">{c.home_impression ? (100*c.home_open/c.home_impression).toFixed(1)+'%' : '—'} ({c.home_open}/{c.home_impression})</td>
                  <td className="is-num">{c.discovery}</td>
                  <td className="is-num">{c.selection}</td>
                  <td className="is-num">{c.practice_start}</td>
                  <td className="is-num">{c.practice_finish}</td>
                  <td className="is-num">{c.practice_abandon}</td>
                  <td className="is-num">{rate(c.invite_match, c.invite_start)}</td>
                  <td className="is-num">{rate(c.queue_match, c.queue_start)}</td>
                  <td className="is-num">{c.load_failure}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <details>
        <summary className="admin-analytics-table-head" style={{ cursor: 'pointer' }}>
          API timing and database connections
        </summary>
        <div className="admin-analytics-table-head">
          <p className="admin-analytics-legend">Main pool · {pool.open} open · {pool.idle} idle · {pool.waiting} waiting</p>
          <p className="admin-analytics-legend">P95 covers the last 256 responses per group.</p>
        </div>
        <div className="admin-live-table-wrap">
          <table className="admin-analytics-table" aria-label="Server response times">
            <thead><tr><th>API group</th><th>Requests</th><th>Server errors</th><th>P95</th></tr></thead>
            <tbody>{activity.api.map(row => (
              <tr key={row.group}><th scope="row">{row.group}</th><td>{row.requests}</td><td>{row.failures}</td><td>{row.p95Ms} ms</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </section>
  )
}

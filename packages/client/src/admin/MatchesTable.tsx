import type { Workspace } from './useWorkspace'
import { GAME_MANIFESTS } from '@derasarium/shared'
const GAME_OPTIONS = [
  { id: '', label: 'All Games' },
  ...GAME_MANIFESTS.map((m) => ({ id: m.id, label: m.title })),
]

export default function MatchesTable({ workspace }: { workspace: Workspace }) {
  const {
    isLoading,
    matchGameFilter,
    setMatchGameFilter,
    matchStatusFilter,
    setMatchStatusFilter,
    matchCurrencyFilter,
    setMatchCurrencyFilter,
    matchIdQuery,
    setMatchIdQuery,
    matchPage,
    matchTotal,
    matchesList,
    fetchMatches,
    inspectMatch,
  } = workspace
  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Filter by Match ID..."
          value={matchIdQuery}
          onChange={(e) => setMatchIdQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchMatches(1)}
          style={{
            flex: 1,
            minWidth: '200px',
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        />
        <select
          value={matchGameFilter}
          onChange={(e) => setMatchGameFilter(e.target.value)}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          {GAME_OPTIONS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <select
          value={matchStatusFilter}
          onChange={(e) => setMatchStatusFilter(e.target.value)}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          <option value="">All Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="COMPLETED">COMPLETED</option>
          <option value="DISCONNECTED">DISCONNECTED</option>
          <option value="INTERRUPTED">INTERRUPTED</option>
          <option value="VOIDED">VOIDED</option>
        </select>
        <select
          value={matchCurrencyFilter}
          onChange={(e) => setMatchCurrencyFilter(e.target.value)}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          <option value="">All Currencies</option>
          <option value="COINS">COINS</option>
        </select>
        <button
          type="button"
          onClick={() => fetchMatches(1)}
          style={{
            background: '#2563eb',
            color: '#fff',
            border: 'none',
            padding: '8px 18px',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          Filter Matches
        </button>
      </div>

      <div
        style={{ background: '#12131c', border: '1px solid #1e2030', borderRadius: '8px', overflowX: 'auto' }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr
              style={{
                background: '#0f1017',
                borderBottom: '1px solid #1e2030',
                color: '#94a3b8',
                textAlign: 'left',
              }}
            >
              <th style={{ padding: '12px' }}>Game / Match ID</th>
              <th style={{ padding: '12px' }}>Players & Scores</th>
              <th style={{ padding: '12px' }}>Stake</th>
              <th style={{ padding: '12px' }}>Winner</th>
              <th style={{ padding: '12px' }}>Status</th>
              <th style={{ padding: '12px' }}>Date</th>
              <th style={{ padding: '12px', textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {matchesList.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: '24px', textAlign: 'center', color: '#8b9bb4' }}>
                  No matches found.
                </td>
              </tr>
            ) : (
              matchesList.map((m) => (
                <tr key={m.id} style={{ borderBottom: '1px solid #1e2030' }}>
                  <td style={{ padding: '12px' }}>
                    <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{m.gameId}</div>
                    <div style={{ fontSize: '12px', color: '#8b9bb4', fontFamily: 'monospace' }}>{m.id}</div>
                  </td>
                  <td style={{ padding: '12px' }}>
                    <div>
                      P1: <span style={{ color: '#cbd5e1' }}>{m.player1Id}</span>{' '}
                      {m.scoreP1 != null && <strong style={{ color: '#38bdf8' }}>({m.scoreP1} pts)</strong>}
                    </div>
                    <div>
                      P2: <span style={{ color: '#cbd5e1' }}>{m.player2Id}</span>{' '}
                      {m.scoreP2 != null && <strong style={{ color: '#38bdf8' }}>({m.scoreP2} pts)</strong>}
                    </div>
                  </td>
                  <td style={{ padding: '12px', fontWeight: 600, color: '#fbbf24' }}>
                    {m.stake} {m.currency}
                  </td>
                  <td style={{ padding: '12px', fontSize: '12px', color: '#cbd5e1' }}>
                    {m.winnerId || 'Draw / None'}
                  </td>
                  <td style={{ padding: '12px' }}>
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '12px',
                        fontWeight: 600,
                        background:
                          m.status === 'VOIDED' ? '#7f1d1d' : m.status === 'ACTIVE' ? '#1e3a8a' : '#064e3b',
                        color:
                          m.status === 'VOIDED' ? '#fca5a5' : m.status === 'ACTIVE' ? '#93c5fd' : '#6ee7b7',
                      }}
                    >
                      {m.status}
                    </span>
                  </td>
                  <td style={{ padding: '12px', fontSize: '12px', color: '#94a3b8' }}>
                    {new Date(m.createdAt).toLocaleString()}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={() => inspectMatch(m.id)}
                        style={{
                          background: '#1e2030',
                          border: '1px solid #334155',
                          color: '#fff',
                          padding: '4px 10px',
                          borderRadius: '4px',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                      >
                        Inspect
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Matches Pagination */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginTop: '16px',
          color: '#94a3b8',
          fontSize: '13px',
        }}
      >
        <div>Total: {matchTotal} match(es)</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            disabled={matchPage <= 1 || isLoading}
            onClick={() => fetchMatches(matchPage - 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: matchPage <= 1 ? 'not-allowed' : 'pointer',
            }}
          >
            ← Prev
          </button>
          <span style={{ padding: '4px 8px' }}>Page {matchPage}</span>
          <button
            type="button"
            disabled={matchesList.length < 20 || isLoading}
            onClick={() => fetchMatches(matchPage + 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: matchesList.length < 20 ? 'not-allowed' : 'pointer',
            }}
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  )
}

import type { Workspace } from './useWorkspace'

export default function LedgerTable({ workspace }: { workspace: Workspace }) {
  const {
    hasPerm,
    isLoading,
    ledgerUserIdQuery,
    setLedgerUserIdQuery,
    ledgerPage,
    ledgerTotal,
    ledgerList,
    fetchLedger,
    triggerReverseLedger,
  } = workspace
  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Filter by User ID..."
          value={ledgerUserIdQuery}
          onChange={(e) => setLedgerUserIdQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchLedger(1)}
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

        <button
          type="button"
          onClick={() => fetchLedger(1)}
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
          Filter Ledger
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
              <th style={{ padding: '12px' }}>Entry ID / Date</th>
              <th style={{ padding: '12px' }}>User ID</th>
              <th style={{ padding: '12px' }}>Amount</th>
              <th style={{ padding: '12px' }}>Reason</th>
              <th style={{ padding: '12px', textAlign: 'right' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {ledgerList.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ padding: '24px', textAlign: 'center', color: '#8b9bb4' }}>
                  No ledger entries found.
                </td>
              </tr>
            ) : (
              ledgerList.map((l) => (
                <tr key={l.id} style={{ borderBottom: '1px solid #1e2030' }}>
                  <td style={{ padding: '12px' }}>
                    <div style={{ fontSize: '12px', color: '#8b9bb4', fontFamily: 'monospace' }}>{l.id}</div>
                    <div style={{ fontSize: '12px', color: '#94a3b8' }}>
                      {new Date(l.createdAt).toLocaleString()}
                    </div>
                  </td>
                  <td style={{ padding: '12px', fontFamily: 'monospace', color: '#f1f5f9' }}>{l.userId}</td>
                  <td style={{ padding: '12px' }}>
                    <span
                      style={{
                        fontWeight: 700,
                        color: l.amount >= 0 ? '#34d399' : '#f87171',
                      }}
                    >
                      {l.amount >= 0 ? `+${l.amount.toLocaleString()}` : l.amount.toLocaleString()}{' '}
                      {l.currency}
                    </span>
                  </td>
                  <td style={{ padding: '12px', color: '#cbd5e1', fontSize: '12px' }}>{l.reason}</td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    {l.currency === 'COINS' &&
                      l.amount > 0 &&
                      /^(admin_grant_coins_|admin_coin_reset:)/.test(l.reason) &&
                      hasPerm('WALLET_REVERSE_TRANSACTION') && (
                        <button
                          type="button"
                          onClick={() => triggerReverseLedger(l)}
                          style={{
                            background: '#7f1d1d',
                            color: '#fca5a5',
                            border: '1px solid #991b1b',
                            padding: '4px 10px',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            fontSize: '12px',
                          }}
                        >
                          Reverse
                        </button>
                      )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Ledger Pagination */}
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
        <div>Total: {ledgerTotal} ledger row(s)</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            disabled={ledgerPage <= 1 || isLoading}
            onClick={() => fetchLedger(ledgerPage - 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: ledgerPage <= 1 ? 'not-allowed' : 'pointer',
            }}
          >
            ← Prev
          </button>
          <span style={{ padding: '4px 8px' }}>Page {ledgerPage}</span>
          <button
            type="button"
            disabled={ledgerList.length < 20 || isLoading}
            onClick={() => fetchLedger(ledgerPage + 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: ledgerList.length < 20 ? 'not-allowed' : 'pointer',
            }}
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  )
}

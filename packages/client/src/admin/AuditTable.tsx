import type { Workspace } from './useWorkspace'
import type { AuditItem } from './adminTypes'

export default function AuditRecords({ workspace }: { workspace: Workspace }) {
  const {
    isLoading,
    auditActionFilter,
    setAuditActionFilter,
    auditTargetTypeFilter,
    setAuditTargetTypeFilter,
    auditTargetIdQuery,
    setAuditTargetIdQuery,
    auditAdminIdQuery,
    setAuditAdminIdQuery,
    auditPage,
    auditTotal,
    auditList,
    setViewingAuditJson,
    fetchAudit,
  } = workspace
  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <select
          value={auditActionFilter}
          onChange={(e) => setAuditActionFilter(e.target.value)}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          <option value="">All Action Types</option>
          <option value="ADMIN_BAN_USER">ADMIN_BAN_USER</option>
          <option value="ADMIN_SUSPEND_USER">ADMIN_SUSPEND_USER</option>
          <option value="ADMIN_UNBAN_USER">ADMIN_UNBAN_USER</option>
          <option value="ADMIN_UPDATE_USER_ROLE">ADMIN_UPDATE_USER_ROLE</option>
          <option value="ADMIN_GRANT_COINS">ADMIN_GRANT_COINS</option>
          <option value="ADMIN_RESET_COINS">ADMIN_RESET_COINS</option>
          <option value="ADMIN_RESET_COINS_ALL">ADMIN_RESET_COINS_ALL</option>
          <option value="ADMIN_VOID_MATCH">ADMIN_VOID_MATCH</option>
          <option value="ADMIN_REVERSE_LEDGER_ENTRY">ADMIN_REVERSE_LEDGER_ENTRY</option>
        </select>
        <select
          value={auditTargetTypeFilter}
          onChange={(e) => setAuditTargetTypeFilter(e.target.value)}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          <option value="">All Target Types</option>
          <option value="user">User</option>
          <option value="match">Match</option>
          <option value="ledger">Ledger</option>
          <option value="system">System</option>
        </select>
        <input
          type="text"
          placeholder="Target ID..."
          value={auditTargetIdQuery}
          onChange={(e) => setAuditTargetIdQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchAudit(1)}
          style={{
            width: '160px',
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        />
        <input
          type="text"
          placeholder="Admin ID..."
          value={auditAdminIdQuery}
          onChange={(e) => setAuditAdminIdQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchAudit(1)}
          style={{
            width: '160px',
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
          onClick={() => fetchAudit(1)}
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
          Filter Logs
        </button>
      </div>

      <div
        style={{ background: '#12131c', border: '1px solid #1e2030', borderRadius: '8px', overflowX: 'auto' }}
      >
        <AuditTable logs={auditList} onViewDetails={setViewingAuditJson} />
      </div>

      {/* Audit Pagination */}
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
        <div>Total: {auditTotal} audit event(s)</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            disabled={auditPage <= 1 || isLoading}
            onClick={() => fetchAudit(auditPage - 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: auditPage <= 1 ? 'not-allowed' : 'pointer',
            }}
          >
            ← Prev
          </button>
          <span style={{ padding: '4px 8px' }}>Page {auditPage}</span>
          <button
            type="button"
            disabled={auditList.length < 25 || isLoading}
            onClick={() => fetchAudit(auditPage + 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: auditList.length < 25 ? 'not-allowed' : 'pointer',
            }}
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  )
}
function AuditTable({
  logs,
  onViewDetails,
}: {
  logs: AuditItem[]
  onViewDetails?: (log: AuditItem) => void
}) {
  if (logs.length === 0) {
    return (
      <div style={{ padding: '24px', textAlign: 'center', color: '#8b9bb4', fontSize: '13px' }}>
        No audit records found.
      </div>
    )
  }

  return (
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
          <th style={{ padding: '12px' }}>Timestamp</th>
          <th style={{ padding: '12px' }}>Admin</th>
          <th style={{ padding: '12px' }}>Action</th>
          <th style={{ padding: '12px' }}>Target</th>
          <th style={{ padding: '12px' }}>Amount</th>
          <th style={{ padding: '12px' }}>Reason</th>
          {onViewDetails && <th style={{ padding: '12px', textAlign: 'right' }}>Details</th>}
        </tr>
      </thead>
      <tbody>
        {logs.map((log) => (
          <tr key={log.id} style={{ borderBottom: '1px solid #1e2030' }}>
            <td style={{ padding: '12px', fontSize: '12px', color: '#94a3b8' }}>
              {new Date(log.createdAt).toLocaleString()}
            </td>
            <td style={{ padding: '12px', fontFamily: 'monospace', color: '#cbd5e1' }}>{log.adminUserId}</td>
            <td style={{ padding: '12px' }}>
              <span
                style={{
                  background: '#1e293b',
                  color: '#fbbf24',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                {log.action}
              </span>
            </td>
            <td style={{ padding: '12px' }}>
              <span style={{ color: '#94a3b8', fontSize: '12px' }}>{log.targetType}: </span>
              <span style={{ fontFamily: 'monospace', color: '#f1f5f9' }}>{log.targetId ?? 'N/A'}</span>
            </td>
            <td style={{ padding: '12px' }}>
              {log.amount != null ? (
                <span style={{ color: log.amount >= 0 ? '#34d399' : '#f87171', fontWeight: 600 }}>
                  {log.amount >= 0 ? `+${log.amount}` : log.amount} {log.currency}
                </span>
              ) : (
                <span style={{ color: '#8b9bb4' }}>—</span>
              )}
            </td>
            <td style={{ padding: '12px', color: '#e2e8f0', fontSize: '12px' }}>{log.reason}</td>
            {onViewDetails && (
              <td style={{ padding: '12px', textAlign: 'right' }}>
                <button
                  type="button"
                  onClick={() => onViewDetails(log)}
                  style={{
                    background: '#1e2030',
                    border: '1px solid #334155',
                    color: '#94a3b8',
                    padding: '3px 8px',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '12px',
                  }}
                >
                  Inspect
                </button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

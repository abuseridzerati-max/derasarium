import type { Workspace } from './useWorkspace'
import { formatGEL } from './CompetitionAdminViews'

export default function PlayersTable({ workspace }: { workspace: Workspace }) {
  const {
    hasPerm,
    isLoading,
    userQuery,
    setUserQuery,
    userStatusFilter,
    setUserStatusFilter,
    userRoleFilter,
    setUserRoleFilter,
    userPage,
    userTotal,
    usersList,
    fetchUsers,
    startTestFunding,
    inspectUser,
    triggerUserAction,
  } = workspace
  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <div>
          <p style={{ margin: '5px 0 0', color: '#94a3b8', fontSize: 13 }}>
            Search accounts, inspect balances, reset 1,000-Coin allowances, and review account history.
          </p>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Search username, email, or user ID..."
          value={userQuery}
          onChange={(e) => setUserQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchUsers(1)}
          style={{
            flex: 1,
            minWidth: '240px',
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        />
        <select
          value={userStatusFilter}
          onChange={(e) => {
            setUserStatusFilter(e.target.value)
          }}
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
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="banned">Banned</option>
        </select>
        <select
          value={userRoleFilter}
          onChange={(e) => {
            setUserRoleFilter(e.target.value)
          }}
          style={{
            padding: '8px 12px',
            background: '#12131c',
            border: '1px solid #1e2030',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
          }}
        >
          <option value="">All Roles</option>
          <option value="user">User</option>
          <option value="SUPPORT">Support</option>
          <option value="MODERATOR">Moderator</option>
          <option value="ADMIN">Admin</option>
          <option value="SUPER_ADMIN">Super Admin</option>
          <option value="OWNER">Owner</option>
        </select>
        <button
          type="button"
          onClick={() => fetchUsers(1)}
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
          Search
        </button>
      </div>

      <div
        style={{ background: '#12131c', border: '1px solid #1e2030', borderRadius: '8px', overflowX: 'auto' }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 1,
                background: '#0f1017',
                borderBottom: '1px solid #1e2030',
                color: '#94a3b8',
                textAlign: 'left',
              }}
            >
              <th style={{ padding: '12px' }}>User / ID</th>
              <th style={{ padding: '12px' }}>Role</th>
              <th style={{ padding: '12px' }}>Status</th>
              <th style={{ padding: '12px' }}>Balances</th>
              <th style={{ padding: '12px' }}>TEST GEL · NO REAL MONEY</th>
              <th style={{ padding: '12px' }}>Registered</th>
              <th style={{ padding: '12px', textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {usersList.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: '24px', textAlign: 'center', color: '#8b9bb4' }}>
                  No users matching criteria.
                </td>
              </tr>
            ) : (
              usersList.map((u) => (
                <tr key={u.id} style={{ borderBottom: '1px solid #1e2030' }}>
                  <td style={{ padding: '12px' }}>
                    <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{u.username}</div>
                    <div style={{ fontSize: '12px', color: '#8b9bb4', fontFamily: 'monospace' }}>{u.id}</div>
                    {u.email && <div style={{ fontSize: '12px', color: '#94a3b8' }}>{u.email}</div>}
                  </td>
                  <td style={{ padding: '12px' }}>
                    <span
                      style={{
                        background: '#1e293b',
                        color: '#cbd5e1',
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '12px',
                        fontWeight: 500,
                      }}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td style={{ padding: '12px' }}>
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontSize: '12px',
                        fontWeight: 600,
                        background:
                          u.status === 'banned'
                            ? '#7f1d1d'
                            : u.status === 'suspended'
                              ? '#78350f'
                              : '#064e3b',
                        color:
                          u.status === 'banned'
                            ? '#fca5a5'
                            : u.status === 'suspended'
                              ? '#fcd34d'
                              : '#6ee7b7',
                      }}
                    >
                      {u.status.toUpperCase()}
                    </span>
                  </td>
                  <td style={{ padding: '12px' }}>
                    <div>
                      <span style={{ color: '#34d399', fontWeight: 600 }}>
                        {u.balances?.coins.toLocaleString() ?? 'Restricted'}
                      </span>{' '}
                      Coins
                    </div>
                  </td>
                  <td style={{ padding: '12px', whiteSpace: 'nowrap' }}>
                    <div>
                      <span style={{ color: '#93c5fd', fontWeight: 700 }}>
                        {u.sandboxBalances ? formatGEL(u.sandboxBalances.availableMinor) : '—'}
                      </span>{' '}
                      available
                    </div>
                    <div style={{ color: '#94a3b8', fontSize: 12 }}>
                      {u.sandboxBalances ? formatGEL(u.sandboxBalances.reservedMinor) : '—'} reserved
                    </div>
                  </td>
                  <td style={{ padding: '12px', fontSize: '12px', color: '#94a3b8' }}>
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={() => inspectUser(u.id)}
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
                      {hasPerm('WALLET_GRANT_COINS') && (
                        <button
                          type="button"
                          onClick={() => triggerUserAction('reset_coins', u)}
                          style={{
                            background: '#0e7490',
                            color: '#fff',
                            border: 'none',
                            padding: '4px 8px',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            fontSize: '12px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Reset to 1,000
                        </button>
                      )}
                      {hasPerm('WALLET_GRANT_SANDBOX') && (
                        <button
                          type="button"
                          onClick={() => startTestFunding(u)}
                          style={{
                            background: '#065f46',
                            color: '#fff',
                            border: 'none',
                            padding: '4px 8px',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            fontSize: '12px',
                          }}
                        >
                          Grant TEST GEL
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* User Pagination */}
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
        <div>Total: {userTotal} user(s)</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            disabled={userPage <= 1 || isLoading}
            onClick={() => fetchUsers(userPage - 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: userPage <= 1 ? 'not-allowed' : 'pointer',
            }}
          >
            ← Prev
          </button>
          <span style={{ padding: '4px 8px' }}>Page {userPage}</span>
          <button
            type="button"
            disabled={usersList.length < 20 || isLoading}
            onClick={() => fetchUsers(userPage + 1)}
            style={{
              background: '#1e2030',
              border: '1px solid #334155',
              color: '#cbd5e1',
              padding: '4px 12px',
              borderRadius: '4px',
              cursor: usersList.length < 20 ? 'not-allowed' : 'pointer',
            }}
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  SUPPORT_BODY_MAX_LENGTH,
  SUPPORT_STATUSES,
  validateSupportBody,
  type AdminSupportStaffOption,
  type AdminSupportThreadDetail,
  type AdminSupportThreadSummary,
  type SupportStatus,
} from '@fugluck/shared'
import { apiFetch, ApiError } from '../lib/api'

type AdminSupportInboxViewProps = {
  currentAdminId: string
  canManage: boolean
  refreshNonce: number
  onInspectUser?: (userId: string) => void
  onUnreadCountChange?: (count: number) => void
}

const STATUS_LABELS: Record<SupportStatus, string> = {
  OPEN: 'Open',
  PENDING_PLAYER: 'Pending Player',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
}

const CATEGORY_LABELS: Record<string, string> = {
  ACCOUNT: 'Account',
  MATCH_ISSUE: 'Match Issue',
  TOURNAMENT: 'Tournament',
  BUG_REPORT: 'Bug Report',
  COINS_WALLET: 'Coins & Balance',
  FAIR_PLAY: 'Fair Play',
  OTHER: 'Other',
}

function formatTs(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export default function AdminSupportInboxView({
  currentAdminId,
  canManage,
  refreshNonce,
  onInspectUser,
  onUnreadCountChange,
}: AdminSupportInboxViewProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | SupportStatus>('OPEN')
  const [assignedFilter, setAssignedFilter] = useState<string>('ALL')
  const [searchInput, setSearchInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [page, setPage] = useState(1)

  const [threads, setThreads] = useState<AdminSupportThreadSummary[]>([])
  const [total, setTotal] = useState(0)
  const [statusCounts, setStatusCounts] = useState<Record<SupportStatus, number>>({
    OPEN: 0,
    PENDING_PLAYER: 0,
    RESOLVED: 0,
    CLOSED: 0,
  })
  const [staffOptions, setStaffOptions] = useState<AdminSupportStaffOption[]>([])
  const [loadingList, setLoadingList] = useState(false)

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminSupportThreadDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [replyBody, setReplyBody] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const selectedIdRef = useRef<string | null>(null)
  selectedIdRef.current = selectedThreadId
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const loadStaff = useCallback(async () => {
    try {
      const res = await apiFetch<{ staff: AdminSupportStaffOption[] }>('/api/admin/support/staff')
      setStaffOptions(res.staff ?? [])
    } catch {
      // Non-fatal
    }
  }, [])

  const loadThreads = useCallback(
    async (opts?: { silent?: boolean; targetPage?: number; queryOverride?: string }) => {
      const silent = opts?.silent ?? false
      const targetPage = opts?.targetPage ?? page
      const q = opts?.queryOverride !== undefined ? opts.queryOverride : appliedQuery
      if (!silent) setLoadingList(true)
      try {
        const params = new URLSearchParams()
        if (statusFilter !== 'ALL') params.set('status', statusFilter)
        if (assignedFilter !== 'ALL') params.set('assigned', assignedFilter)
        if (q.trim()) params.set('query', q.trim())
        params.set('page', String(targetPage))
        params.set('limit', '25')

        const res = await apiFetch<{
          threads: AdminSupportThreadSummary[]
          total: number
          statusCounts: Record<SupportStatus, number>
          staffUnreadThreadsCount: number
        }>(`/api/admin/support/threads?${params.toString()}`)

        setThreads(res.threads ?? [])
        setTotal(res.total ?? 0)
        if (res.statusCounts) setStatusCounts(res.statusCounts)
        onUnreadCountChange?.(res.staffUnreadThreadsCount ?? 0)
      } catch (err) {
        if (!silent) {
          setFeedback({
            kind: 'error',
            text: err instanceof ApiError ? err.message : 'Failed to load support inbox.',
          })
        }
      } finally {
        if (!silent) setLoadingList(false)
      }
    },
    [statusFilter, assignedFilter, appliedQuery, page, onUnreadCountChange],
  )

  const loadThreadDetail = useCallback(async (threadId: string, silent = false) => {
    if (!silent) setLoadingDetail(true)
    try {
      const res = await apiFetch<AdminSupportThreadDetail>(
        `/api/admin/support/threads/${encodeURIComponent(threadId)}`,
      )
      setDetail(res)
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, unreadForStaffCount: 0 } : t)),
      )
    } catch (err) {
      if (!silent) {
        setFeedback({
          kind: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load support thread.',
        })
      }
    } finally {
      if (!silent) setLoadingDetail(false)
    }
  }, [])

  useEffect(() => {
    void loadStaff()
  }, [loadStaff])

  useEffect(() => {
    void loadThreads({ silent: false })
  }, [loadThreads, refreshNonce])

  useEffect(() => {
    if (selectedThreadId && refreshNonce > 0) {
      void loadThreadDetail(selectedThreadId, true)
    }
  }, [refreshNonce, selectedThreadId, loadThreadDetail])

  // Visibility-aware 8s polling while Support Inbox tab is active
  useEffect(() => {
    let cancelled = false
    const intervalId = window.setInterval(() => {
      if (cancelled || document.visibilityState === 'hidden') return
      void loadThreads({ silent: true })
      if (selectedIdRef.current) {
        void loadThreadDetail(selectedIdRef.current, true)
      }
    }, 8_000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [loadThreads, loadThreadDetail])

  useEffect(() => {
    if (detail?.messages.length) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [detail?.messages.length])

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault()
    setPage(1)
    setAppliedQuery(searchInput.trim())
    void loadThreads({ silent: false, targetPage: 1, queryOverride: searchInput.trim() })
  }

  function handleSelectThread(threadId: string) {
    setFeedback(null)
    setReplyBody('')
    setSelectedThreadId(threadId)
    void loadThreadDetail(threadId, false)
  }

  async function handleSendStaffReply(postStatus: 'PENDING_PLAYER' | 'RESOLVED') {
    if (!detail || !canManage) return
    setFeedback(null)

    const bodyCheck = validateSupportBody(replyBody)
    if (!bodyCheck.valid) {
      setFeedback({ kind: 'error', text: bodyCheck.error })
      return
    }

    setBusyAction(true)
    try {
      await apiFetch(`/api/admin/support/threads/${encodeURIComponent(detail.thread.id)}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          message: bodyCheck.value,
          status: postStatus,
        }),
      })
      setReplyBody('')
      setFeedback({
        kind: 'ok',
        text: postStatus === 'RESOLVED' ? 'Reply sent and thread marked resolved.' : 'Reply sent to player.',
      })
      await Promise.all([
        loadThreadDetail(detail.thread.id, true),
        loadThreads({ silent: true }),
      ])
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to send staff reply.',
      })
    } finally {
      setBusyAction(false)
    }
  }

  async function handleStatusChange(nextStatus: SupportStatus) {
    if (!detail || !canManage || nextStatus === detail.thread.status) return
    setFeedback(null)
    setBusyAction(true)
    try {
      await apiFetch(`/api/admin/support/threads/${encodeURIComponent(detail.thread.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      })
      setFeedback({ kind: 'ok', text: `Thread status updated to ${STATUS_LABELS[nextStatus]}.` })
      await Promise.all([
        loadThreadDetail(detail.thread.id, true),
        loadThreads({ silent: true }),
      ])
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update thread status.',
      })
    } finally {
      setBusyAction(false)
    }
  }

  async function handleAssignChange(nextAdminId: string) {
    if (!detail || !canManage) return
    setFeedback(null)
    setBusyAction(true)
    try {
      await apiFetch(`/api/admin/support/threads/${encodeURIComponent(detail.thread.id)}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedAdminId: nextAdminId || null }),
      })
      setFeedback({
        kind: 'ok',
        text: nextAdminId ? 'Thread assignment updated.' : 'Thread unassigned.',
      })
      await Promise.all([
        loadThreadDetail(detail.thread.id, true),
        loadThreads({ silent: true }),
      ])
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update assignment.',
      })
    } finally {
      setBusyAction(false)
    }
  }

  const totalAll =
    statusCounts.OPEN + statusCounts.PENDING_PLAYER + statusCounts.RESOLVED + statusCounts.CLOSED

  return (
    <div className="admin-support-root">
      <div className="admin-support-header">
        <div>
          <h2 className="admin-support-title">Support Inbox</h2>
          <p className="admin-support-subtitle">
            Player support requests · Auto-refreshes every 8s while open
          </p>
        </div>
        <div className="admin-support-kpis">
          <span className="admin-support-kpi admin-support-kpi--open">
            Open: <strong>{statusCounts.OPEN}</strong>
          </span>
          <span className="admin-support-kpi admin-support-kpi--pending">
            Pending Player: <strong>{statusCounts.PENDING_PLAYER}</strong>
          </span>
          <span className="admin-support-kpi">
            Resolved: <strong>{statusCounts.RESOLVED}</strong>
          </span>
          <span className="admin-support-kpi">
            Closed: <strong>{statusCounts.CLOSED}</strong>
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`admin-support-banner admin-support-banner--${feedback.kind}`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notice">
            ✕
          </button>
        </div>
      )}

      <div className="admin-support-split">
        {/* LEFT PANE: FILTERABLE QUEUE */}
        <aside className="admin-support-queue">
          <div className="admin-support-filters">
            <div className="admin-support-status-pills">
              {(['ALL', ...SUPPORT_STATUSES] as const).map((st) => {
                const count = st === 'ALL' ? totalAll : statusCounts[st]
                return (
                  <button
                    key={st}
                    type="button"
                    className={`admin-support-pill${statusFilter === st ? ' is-active' : ''}`}
                    onClick={() => {
                      setStatusFilter(st)
                      setPage(1)
                    }}
                  >
                    {st === 'ALL' ? 'All' : STATUS_LABELS[st]}{' '}
                    <span className="admin-support-mono">({count})</span>
                  </button>
                )
              })}
            </div>

            <form className="admin-support-search" onSubmit={handleSearchSubmit}>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search username, email, subject, or thread ID"
                aria-label="Search support threads"
              />
              <button type="submit">Filter</button>
            </form>

            <div className="admin-support-assign-filter">
              <label htmlFor="admin-support-assigned-select">Assignee</label>
              <select
                id="admin-support-assigned-select"
                value={assignedFilter}
                onChange={(e) => {
                  setAssignedFilter(e.target.value)
                  setPage(1)
                }}
              >
                <option value="ALL">All Assignees</option>
                <option value="me">Assigned to Me</option>
                <option value="unassigned">Unassigned</option>
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.username} ({s.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="admin-support-list">
            {loadingList && threads.length === 0 ? (
              <div className="admin-support-empty">Loading threads...</div>
            ) : threads.length === 0 ? (
              <div className="admin-support-empty">No support threads match the current filters.</div>
            ) : (
              threads.map((item) => {
                const isSelected = item.id === selectedThreadId
                const hasUnread = item.unreadForStaffCount > 0
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`admin-support-row${isSelected ? ' is-selected' : ''}${hasUnread ? ' is-unread' : ''}`}
                    onClick={() => handleSelectThread(item.id)}
                  >
                    <div className="admin-support-row__top">
                      <span className="admin-support-row__player">{item.playerUsername}</span>
                      <span className={`admin-support-badge admin-support-badge--${item.status}`}>
                        {STATUS_LABELS[item.status]}
                      </span>
                    </div>
                    <div className="admin-support-row__subject">{item.subject}</div>
                    {item.lastMessagePreview && (
                      <div className="admin-support-row__preview">{item.lastMessagePreview}</div>
                    )}
                    <div className="admin-support-row__meta">
                      <span>{CATEGORY_LABELS[item.category] ?? item.category}</span>
                      <span>
                        {item.assignedAdminUsername ? `@${item.assignedAdminUsername}` : 'Unassigned'}
                      </span>
                      <span className="admin-support-mono">
                        {hasUnread && (
                          <strong className="admin-support-unread-dot">
                            {item.unreadForStaffCount} new ·{' '}
                          </strong>
                        )}
                        {formatTs(item.lastMessageAt)}
                      </span>
                    </div>
                  </button>
                )
              })
            )}
          </div>

          {total > 25 && (
            <div className="admin-support-pagination">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                ← Prev
              </button>
              <span className="admin-support-mono">
                Page {page} / {Math.max(1, Math.ceil(total / 25))}
              </span>
              <button
                type="button"
                disabled={page * 25 >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </aside>

        {/* RIGHT PANE: CONVERSATION & PLAYER CONTEXT */}
        <section className="admin-support-detail">
          {!selectedThreadId ? (
            <div className="admin-support-empty admin-support-empty--detail">
              Select a support thread from the left queue to review player context and reply.
            </div>
          ) : loadingDetail && !detail ? (
            <div className="admin-support-empty admin-support-empty--detail">
              Loading conversation...
            </div>
          ) : detail ? (
            <>
              <header className="admin-support-detail__header">
                <div style={{ minWidth: 0 }}>
                  <h3 className="admin-support-detail__subject">{detail.thread.subject}</h3>
                  <div className="admin-support-detail__submeta">
                    <span className="admin-support-mono">{detail.thread.id}</span>
                    <span>·</span>
                    <span>{CATEGORY_LABELS[detail.thread.category] ?? detail.thread.category}</span>
                    <span>·</span>
                    <span className="admin-support-mono">Opened {formatTs(detail.thread.createdAt)}</span>
                  </div>
                </div>

                <div className="admin-support-detail__controls">
                  <label className="admin-support-control">
                    <span>Status</span>
                    <select
                      value={detail.thread.status}
                      disabled={!canManage || busyAction}
                      onChange={(e) => void handleStatusChange(e.target.value as SupportStatus)}
                    >
                      {SUPPORT_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="admin-support-control">
                    <span>Assigned</span>
                    <select
                      value={detail.thread.assignedAdminId ?? ''}
                      disabled={!canManage || busyAction}
                      onChange={(e) => void handleAssignChange(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {staffOptions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.username}
                          {s.id === currentAdminId ? ' (You)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </header>

              <div className="admin-support-player-card">
                <div className="admin-support-player-card__info">
                  <div>
                    <strong>{detail.player.username}</strong>{' '}
                    <span className="admin-support-mono" style={{ color: '#8b9bb4', fontSize: '11px' }}>
                      ({detail.player.id})
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: '#cbd5e1' }}>
                    {detail.player.email ?? 'No email'} ·{' '}
                    {detail.player.isEmailVerified ? 'Verified' : 'Unverified'} · Status:{' '}
                    <strong>{detail.player.status}</strong>
                  </div>
                </div>
                <div className="admin-support-player-card__stats">
                  <span className="admin-support-mono" style={{ color: '#fbbf24' }}>
                    {detail.player.coinsBalance.toLocaleString()} COINS
                  </span>
                  <span className="admin-support-mono" style={{ color: '#cbd5e1' }}>
                    {detail.player.gamesWon}/{detail.player.gamesPlayed} W/G
                  </span>
                  <span className="admin-support-mono" style={{ color: '#8b9bb4' }}>
                    {detail.player.openThreadsCount} active
                  </span>
                  {onInspectUser && (
                    <button
                      type="button"
                      className="admin-support-inspect-btn"
                      onClick={() => onInspectUser(detail.player.id)}
                    >
                      Inspect User
                    </button>
                  )}
                </div>
              </div>

              <div className="admin-support-messages">
                {detail.messages.map((msg) => {
                  const isStaff = msg.senderRole === 'STAFF'
                  return (
                    <div
                      key={msg.id}
                      className={`admin-support-msg ${isStaff ? 'admin-support-msg--staff' : 'admin-support-msg--player'}`}
                    >
                      <div className="admin-support-msg__meta">
                        <strong>
                          {isStaff
                            ? `${msg.senderUsername ?? 'Staff'} (Staff)`
                            : `${msg.senderUsername ?? detail.player.username} (Player)`}
                        </strong>
                        <span className="admin-support-mono">{formatTs(msg.createdAt)}</span>
                      </div>
                      <div className="admin-support-msg__bubble">{msg.body}</div>
                    </div>
                  )
                })}
                <div ref={messagesEndRef} />
              </div>

              <div className="admin-support-composer">
                {detail.thread.status === 'CLOSED' ? (
                  <div className="admin-support-closed-bar">
                    <span>This thread is closed. Reopen the status above before sending a reply.</span>
                    {canManage && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleStatusChange('OPEN')}
                      >
                        Reopen Thread
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <textarea
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      maxLength={SUPPORT_BODY_MAX_LENGTH}
                      rows={3}
                      placeholder={
                        canManage
                          ? 'Write a plain-text reply to the player...'
                          : 'Read-only access (SUPPORT_MANAGE required to reply).'
                      }
                      disabled={!canManage || busyAction}
                      aria-label="Staff reply message"
                    />
                    <div className="admin-support-composer__footer">
                      <span className="admin-support-mono" style={{ fontSize: '11px', color: '#8b9bb4' }}>
                        {replyBody.length}/{SUPPORT_BODY_MAX_LENGTH} · Logged to Admin Audit
                      </span>
                      <div className="admin-support-composer__btns">
                        <button
                          type="button"
                          className="admin-support-btn admin-support-btn--secondary"
                          disabled={!canManage || busyAction || replyBody.trim().length === 0}
                          onClick={() => void handleSendStaffReply('RESOLVED')}
                        >
                          Send &amp; Mark Resolved
                        </button>
                        <button
                          type="button"
                          className="admin-support-btn admin-support-btn--primary"
                          disabled={!canManage || busyAction || replyBody.trim().length === 0}
                          onClick={() => void handleSendStaffReply('PENDING_PLAYER')}
                        >
                          Send Reply
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  )
}

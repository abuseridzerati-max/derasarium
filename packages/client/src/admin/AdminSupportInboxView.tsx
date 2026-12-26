import { Journal, type Go } from './CommandRecords'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { io, type Socket } from 'socket.io-client'
import {
  SUPPORT_BODY_MAX_LENGTH,
  validateSupportBody,
  type AdminSupportStaffOption,
  type AdminSupportThreadDetail,
  type AdminSupportThreadSummary,
  type SupportMessageItem,
  type SupportStatus,
  type SupportTypingPayload,
  type SupportUpdatePayload,
} from '@derasarium/shared'
import Avatar from '../components/Avatar'
import { SendIcon } from '../components/icons'
import { API_URL, apiFetch, ApiError } from '../lib/api'

type AdminSupportInboxViewProps = {
  initialThread?: string
  navigate: Go
  currentAdminId: string
  canManage: boolean
  canInspectTournament: boolean
  refreshNonce: number
  onInspectUser?: (userId: string) => void
  onUnreadCountChange?: (count: number) => void
}

type FilterTab = 'ACTIVE' | 'RESOLVED' | 'ALL'

const CATEGORY_LABELS: Record<string, string> = {
  ACCOUNT: 'Account',
  MATCH_ISSUE: 'Match Issue',
  TOURNAMENT: 'Tournament',
  BUG_REPORT: 'Bug Report',
  COINS_WALLET: 'Coins & Balance',
  FAIR_PLAY: 'Fair Play',
  OTHER: 'General',
}

const GROUP_WINDOW_MS = 5 * 60 * 1000

function statusChipLabel(status: SupportStatus): string {
  if (status === 'OPEN') return 'Waiting'
  if (status === 'PENDING_PLAYER') return 'Replied'
  if (status === 'RESOLVED') return 'Resolved'
  return 'Closed'
}

function getDayKey(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  if (key === todayKey) return 'Today'
  if (key === yesterdayKey) return 'Yesterday'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatShortTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function formatListTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  if (getDayKey(iso) === `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`) {
    return formatShortTime(iso)
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function appendMessageDeduped(list: SupportMessageItem[], incoming: SupportMessageItem): SupportMessageItem[] {
  if (list.some((m) => m.id === incoming.id)) return list
  return [...list, incoming]
}

export default function AdminSupportInboxView({
  currentAdminId, initialThread, navigate, canInspectTournament,
  canManage,
  refreshNonce,
  onInspectUser,
  onUnreadCountChange,
}: AdminSupportInboxViewProps) {
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'RESOLVED' | 'ALL'>('ACTIVE')
  const [assignedFilter, setAssignedFilter] = useState<string>('ALL')
  const [searchInput, setSearchInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [page, setPage] = useState(1)

  const [threads, setThreads] = useState<AdminSupportThreadSummary[]>([])
  const [total, setTotal] = useState(0)
  const [activeCount, setActiveCount] = useState(0)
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
  const [socketLive, setSocketLive] = useState(false)
  const [typingByUserId, setTypingByUserId] = useState<Record<string, boolean>>({})

  const selectedIdRef = useRef<string | null>(null)
  selectedIdRef.current = selectedThreadId
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const socketRef = useRef<Socket | null>(null)
  const typingTimersRef = useRef<Map<string, number>>(new Map())
  const refreshDebounceRef = useRef<number | null>(null)

  const staffTypingStopRef = useRef<number | null>(null)
  const staffLastTypingEmitRef = useRef<number>(0)
  const staffIsTypingRef = useRef<boolean>(false)
  const staffTypingThreadRef = useRef<string | null>(null)

  const stopStaffTyping = useCallback(() => {
    if (staffTypingStopRef.current !== null) {
      window.clearTimeout(staffTypingStopRef.current)
      staffTypingStopRef.current = null
    }
    if (staffIsTypingRef.current && staffTypingThreadRef.current) {
      staffIsTypingRef.current = false
      socketRef.current?.emit('support:typing', {
        threadId: staffTypingThreadRef.current,
        isTyping: false,
      } satisfies SupportTypingPayload)
      staffTypingThreadRef.current = null
    }
  }, [])

  const notifyStaffTyping = useCallback(
    (threadId: string) => {
      if (!canManage || !socketRef.current) return
      const now = Date.now()
      if (
        !staffIsTypingRef.current ||
        staffTypingThreadRef.current !== threadId ||
        now - staffLastTypingEmitRef.current >= 2_000
      ) {
        staffIsTypingRef.current = true
        staffTypingThreadRef.current = threadId
        staffLastTypingEmitRef.current = now
        socketRef.current.emit('support:typing', {
          threadId,
          isTyping: true,
        } satisfies SupportTypingPayload)
      }
      if (staffTypingStopRef.current !== null) {
        window.clearTimeout(staffTypingStopRef.current)
      }
      staffTypingStopRef.current = window.setTimeout(() => {
        stopStaffTyping()
      }, 2_500)
    },
    [canManage, stopStaffTyping],
  )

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
          activeCount?: number
          statusCounts: Record<SupportStatus, number>
          staffUnreadThreadsCount: number
        }>(`/api/admin/support/threads?${params.toString()}`)

        setThreads(res.threads ?? [])
        setTotal(res.total ?? 0)
        if (res.statusCounts) {
          setStatusCounts(res.statusCounts)
          setActiveCount(
            typeof res.activeCount === 'number'
              ? res.activeCount
              : res.statusCounts.OPEN + res.statusCounts.PENDING_PLAYER,
          )
        }
        onUnreadCountChange?.(res.staffUnreadThreadsCount ?? 0)
      } catch (err) {
        if (!silent) {
          setFeedback({
            kind: 'error',
            text: err instanceof ApiError ? err.message : 'Failed to load support chats.',
          })
        }
      } finally {
        if (!silent) setLoadingList(false)
      }
    },
    [statusFilter, assignedFilter, appliedQuery, page, onUnreadCountChange],
  )

  const loadThreadsRef = useRef(loadThreads)
  loadThreadsRef.current = loadThreads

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
          text: err instanceof ApiError ? err.message : 'Failed to load conversation.',
        })
      }
    } finally {
      if (!silent) setLoadingDetail(false)
    }
  }, [])

  useEffect(() => {
    if (initialThread) {
      setSelectedThreadId(initialThread)
      void loadThreadDetail(initialThread,false)
    }
  },[initialThread,loadThreadDetail])

  const loadThreadDetailRef = useRef(loadThreadDetail)
  loadThreadDetailRef.current = loadThreadDetail

  const scheduleSilentListRefresh = useCallback(() => {
    if (refreshDebounceRef.current !== null) return
    refreshDebounceRef.current = window.setTimeout(() => {
      refreshDebounceRef.current = null
      void loadThreadsRef.current({ silent: true })
    }, 350)
  }, [])

  // Initial staff + thread loading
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

  // Real-time `/admin-support` Socket.IO connection
  useEffect(() => {
    const socket = io(`${API_URL}/admin-support`, {
      withCredentials: true,
      forceNew: true,
    })
    socketRef.current = socket

    socket.on('connect', () => {
      setSocketLive(true)
    })
    socket.on('disconnect', () => {
      setSocketLive(false)
    })
    socket.on('connect_error', () => {
      setSocketLive(false)
    })

    socket.on('support:update', (payload: SupportUpdatePayload) => {
      const openId = selectedIdRef.current

      if (payload.message && openId && payload.threadId === openId) {
        const incoming = payload.message
        setDetail((prev) => {
          if (!prev || prev.thread.id !== openId) return prev
          return {
            ...prev,
            thread: {
              ...prev.thread,
              status: payload.status,
              lastMessageAt: incoming.createdAt,
              lastMessageBy: incoming.senderRole,
              updatedAt: payload.updatedAt,
              playerLastReadAt: payload.playerLastReadAt ?? prev.thread.playerLastReadAt,
              staffLastReadAt:
                payload.staffLastReadAt !== undefined ? payload.staffLastReadAt : prev.thread.staffLastReadAt,
            },
            messages: appendMessageDeduped(prev.messages, incoming),
          }
        })
        if (payload.senderRole === 'PLAYER' && payload.playerUserId) {
          setTypingByUserId((prev) => {
            if (!prev[payload.playerUserId!]) return prev
            const next = { ...prev }
            delete next[payload.playerUserId!]
            return next
          })
          // Mark read immediately since staff currently has this conversation open
          void loadThreadDetailRef.current(openId, true)
        }
      } else if (payload.event === 'read' && openId && payload.threadId === openId) {
        setDetail((prev) =>
          prev && prev.thread.id === openId
            ? {
                ...prev,
                thread: {
                  ...prev.thread,
                  playerLastReadAt: payload.playerLastReadAt ?? prev.thread.playerLastReadAt,
                  staffLastReadAt:
                    payload.staffLastReadAt !== undefined ? payload.staffLastReadAt : prev.thread.staffLastReadAt,
                },
              }
            : prev,
        )
      } else if (payload.event === 'status' && openId && payload.threadId === openId) {
        setDetail((prev) =>
          prev && prev.thread.id === openId
            ? {
                ...prev,
                thread: {
                  ...prev.thread,
                  status: payload.status,
                  updatedAt: payload.updatedAt,
                },
              }
            : prev,
        )
      }

      scheduleSilentListRefresh()
    })

    socket.on('support:typing', (payload: SupportTypingPayload) => {
      if (payload.senderRole !== 'PLAYER' || !payload.userId) return
      const uid = payload.userId
      const existingTimer = typingTimersRef.current.get(uid)
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer)
        typingTimersRef.current.delete(uid)
      }

      if (payload.isTyping) {
        setTypingByUserId((prev) => (prev[uid] ? prev : { ...prev, [uid]: true }))
        const timer = window.setTimeout(() => {
          typingTimersRef.current.delete(uid)
          setTypingByUserId((prev) => {
            if (!prev[uid]) return prev
            const next = { ...prev }
            delete next[uid]
            return next
          })
        }, 6_000)
        typingTimersRef.current.set(uid, timer)
      } else {
        setTypingByUserId((prev) => {
          if (!prev[uid]) return prev
          const next = { ...prev }
          delete next[uid]
          return next
        })
      }
    })

    const timersMap = typingTimersRef.current

    return () => {
      stopStaffTyping()
      if (refreshDebounceRef.current !== null) {
        window.clearTimeout(refreshDebounceRef.current)
        refreshDebounceRef.current = null
      }
      for (const timerId of timersMap.values()) {
        window.clearTimeout(timerId)
      }
      timersMap.clear()
      socket.disconnect()
      socketRef.current = null
      setSocketLive(false)
    }
  }, [scheduleSilentListRefresh, stopStaffTyping])

  // Gentle 20s visibility-aware fallback poll
  useEffect(() => {
    let cancelled = false
    const intervalId = window.setInterval(() => {
      if (cancelled || document.visibilityState === 'hidden') return
      void loadThreads({ silent: true })
      if (selectedIdRef.current) {
        void loadThreadDetail(selectedIdRef.current, true)
      }
    }, 20_000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [loadThreads, loadThreadDetail])

  // Auto-scroll to latest message or typing bubble
  const openPlayerTyping = Boolean(detail?.player.id && typingByUserId[detail.player.id])
  useEffect(() => {
    if (detail?.messages.length || openPlayerTyping) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [detail?.messages.length, openPlayerTyping])

  const resizeComposer = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(120, Math.max(40, el.scrollHeight))}px`
  }, [])

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault()
    setPage(1)
    setAppliedQuery(searchInput.trim())
    void loadThreads({ silent: false, targetPage: 1, queryOverride: searchInput.trim() })
  }

  function handleSelectThread(threadId: string) {
    stopStaffTyping()
    setFeedback(null)
    setReplyBody('')
    if (composerRef.current) composerRef.current.style.height = '40px'
    setSelectedThreadId(threadId)
    void loadThreadDetail(threadId, false)
  }

  const handleSendStaffReply = useCallback(async () => {
    if (!detail || !canManage || busyAction) return
    setFeedback(null)

    const bodyCheck = validateSupportBody(replyBody)
    if (!bodyCheck.valid) {
      setFeedback({ kind: 'error', text: bodyCheck.error })
      return
    }

    stopStaffTyping()
    setBusyAction(true)
    try {
      const res = await apiFetch<{
        message: SupportMessageItem
        status: SupportStatus
        assignedAdminId: string | null
        updatedAt: string
      }>(`/api/admin/support/threads/${encodeURIComponent(detail.thread.id)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ message: bodyCheck.value }),
      })
      setReplyBody('')
      if (composerRef.current) composerRef.current.style.height = '40px'
      setDetail((prev) =>
        prev && prev.thread.id === detail.thread.id
          ? {
              ...prev,
              thread: {
                ...prev.thread,
                status: res.status,
                assignedAdminId: res.assignedAdminId,
                lastMessageAt: res.message.createdAt,
                lastMessageBy: 'STAFF',
                updatedAt: res.updatedAt,
              },
              messages: appendMessageDeduped(prev.messages, res.message),
            }
          : prev,
      )
      scheduleSilentListRefresh()
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to send reply.',
      })
    } finally {
      setBusyAction(false)
    }
  }, [detail, canManage, busyAction, replyBody, stopStaffTyping, scheduleSilentListRefresh])

  function handleComposerKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (canManage && replyBody.trim().length > 0 && !busyAction) {
        void handleSendStaffReply()
      }
    }
  }

  async function handleToggleResolve() {
    if (!detail || !canManage || busyAction) return
    const nextStatus: SupportStatus =
      detail.thread.status === 'RESOLVED' || detail.thread.status === 'CLOSED' ? 'OPEN' : 'RESOLVED'
    setFeedback(null)
    setBusyAction(true)
    try {
      await apiFetch(`/api/admin/support/threads/${encodeURIComponent(detail.thread.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      })
      setFeedback({
        kind: 'ok',
        text: nextStatus === 'RESOLVED' ? 'Chat marked resolved.' : 'Chat reopened.',
      })
      await Promise.all([
        loadThreadDetail(detail.thread.id, true),
        loadThreads({ silent: true }),
      ])
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update chat status.',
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
        text: nextAdminId ? 'Chat assignment updated.' : 'Chat unassigned.',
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

  const filterTabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'ACTIVE', label: 'Active', count: activeCount },
    { id: 'RESOLVED', label: 'Resolved', count: statusCounts.RESOLVED },
    { id: 'ALL', label: 'All', count: totalAll },
  ]

  const lastStaffMsgId = detail
    ? ([...detail.messages].reverse().find((m) => m.senderRole === 'STAFF')?.id ?? null)
    : null
  const lastStaffMsg =
    detail && lastStaffMsgId ? (detail.messages.find((m) => m.id === lastStaffMsgId) ?? null) : null
  const playerSeenLastStaffMsg = Boolean(
    detail &&
      lastStaffMsg &&
      detail.thread.playerLastReadAt &&
      new Date(detail.thread.playerLastReadAt).getTime() >= new Date(lastStaffMsg.createdAt).getTime(),
  )

  const isResolvedOrClosed =
    detail?.thread.status === 'RESOLVED' || detail?.thread.status === 'CLOSED'

  return (
    <div className="admin-support-root">
      <div className="admin-support-header">
        <div>
          <div className="admin-support-title-row">
            <h2 className="admin-support-title">Support Chat</h2>
            <span className={`admin-support-live-pill${socketLive ? ' is-live' : ''}`}>
              <span className="admin-support-live-pill__dot" aria-hidden="true" />
              {socketLive ? 'Live' : 'Reconnecting...'}
            </span>
          </div>
          <p className="admin-support-subtitle">
            Real-time player support conversations
          </p>
        </div>
        <div className="admin-support-kpis">
          <span className="admin-support-kpi admin-support-kpi--open">
            Active: <strong>{activeCount}</strong>
          </span>
          <span className="admin-support-kpi admin-support-kpi--pending">
            Waiting: <strong>{statusCounts.OPEN}</strong>
          </span>
          <span className="admin-support-kpi">
            Resolved: <strong>{statusCounts.RESOLVED}</strong>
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
        {/* LEFT PANE: LIVE CONVERSATION LIST */}
        <aside className="admin-support-queue">
          <div className="admin-support-filters">
            <div className="admin-support-status-pills">
              {filterTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`admin-support-pill${statusFilter === tab.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setStatusFilter(tab.id)
                    setPage(1)
                  }}
                >
                  {tab.label} <span className="admin-support-mono">({tab.count})</span>
                </button>
              ))}
            </div>

            <form className="admin-support-search" onSubmit={handleSearchSubmit}>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search player username or email"
                aria-label="Search support chats"
              />
              <button type="submit">Find</button>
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
                <option value="ALL">All Staff</option>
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
              <div className="admin-support-empty">Loading chats...</div>
            ) : threads.length === 0 ? (
              <div className="admin-support-empty">No conversations match these filters.</div>
            ) : (
              threads.map((item) => {
                const isSelected = item.id === selectedThreadId
                const hasUnread = item.unreadForStaffCount > 0
                const isTyping = Boolean(typingByUserId[item.userId])
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`admin-support-row${isSelected ? ' is-selected' : ''}${hasUnread ? ' is-unread' : ''}`}
                    onClick={() => handleSelectThread(item.id)}
                  >
                    <Avatar username={item.playerUsername} size={34} />
                    <div className="admin-support-row__content">
                      <div className="admin-support-row__top">
                        <span className="admin-support-row__player">{item.playerUsername}</span>
                        <span className="admin-support-row__time admin-support-mono">
                          {formatListTime(item.lastMessageAt)}
                        </span>
                      </div>

                      <div className="admin-support-row__preview-row">
                        {isTyping ? (
                          <span className="admin-support-row__typing">typing...</span>
                        ) : (
                          <span className="admin-support-row__preview">
                            {item.lastMessagePreview ?? 'No messages yet'}
                          </span>
                        )}
                        {hasUnread && (
                          <span className="admin-support-unread-badge">
                            {item.unreadForStaffCount > 99 ? '99+' : item.unreadForStaffCount}
                          </span>
                        )}
                      </div>

                      <div className="admin-support-row__meta">
                        <span className={`admin-support-badge admin-support-badge--${item.status}`}>
                          {statusChipLabel(item.status)} · {item.priority ?? 'Normal'}
                        </span>
                        <span className="admin-support-row__assignee">
                          {item.assignedAdminUsername ? `@${item.assignedAdminUsername}` : 'Unassigned'}
                        </span>
                      </div>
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

        {/* RIGHT PANE: LIVE CHAT STREAM & COMPACT PLAYER CONTEXT */}
        <section className="admin-support-detail">
          {!selectedThreadId ? (
            <div className="admin-support-empty admin-support-empty--detail">
              Select a player conversation from the left to start chatting in real time.
            </div>
          ) : loadingDetail && !detail ? (
            <div className="admin-support-empty admin-support-empty--detail">
              Loading conversation...
            </div>
          ) : detail ? (
            <>
              <header className="admin-support-context-bar">
                <div className="admin-support-context-bar__player">
                  <Avatar username={detail.player.username} size={38} />
                  <div className="admin-support-context-bar__identity">
                    <div className="admin-support-context-bar__name-row">
                      <strong>{detail.player.username}</strong>
                      <span className={`admin-support-badge admin-support-badge--${detail.thread.status}`}>
                        {statusChipLabel(detail.thread.status)}
                      </span>
                      <span className="admin-support-topic-pill">
                        {CATEGORY_LABELS[detail.thread.category] ?? detail.thread.category}
                      </span>
                    </div>
                    <div className="admin-support-context-bar__stats">
                      <span className="admin-support-mono" style={{ color: '#fbbf24' }}>
                        {detail.player.coinsBalance == null ? 'Balance restricted' : detail.player.coinsBalance.toLocaleString() + ' COINS'}
                      </span>
                      <span>·</span>
                      <span className="admin-support-mono">
                        {detail.player.gamesWon}/{detail.player.gamesPlayed} W/G
                      </span>
                      <span>·</span>
                      <span>
                        {detail.player.email ?? 'No email'} ({detail.player.isEmailVerified ? 'Verified' : 'Unverified'})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="admin-support-context-bar__actions">
                  {onInspectUser && (
                    <button
                      type="button"
                      className="admin-support-inspect-btn"
                      onClick={() => onInspectUser(detail.player.id)}
                    >
                      Inspect User
                    </button>
                  )}

                  <select
                    aria-label="Assign staff member"
                    className="admin-support-assign-select"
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

                  <button
                    type="button"
                    className={`admin-support-btn ${isResolvedOrClosed ? 'admin-support-btn--secondary' : 'admin-support-btn--resolve'}`}
                    disabled={!canManage || busyAction}
                    onClick={() => void handleToggleResolve()}
                  >
                    {isResolvedOrClosed ? 'Reopen Chat' : 'Resolve Chat'}
                  </button>
                </div>
              </header>

              <details className="cc-case" key={detail.thread.id}>
                <summary>Priority, linked records & private notes</summary>
                <Journal type="support" canInspectTournament={canInspectTournament} onSave={()=>void loadThreads({ silent:true })} id={detail.thread.id} go={navigate} canEdit={canManage} />
                {canManage && <details><summary>Saved replies</summary>
                  <Journal type="reply" id="platform" onChoose={text=>setReplyBody(text)}/>
                </details>}
              </details>
              <div className="admin-support-messages">
                {detail.messages.map((msg, idx) => {
                  const isStaff = msg.senderRole === 'STAFF'
                  const prev = idx > 0 ? detail.messages[idx - 1] : null
                  const next = idx < detail.messages.length - 1 ? detail.messages[idx + 1] : null

                  const curDay = getDayKey(msg.createdAt)
                  const prevDay = prev ? getDayKey(prev.createdAt) : null
                  const showDayDivider = curDay !== prevDay

                  const curTs = new Date(msg.createdAt).getTime()
                  const prevTs = prev ? new Date(prev.createdAt).getTime() : 0
                  const nextTs = next ? new Date(next.createdAt).getTime() : 0

                  const groupedWithPrev = Boolean(
                    prev &&
                      !showDayDivider &&
                      prev.senderRole === msg.senderRole &&
                      prev.senderUserId === msg.senderUserId &&
                      Math.abs(curTs - prevTs) <= GROUP_WINDOW_MS,
                  )
                  const groupedWithNext = Boolean(
                    next &&
                      getDayKey(next.createdAt) === curDay &&
                      next.senderRole === msg.senderRole &&
                      next.senderUserId === msg.senderUserId &&
                      Math.abs(nextTs - curTs) <= GROUP_WINDOW_MS,
                  )

                  const isLastStaff = msg.id === lastStaffMsgId

                  return (
                    <div key={msg.id} className="admin-support-msg-block">
                      {showDayDivider && (
                        <div className="admin-support-date-divider">
                          <span>{formatDayLabel(msg.createdAt)}</span>
                        </div>
                      )}

                      <div
                        className={`admin-support-msg-row ${isStaff ? 'admin-support-msg-row--staff' : 'admin-support-msg-row--player'}${groupedWithPrev ? ' is-grouped-prev' : ''}`}
                      >
                        {!isStaff && (
                          <div className={`admin-support-msg-avatar${groupedWithNext ? ' is-hidden' : ''}`}>
                            <Avatar username={detail.player.username} size={26} />
                          </div>
                        )}

                        <div
                          className={`admin-support-msg ${isStaff ? 'admin-support-msg--staff' : 'admin-support-msg--player'}`}
                        >
                          {!groupedWithPrev && (
                            <div className="admin-support-msg__sender">
                              {isStaff ? (msg.senderUsername ?? 'Staff') : detail.player.username}
                            </div>
                          )}
                          <div
                            className={`admin-support-msg__bubble${groupedWithPrev ? ' is-grouped-prev' : ''}${groupedWithNext ? ' is-grouped-next' : ''}`}
                          >
                            {msg.body}
                          </div>
                          {(!groupedWithNext || (isLastStaff && playerSeenLastStaffMsg)) && (
                            <div className="admin-support-msg__foot">
                              <span className="admin-support-mono">{formatShortTime(msg.createdAt)}</span>
                              {isLastStaff && playerSeenLastStaffMsg && (
                                <span className="admin-support-seen">Seen by player</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}

                {detail.thread.status === 'RESOLVED' && (
                  <div className="admin-support-system-divider" role="status">
                    <span>Chat marked resolved · Replying will reopen it</span>
                  </div>
                )}

                {openPlayerTyping && (
                  <div className="admin-support-msg-row admin-support-msg-row--player" role="status" aria-live="polite">
                    <div className="admin-support-msg-avatar">
                      <Avatar username={detail.player.username} size={26} />
                    </div>
                    <div className="admin-support-msg admin-support-msg--player">
                      <div className="admin-support-msg__bubble admin-support-typing-bubble">
                        <span className="admin-support-typing-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        <span className="admin-support-typing-text">
                          {detail.player.username} is typing...
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              <div className="admin-support-composer">
                {detail.thread.status === 'CLOSED' ? (
                  <div className="admin-support-closed-bar">
                    <span>This conversation is closed. Reopen it to send a message.</span>
                    {canManage && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleToggleResolve()}
                      >
                        Reopen Chat
                      </button>
                    )}
                  </div>
                ) : (
                  <form
                    className="admin-support-composer__form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void handleSendStaffReply()
                    }}
                  >
                    <div className="admin-support-composer__row">
                      <textarea
                        ref={composerRef}
                        value={replyBody}
                        onChange={(e) => {
                          setReplyBody(e.target.value)
                          resizeComposer(e.target)
                          if (e.target.value.trim().length > 0) {
                            notifyStaffTyping(detail.thread.id)
                          } else {
                            stopStaffTyping()
                          }
                        }}
                        onKeyDown={handleComposerKeyDown}
                        onBlur={stopStaffTyping}
                        maxLength={SUPPORT_BODY_MAX_LENGTH}
                        rows={1}
                        placeholder={
                          canManage
                            ? `Reply to ${detail.player.username}... (Enter to send)`
                            : 'Read-only access (SUPPORT_MANAGE required to reply).'
                        }
                        disabled={!canManage || busyAction}
                        aria-label="Staff chat message"
                      />
                      <button
                        type="submit"
                        className="admin-support-send-btn"
                        disabled={!canManage || busyAction || replyBody.trim().length === 0}
                        aria-label="Send reply"
                        title="Send reply (Enter)"
                      >
                        <SendIcon size={16} />
                      </button>
                    </div>
                    <div className="admin-support-composer__footer">
                      <span className="admin-support-mono">
                        Enter to send · Shift+Enter for new line · Audited
                      </span>
                      {replyBody.length > 1600 && (
                        <span className="admin-support-mono">
                          {replyBody.length}/{SUPPORT_BODY_MAX_LENGTH}
                        </span>
                      )}
                    </div>
                  </form>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SUPPORT_BODY_MAX_LENGTH,
  SUPPORT_CATEGORIES,
  SUPPORT_MAX_ACTIVE_THREADS,
  SUPPORT_SUBJECT_MAX_LENGTH,
  validateSupportBody,
  validateSupportSubject,
  type SupportCategory,
  type SupportThreadDetail,
  type SupportThreadSummary,
} from '@fugluck/shared'
import { useAuth } from '../auth/AuthContext'
import { SupportIcon } from '../components/icons'
import { apiFetch, ApiError } from '../lib/api'
import { useSupport } from './SupportContext'
import { subscribeSupportSocketUpdate } from './supportEvents'
import './supportChat.css'

type DrawerView = 'list' | 'new' | 'thread'

type SupportChatDrawerProps = {
  hidden?: boolean
}

function formatSupportTimestamp(iso: string): string {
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

export default function SupportChatDrawer({ hidden = false }: SupportChatDrawerProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const {
    isOpen,
    unreadCount,
    activeThreadsCount,
    requestedThreadId,
    openDrawer,
    closeDrawer,
    refreshUnread,
    clearRequestedThread,
  } = useSupport()

  const [drawerView, setDrawerView] = useState<DrawerView>('list')
  const [threads, setThreads] = useState<SupportThreadSummary[]>([])
  const [maxActiveThreads, setMaxActiveThreads] = useState(SUPPORT_MAX_ACTIVE_THREADS)
  const [loadingList, setLoadingList] = useState(false)
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  const [threadDetail, setThreadDetail] = useState<SupportThreadDetail | null>(null)
  const [loadingThread, setLoadingThread] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // New-thread form state
  const [category, setCategory] = useState<SupportCategory>('ACCOUNT')
  const [subject, setSubject] = useState('')
  const [openingMessage, setOpeningMessage] = useState('')
  const [submittingNew, setSubmittingNew] = useState(false)

  // Reply composer state
  const [replyBody, setReplyBody] = useState('')
  const [sendingReply, setSendingReply] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const selectedThreadIdRef = useRef<string | null>(null)
  selectedThreadIdRef.current = selectedThreadId

  // Auto-close drawer immediately when hidden (e.g., entering live match or fullscreen tournament)
  useEffect(() => {
    if (hidden && isOpen) {
      closeDrawer()
    }
  }, [hidden, isOpen, closeDrawer])

  // Escape key closes drawer
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, closeDrawer])

  const loadThreads = useCallback(async (quiet = false) => {
    if (!user) return
    if (!quiet) setLoadingList(true)
    try {
      const res = await apiFetch<{
        threads: SupportThreadSummary[]
        maxActiveThreads?: number
      }>('/api/support/threads')
      setThreads(res.threads ?? [])
      if (typeof res.maxActiveThreads === 'number') {
        setMaxActiveThreads(res.maxActiveThreads)
      }
      setError(null)
    } catch (err) {
      if (!quiet) {
        setError(err instanceof ApiError ? err.message : t('support.errors.loadThreads'))
      }
    } finally {
      if (!quiet) setLoadingList(false)
    }
  }, [user, t])

  const loadThreadDetail = useCallback(async (threadId: string, quiet = false) => {
    if (!user) return
    if (!quiet) setLoadingThread(true)
    try {
      const res = await apiFetch<SupportThreadDetail>(`/api/support/threads/${encodeURIComponent(threadId)}`)
      setThreadDetail(res)
      setError(null)
      if (res.thread.unreadCount > 0) {
        await apiFetch(`/api/support/threads/${encodeURIComponent(threadId)}/read`, {
          method: 'POST',
          body: JSON.stringify({}),
        })
        setThreadDetail((prev) =>
          prev && prev.thread.id === threadId
            ? { ...prev, thread: { ...prev.thread, unreadCount: 0 } }
            : prev,
        )
        setThreads((prev) =>
          prev.map((item) => (item.id === threadId ? { ...item, unreadCount: 0 } : item)),
        )
        void refreshUnread()
      }
    } catch (err) {
      if (!quiet) {
        setError(err instanceof ApiError ? err.message : t('support.errors.loadThread'))
      }
    } finally {
      if (!quiet) setLoadingThread(false)
    }
  }, [user, refreshUnread, t])

  // Load thread list whenever drawer opens
  useEffect(() => {
    if (!isOpen || !user) return
    void loadThreads(false)
    if (requestedThreadId) {
      setSelectedThreadId(requestedThreadId)
      setDrawerView('thread')
      void loadThreadDetail(requestedThreadId, false)
      clearRequestedThread()
    }
  }, [isOpen, user, requestedThreadId, loadThreads, loadThreadDetail, clearRequestedThread])

  // Real-time refresh while drawer is open
  useEffect(() => {
    if (!isOpen || !user) return
    return subscribeSupportSocketUpdate((payload) => {
      void loadThreads(true)
      if (selectedThreadIdRef.current && payload.threadId === selectedThreadIdRef.current) {
        void loadThreadDetail(selectedThreadIdRef.current, true)
      }
    })
  }, [isOpen, user, loadThreads, loadThreadDetail])

  // Gentle fallback polling while drawer is open
  useEffect(() => {
    if (!isOpen || !user) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void loadThreads(true)
      if (selectedThreadIdRef.current) {
        void loadThreadDetail(selectedThreadIdRef.current, true)
      }
    }, 8_000)
    return () => window.clearInterval(timer)
  }, [isOpen, user, loadThreads, loadThreadDetail])

  useEffect(() => {
    if (drawerView === 'thread' && threadDetail?.messages.length) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [drawerView, threadDetail?.messages.length])

  function openThread(threadId: string) {
    setError(null)
    setReplyBody('')
    setSelectedThreadId(threadId)
    setDrawerView('thread')
    void loadThreadDetail(threadId, false)
  }

  function startNewThread() {
    setError(null)
    setSelectedThreadId(null)
    setThreadDetail(null)
    setDrawerView('new')
  }

  function backToList() {
    setError(null)
    setSelectedThreadId(null)
    setThreadDetail(null)
    setDrawerView('list')
    void loadThreads(true)
  }

  async function handleCreateThread(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const subjectCheck = validateSupportSubject(subject)
    if (!subjectCheck.valid) {
      setError(subjectCheck.error)
      return
    }
    const bodyCheck = validateSupportBody(openingMessage)
    if (!bodyCheck.valid) {
      setError(bodyCheck.error)
      return
    }

    setSubmittingNew(true)
    try {
      const created = await apiFetch<SupportThreadDetail>('/api/support/threads', {
        method: 'POST',
        body: JSON.stringify({
          category,
          subject: subjectCheck.value,
          message: bodyCheck.value,
        }),
      })
      setSubject('')
      setOpeningMessage('')
      setThreadDetail(created)
      setSelectedThreadId(created.thread.id)
      setDrawerView('thread')
      void loadThreads(true)
      void refreshUnread()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('support.errors.createFailed'))
    } finally {
      setSubmittingNew(false)
    }
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault()
    if (!selectedThreadId) return
    setError(null)

    const bodyCheck = validateSupportBody(replyBody)
    if (!bodyCheck.valid) {
      setError(bodyCheck.error)
      return
    }

    setSendingReply(true)
    try {
      const res = await apiFetch<{
        thread: SupportThreadSummary
        message: SupportThreadDetail['messages'][number]
      }>(`/api/support/threads/${encodeURIComponent(selectedThreadId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ message: bodyCheck.value }),
      })
      setReplyBody('')
      setThreadDetail((prev) =>
        prev
          ? {
              thread: res.thread,
              messages: [...prev.messages, res.message],
            }
          : {
              thread: res.thread,
              messages: [res.message],
            },
      )
      void loadThreads(true)
      void refreshUnread()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('support.errors.replyFailed'))
    } finally {
      setSendingReply(false)
    }
  }

  if (hidden || !user) return null

  const atThreadCap = activeThreadsCount >= maxActiveThreads

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          className="ac-support-fab"
          onClick={() => openDrawer()}
          aria-label={t('support.openButtonAria')}
        >
          <span className="ac-support-fab__icon">
            <SupportIcon size={17} />
          </span>
          <span className="ac-support-fab__label">{t('support.fabLabel')}</span>
          {unreadCount > 0 && (
            <span className="ac-support-fab__badge" aria-label={t('support.unreadAria', { count: unreadCount })}>
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      )}

      {isOpen && (
        <div
          className="ac-support-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('support.drawerTitle')}
          onClick={closeDrawer}
        >
          <section className="ac-support-drawer" onClick={(e) => e.stopPropagation()}>
            <header className="ac-support-drawer__header">
              <div className="ac-support-drawer__header-left">
                {drawerView !== 'list' && (
                  <button
                    type="button"
                    className="ac-btn ac-btn--ghost"
                    style={{ padding: '4px 10px', fontSize: 'var(--font-size-xs)' }}
                    onClick={backToList}
                  >
                    ← {t('support.back')}
                  </button>
                )}
                <div style={{ minWidth: 0 }}>
                  <h2 className="ac-support-drawer__title">
                    {drawerView === 'new'
                      ? t('support.newRequestTitle')
                      : drawerView === 'thread' && threadDetail
                        ? threadDetail.thread.subject
                        : t('support.drawerTitle')}
                  </h2>
                  <p className="ac-support-drawer__subtitle">
                    {drawerView === 'thread' && threadDetail
                      ? `${t(`support.categories.${threadDetail.thread.category}`)} · #${threadDetail.thread.id.slice(0, 12)}`
                      : t('support.drawerSubtitle')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ac-btn ac-btn--ghost"
                style={{ padding: '4px 10px', fontSize: 'var(--font-size-sm)' }}
                onClick={closeDrawer}
                aria-label={t('support.close')}
              >
                ✕
              </button>
            </header>

            <div className="ac-support-drawer__body">
              {error && (
                <div role="alert" className="ac-support-alert ac-support-alert--error">
                  {error}
                </div>
              )}

              {drawerView === 'list' && (
                <>
                  <div className="ac-support-drawer__toolbar">
                    <span className="ac-support-quota">
                      {t('support.activeQuota', { count: activeThreadsCount, max: maxActiveThreads })}
                    </span>
                    <button
                      type="button"
                      className="ac-btn ac-btn--primary"
                      style={{ padding: '6px 12px', fontSize: 'var(--font-size-xs)' }}
                      onClick={startNewThread}
                      disabled={atThreadCap}
                      title={atThreadCap ? t('support.capReachedHint', { max: maxActiveThreads }) : undefined}
                    >
                      + {t('support.newRequestBtn')}
                    </button>
                  </div>

                  {atThreadCap && (
                    <div className="ac-support-alert ac-support-alert--info">
                      {t('support.capReachedHint', { max: maxActiveThreads })}
                    </div>
                  )}

                  {loadingList ? (
                    <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                      {t('support.loading')}
                    </p>
                  ) : threads.length === 0 ? (
                    <div className="ac-support-empty">
                      <SupportIcon size={28} />
                      <div style={{ color: 'var(--color-text)', fontWeight: 600 }}>
                        {t('support.emptyTitle')}
                      </div>
                      <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', maxWidth: 280 }}>
                        {t('support.emptyBody')}
                      </p>
                      <button type="button" className="ac-btn ac-btn--primary" onClick={startNewThread}>
                        {t('support.newRequestBtn')}
                      </button>
                    </div>
                  ) : (
                    <div className="ac-support-thread-list">
                      {threads.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`ac-support-thread-item${item.unreadCount > 0 ? ' ac-support-thread-item--unread' : ''}`}
                          onClick={() => openThread(item.id)}
                        >
                          <div className="ac-support-thread-item__top">
                            <span className="ac-support-thread-item__subject">{item.subject}</span>
                            <span className={`ac-support-status ac-support-status--${item.status}`}>
                              {t(`support.statuses.${item.status}`)}
                            </span>
                          </div>
                          {item.lastMessagePreview && (
                            <p className="ac-support-thread-item__preview">{item.lastMessagePreview}</p>
                          )}
                          <div className="ac-support-thread-item__meta">
                            <span>{t(`support.categories.${item.category}`)}</span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                              {item.unreadCount > 0 && (
                                <span className="ac-support-unread-pill">{item.unreadCount}</span>
                              )}
                              <span className="ac-support-mono">{formatSupportTimestamp(item.lastMessageAt)}</span>
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drawerView === 'new' && (
                <form className="ac-support-form" onSubmit={handleCreateThread}>
                  <div className="ac-support-field">
                    <label htmlFor="support-category" className="ac-support-field__label">
                      {t('support.categoryLabel')}
                    </label>
                    <select
                      id="support-category"
                      className="ac-support-select"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as SupportCategory)}
                      disabled={submittingNew}
                    >
                      {SUPPORT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {t(`support.categories.${cat}`)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ac-support-field">
                    <div className="ac-support-field__label-row">
                      <label htmlFor="support-subject" className="ac-support-field__label">
                        {t('support.subjectLabel')}
                      </label>
                      <span className="ac-support-field__counter">
                        {subject.length}/{SUPPORT_SUBJECT_MAX_LENGTH}
                      </span>
                    </div>
                    <input
                      id="support-subject"
                      type="text"
                      className="ac-support-input"
                      maxLength={SUPPORT_SUBJECT_MAX_LENGTH}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder={t('support.subjectPlaceholder')}
                      disabled={submittingNew}
                      required
                    />
                  </div>

                  <div className="ac-support-field">
                    <div className="ac-support-field__label-row">
                      <label htmlFor="support-opening-message" className="ac-support-field__label">
                        {t('support.messageLabel')}
                      </label>
                      <span className="ac-support-field__counter">
                        {openingMessage.length}/{SUPPORT_BODY_MAX_LENGTH}
                      </span>
                    </div>
                    <textarea
                      id="support-opening-message"
                      className="ac-support-textarea"
                      maxLength={SUPPORT_BODY_MAX_LENGTH}
                      rows={5}
                      value={openingMessage}
                      onChange={(e) => setOpeningMessage(e.target.value)}
                      placeholder={t('support.messagePlaceholder')}
                      disabled={submittingNew}
                      required
                    />
                  </div>

                  <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="ac-btn ac-btn--ghost"
                      onClick={backToList}
                      disabled={submittingNew}
                    >
                      {t('support.cancel')}
                    </button>
                    <button type="submit" className="ac-btn ac-btn--primary" disabled={submittingNew}>
                      {submittingNew ? t('support.sending') : t('support.submitRequest')}
                    </button>
                  </div>
                </form>
              )}

              {drawerView === 'thread' && (
                <>
                  {loadingThread && !threadDetail ? (
                    <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                      {t('support.loading')}
                    </p>
                  ) : threadDetail ? (
                    <>
                      <div className="ac-support-thread-meta-bar">
                        <span className={`ac-support-status ac-support-status--${threadDetail.thread.status}`}>
                          {t(`support.statuses.${threadDetail.thread.status}`)}
                        </span>
                        <span className="ac-support-mono" style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
                          {t('support.openedAt', { time: formatSupportTimestamp(threadDetail.thread.createdAt) })}
                        </span>
                      </div>

                      {threadDetail.thread.status === 'RESOLVED' && (
                        <div className="ac-support-alert ac-support-alert--info">
                          {t('support.resolvedReopenNotice')}
                        </div>
                      )}

                      <div className="ac-support-messages">
                        {threadDetail.messages.map((msg) => {
                          const isStaff = msg.senderRole === 'STAFF'
                          return (
                            <div
                              key={msg.id}
                              className={`ac-support-msg ${isStaff ? 'ac-support-msg--staff' : 'ac-support-msg--player'}`}
                            >
                              <div className="ac-support-msg__meta">
                                <span>{isStaff ? t('support.staffLabel') : t('support.youLabel')}</span>
                                <span className="ac-support-mono">{formatSupportTimestamp(msg.createdAt)}</span>
                              </div>
                              <div className="ac-support-msg__bubble">{msg.body}</div>
                            </div>
                          )
                        })}
                        <div ref={messagesEndRef} />
                      </div>
                    </>
                  ) : null}
                </>
              )}
            </div>

            {drawerView === 'thread' && threadDetail && (
              <div className="ac-support-composer">
                {threadDetail.thread.status === 'CLOSED' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    <div className="ac-support-alert" style={{ margin: 0 }}>
                      {t('support.closedNotice')}
                    </div>
                    {!atThreadCap && (
                      <button type="button" className="ac-btn ac-btn--primary" onClick={startNewThread}>
                        {t('support.startNewAfterClose')}
                      </button>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleSendReply} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    <textarea
                      className="ac-support-textarea"
                      style={{ minHeight: '72px' }}
                      maxLength={SUPPORT_BODY_MAX_LENGTH}
                      rows={3}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder={t('support.replyPlaceholder')}
                      disabled={sendingReply}
                      aria-label={t('support.replyPlaceholder')}
                    />
                    <div className="ac-support-composer__actions">
                      <span className="ac-support-field__counter">
                        {replyBody.length}/{SUPPORT_BODY_MAX_LENGTH}
                      </span>
                      <button
                        type="submit"
                        className="ac-btn ac-btn--primary"
                        style={{ padding: '6px 14px', fontSize: 'var(--font-size-xs)' }}
                        disabled={sendingReply || replyBody.trim().length === 0}
                      >
                        {sendingReply ? t('support.sending') : t('support.sendReply')}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  )
}

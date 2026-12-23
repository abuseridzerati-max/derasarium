import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  SUPPORT_BODY_MAX_LENGTH,
  validateSupportBody,
  type SupportCategory,
  type SupportChatConversation,
  type SupportChatDetail,
  type SupportChatMessageResponse,
  type SupportMessageItem,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { CloseIcon, SendIcon, SupportIcon } from '../components/icons'
import { apiFetch, ApiError } from '../lib/api'
import { useSupport } from './SupportContext'
import {
  emitPlayerSupportTyping,
  subscribeSupportSocketUpdate,
  subscribeSupportTyping,
} from './supportEvents'
import './supportChat.css'

type SupportChatDrawerProps = {
  hidden?: boolean
}

const QUICK_TOPICS: readonly SupportCategory[] = [
  'ACCOUNT',
  'MATCH_ISSUE',
  'TOURNAMENT',
  'COINS_WALLET',
  'BUG_REPORT',
] as const

const GROUP_WINDOW_MS = 5 * 60 * 1000

function getDayKey(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function formatDayLabel(iso: string, todayLabel: string, yesterdayLabel: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  if (key === todayKey) return todayLabel
  if (key === yesterdayKey) return yesterdayLabel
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

function appendMessageDeduped(list: SupportMessageItem[], incoming: SupportMessageItem): SupportMessageItem[] {
  if (list.some((m) => m.id === incoming.id)) return list
  return [...list, incoming]
}

export default function SupportChatDrawer({ hidden = false }: SupportChatDrawerProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { isOpen, unreadCount, openDrawer, closeDrawer, refreshUnread } = useSupport()

  const [conversation, setConversation] = useState<SupportChatConversation | null>(null)
  const [messages, setMessages] = useState<SupportMessageItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedCategory, setSelectedCategory] = useState<SupportCategory | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [staffTyping, setStaffTyping] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const conversationRef = useRef<SupportChatConversation | null>(null)
  conversationRef.current = conversation

  const staffTypingTimeoutRef = useRef<number | null>(null)
  const playerTypingStopTimeoutRef = useRef<number | null>(null)
  const lastTypingEmitRef = useRef<number>(0)
  const isPlayerTypingRef = useRef<boolean>(false)

  const stopPlayerTyping = useCallback(() => {
    if (playerTypingStopTimeoutRef.current !== null) {
      window.clearTimeout(playerTypingStopTimeoutRef.current)
      playerTypingStopTimeoutRef.current = null
    }
    if (isPlayerTypingRef.current) {
      isPlayerTypingRef.current = false
      emitPlayerSupportTyping({
        threadId: conversationRef.current?.id,
        isTyping: false,
      })
    }
  }, [])

  const notifyPlayerTyping = useCallback(() => {
    const now = Date.now()
    if (!isPlayerTypingRef.current || now - lastTypingEmitRef.current >= 2_000) {
      isPlayerTypingRef.current = true
      lastTypingEmitRef.current = now
      emitPlayerSupportTyping({
        threadId: conversationRef.current?.id,
        isTyping: true,
      })
    }
    if (playerTypingStopTimeoutRef.current !== null) {
      window.clearTimeout(playerTypingStopTimeoutRef.current)
    }
    playerTypingStopTimeoutRef.current = window.setTimeout(() => {
      stopPlayerTyping()
    }, 2_500)
  }, [stopPlayerTyping])

  const markRead = useCallback(async () => {
    if (!user) return
    try {
      await apiFetch('/api/support/chat/read', {
        method: 'POST',
        body: JSON.stringify({}),
      })
      setConversation((prev) => (prev ? { ...prev, unreadCount: 0 } : prev))
      void refreshUnread()
    } catch {
      // Non-fatal
    }
  }, [user, refreshUnread])

  const loadChat = useCallback(
    async (quiet = false) => {
      if (!user) return
      if (!quiet) setLoading(true)
      try {
        const res = await apiFetch<SupportChatDetail>('/api/support/chat')
        setConversation(res.conversation)
        setMessages(res.messages ?? [])
        setError(null)
        if (res.conversation && res.conversation.unreadCount > 0) {
          void markRead()
        }
      } catch (err) {
        if (!quiet) {
          setError(err instanceof ApiError ? err.message : t('support.errors.loadChat'))
        }
      } finally {
        if (!quiet) setLoading(false)
      }
    },
    [user, markRead, t],
  )

  // Auto-close widget when entering a live match, game view, admin, or fullscreen tournament
  useEffect(() => {
    if (hidden && isOpen) {
      stopPlayerTyping()
      closeDrawer()
    }
  }, [hidden, isOpen, closeDrawer, stopPlayerTyping])

  // Escape key closes chat widget
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopPlayerTyping()
        closeDrawer()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, closeDrawer, stopPlayerTyping])

  // Load conversation directly whenever chat opens; clean up typing on close
  useEffect(() => {
    if (!isOpen || !user) {
      stopPlayerTyping()
      setStaffTyping(false)
      return
    }
    void loadChat(false)
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 60)
    return () => window.clearTimeout(focusTimer)
  }, [isOpen, user, loadChat, stopPlayerTyping])

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      stopPlayerTyping()
      if (staffTypingTimeoutRef.current !== null) {
        window.clearTimeout(staffTypingTimeoutRef.current)
      }
    }
  }, [stopPlayerTyping])

  // Real-time Socket.IO message, status, and read-receipt updates
  useEffect(() => {
    if (!isOpen || !user) return
    return subscribeSupportSocketUpdate((payload) => {
      if (payload.message) {
        const incomingMsg = payload.message
        setMessages((prev) => appendMessageDeduped(prev, incomingMsg))
        setConversation((prev) =>
          prev
            ? {
                ...prev,
                id: payload.threadId,
                status: payload.status,
                lastMessageAt: incomingMsg.createdAt,
                lastMessageBy: incomingMsg.senderRole,
                updatedAt: payload.updatedAt,
                staffLastReadAt:
                  payload.staffLastReadAt !== undefined ? payload.staffLastReadAt : prev.staffLastReadAt,
                playerLastReadAt: payload.playerLastReadAt ?? prev.playerLastReadAt,
              }
            : prev,
        )
        if (incomingMsg.senderRole === 'STAFF') {
          setStaffTyping(false)
          void markRead()
        }
        return
      }

      if (payload.event === 'read') {
        setConversation((prev) =>
          prev
            ? {
                ...prev,
                staffLastReadAt:
                  payload.staffLastReadAt !== undefined ? payload.staffLastReadAt : prev.staffLastReadAt,
                playerLastReadAt: payload.playerLastReadAt ?? prev.playerLastReadAt,
              }
            : prev,
        )
        return
      }

      if (payload.event === 'status') {
        setConversation((prev) =>
          prev
            ? {
                ...prev,
                status: payload.status,
                updatedAt: payload.updatedAt,
              }
            : prev,
        )
        return
      }

      void loadChat(true)
    })
  }, [isOpen, user, loadChat, markRead])

  // Real-time staff typing indicator
  useEffect(() => {
    if (!isOpen || !user) return
    return subscribeSupportTyping((payload) => {
      if (payload.senderRole !== 'STAFF') return
      if (staffTypingTimeoutRef.current !== null) {
        window.clearTimeout(staffTypingTimeoutRef.current)
        staffTypingTimeoutRef.current = null
      }
      setStaffTyping(Boolean(payload.isTyping))
      if (payload.isTyping) {
        staffTypingTimeoutRef.current = window.setTimeout(() => {
          setStaffTyping(false)
        }, 6_000)
      }
    })
  }, [isOpen, user])

  // Gentle 20s visibility-aware fallback poll while open
  useEffect(() => {
    if (!isOpen || !user) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void loadChat(true)
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [isOpen, user, loadChat])

  // Auto-scroll to latest message or typing bubble
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [isOpen, messages.length, staffTyping])

  // Auto-grow composer height smoothly up to 112px
  const resizeComposer = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(112, Math.max(40, el.scrollHeight))}px`
  }, [])

  const submitMessage = useCallback(async () => {
    if (sending) return
    setError(null)

    const bodyCheck = validateSupportBody(draft)
    if (!bodyCheck.valid) {
      setError(bodyCheck.error)
      return
    }

    stopPlayerTyping()
    setSending(true)
    try {
      const res = await apiFetch<SupportChatMessageResponse>('/api/support/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          message: bodyCheck.value,
          ...(selectedCategory ? { category: selectedCategory } : {}),
        }),
      })
      setDraft('')
      if (inputRef.current) {
        inputRef.current.style.height = '40px'
      }
      setSelectedCategory(null)
      setConversation(res.conversation)
      setMessages((prev) => appendMessageDeduped(prev, res.message))
      void refreshUnread()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('support.errors.sendFailed'))
    } finally {
      setSending(false)
    }
  }, [draft, selectedCategory, sending, stopPlayerTyping, refreshUnread, t])

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    void submitMessage()
  }

  function handleComposerKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (draft.trim().length > 0 && !sending) {
        void submitMessage()
      }
    }
  }

  function handleQuickTopicSelect(topic: SupportCategory) {
    setSelectedCategory((prev) => (prev === topic ? null : topic))
    inputRef.current?.focus()
  }

  if (hidden || !user) return null

  const lastPlayerMsgId = [...messages].reverse().find((m) => m.senderRole === 'PLAYER')?.id ?? null
  const lastPlayerMsg = lastPlayerMsgId ? messages.find((m) => m.id === lastPlayerMsgId) ?? null : null
  const staffSeenLastPlayerMsg = Boolean(
    lastPlayerMsg &&
      conversation?.staffLastReadAt &&
      new Date(conversation.staffLastReadAt).getTime() >= new Date(lastPlayerMsg.createdAt).getTime(),
  )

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
        <section
          className="ac-support-chat"
          role="dialog"
          aria-label={t('support.chatTitle')}
        >
          <header className="ac-support-chat__header">
            <div className="ac-support-chat__brand">
              <div className="ac-support-chat__avatar">
                <SupportIcon size={16} />
              </div>
              <div className="ac-support-chat__heading">
                <h2 className="ac-support-chat__title">{t('support.chatTitle')}</h2>
                <p className="ac-support-chat__subtitle">
                  <span className="ac-support-chat__online-dot" aria-hidden="true" />
                  <span>{t('support.chatSubtitle')}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              className="ac-support-chat__close"
              onClick={() => {
                stopPlayerTyping()
                closeDrawer()
              }}
              aria-label={t('support.close')}
            >
              <CloseIcon size={17} />
            </button>
          </header>

          <div className="ac-support-chat__stream">
            {error && (
              <div role="alert" className="ac-support-alert ac-support-alert--error">
                {error}
              </div>
            )}

            {loading && messages.length === 0 ? (
              <p className="ac-support-chat__loading" role="status">{t('support.loading')}</p>
            ) : (
              <>
                {messages.length === 0 && (
                  <div className="ac-support-welcome">
                    <div className="ac-support-msg-row ac-support-msg-row--staff">
                      <div className="ac-support-msg-avatar" aria-hidden="true">
                        <SupportIcon size={13} />
                      </div>
                      <div className="ac-support-msg-stack ac-support-msg-stack--staff">
                        <span className="ac-support-msg-sender">{t('support.staffLabel')}</span>
                        <div className="ac-support-bubble ac-support-bubble--staff">
                          {t('support.welcomeMessage')}
                        </div>
                      </div>
                    </div>

                    <div className="ac-support-quick-topics" role="group" aria-label={t('support.quickTopicsLabel')}>
                      {QUICK_TOPICS.map((topic) => (
                        <button
                          key={topic}
                          type="button"
                          className={`ac-support-topic-chip${selectedCategory === topic ? ' is-selected' : ''}`}
                          onClick={() => handleQuickTopicSelect(topic)}
                          aria-pressed={selectedCategory === topic}
                        >
                          {t(`support.categories.${topic}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((msg, idx) => {
                  const isStaff = msg.senderRole === 'STAFF'
                  const prev = idx > 0 ? messages[idx - 1] : null
                  const next = idx < messages.length - 1 ? messages[idx + 1] : null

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
                      Math.abs(curTs - prevTs) <= GROUP_WINDOW_MS,
                  )
                  const groupedWithNext = Boolean(
                    next &&
                      getDayKey(next.createdAt) === curDay &&
                      next.senderRole === msg.senderRole &&
                      Math.abs(nextTs - curTs) <= GROUP_WINDOW_MS,
                  )

                  const isLastPlayer = msg.id === lastPlayerMsgId

                  return (
                    <div key={msg.id} className="ac-support-msg-block">
                      {showDayDivider && (
                        <div className="ac-support-date-divider">
                          <span>{formatDayLabel(msg.createdAt, t('support.today'), t('support.yesterday'))}</span>
                        </div>
                      )}

                      <div
                        className={`ac-support-msg-row ${isStaff ? 'ac-support-msg-row--staff' : 'ac-support-msg-row--player'}${groupedWithPrev ? ' is-grouped-prev' : ''}`}
                      >
                        {isStaff && (
                          <div
                            className={`ac-support-msg-avatar${groupedWithNext ? ' is-hidden' : ''}`}
                            aria-hidden="true"
                          >
                            <SupportIcon size={13} />
                          </div>
                        )}

                        <div
                          className={`ac-support-msg-stack ${isStaff ? 'ac-support-msg-stack--staff' : 'ac-support-msg-stack--player'}`}
                        >
                          {isStaff && !groupedWithPrev && (
                            <span className="ac-support-msg-sender">{t('support.staffLabel')}</span>
                          )}
                          <div
                            className={`ac-support-bubble ${isStaff ? 'ac-support-bubble--staff' : 'ac-support-bubble--player'}${groupedWithPrev ? ' is-grouped-prev' : ''}${groupedWithNext ? ' is-grouped-next' : ''}`}
                          >
                            {msg.body}
                          </div>
                          {(!groupedWithNext || (isLastPlayer && staffSeenLastPlayerMsg)) && (
                            <div className="ac-support-msg-foot">
                              <span className="ac-support-mono">{formatShortTime(msg.createdAt)}</span>
                              {isLastPlayer && staffSeenLastPlayerMsg && (
                                <span className="ac-support-seen">{t('support.seenReceipt')}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}

                {conversation?.status === 'RESOLVED' && (
                  <div className="ac-support-system-divider" role="status">
                    <span>{t('support.resolvedDivider')}</span>
                  </div>
                )}

                {staffTyping && (
                  <div className="ac-support-msg-row ac-support-msg-row--staff" role="status" aria-live="polite">
                    <div className="ac-support-msg-avatar" aria-hidden="true">
                      <SupportIcon size={13} />
                    </div>
                    <div className="ac-support-msg-stack ac-support-msg-stack--staff">
                      <div className="ac-support-bubble ac-support-bubble--staff ac-support-typing-bubble">
                        <span className="ac-support-typing-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        <span className="ac-support-typing-text">{t('support.typingIndicator')}</span>
                      </div>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          <form className="ac-support-composer" onSubmit={handleFormSubmit}>
            {selectedCategory && (
              <div className="ac-support-selected-topic">
                <span>{t(`support.categories.${selectedCategory}`)}</span>
                <button
                  type="button"
                  onClick={() => setSelectedCategory(null)}
                  aria-label="Clear topic"
                >
                  <CloseIcon size={13} />
                </button>
              </div>
            )}

            <div className="ac-support-composer__row">
              <textarea
                ref={inputRef}
                className="ac-support-composer__input"
                rows={1}
                maxLength={SUPPORT_BODY_MAX_LENGTH}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  resizeComposer(e.target)
                  if (e.target.value.trim().length > 0) {
                    notifyPlayerTyping()
                  } else {
                    stopPlayerTyping()
                  }
                }}
                onKeyDown={handleComposerKeyDown}
                onBlur={stopPlayerTyping}
                placeholder={t('support.messagePlaceholder')}
                aria-label={t('support.messagePlaceholder')}
                disabled={sending}
              />
              <button
                type="submit"
                className="ac-support-composer__send"
                disabled={sending || draft.trim().length === 0}
                aria-label={t('support.sendAria')}
                title={t('support.sendAria')}
              >
                <SendIcon size={16} />
              </button>
            </div>

            <div className="ac-support-composer__meta">
              <span>{t('support.composerHint')}</span>
              {draft.length > 1600 && (
                <span className="ac-support-mono">
                  {draft.length}/{SUPPORT_BODY_MAX_LENGTH}
                </span>
              )}
            </div>
          </form>
        </section>
      )}
    </>
  )
}

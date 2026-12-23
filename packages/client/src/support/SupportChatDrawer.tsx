import {
  useCallback,
  useEffect,
  useLayoutEffect,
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

export default function SupportChatDrawer({ hidden }: SupportChatDrawerProps) {
  const { user } = useAuth()
  return user ? <PlayerSupportChat key={user.id} hidden={hidden} /> : null
}

function PlayerSupportChat({ hidden = false }: SupportChatDrawerProps) {
  const { t } = useTranslation()
  const { isOpen, unreadCount, openDrawer, closeDrawer, refreshUnread } = useSupport()

  const [conversation, setConversation] = useState<SupportChatConversation | null>(null)
  const [messages, setMessages] = useState<SupportMessageItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [selectedCategory, setSelectedCategory] = useState<SupportCategory | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [staffTyping, setStaffTyping] = useState(false)

  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const launcherRef = useRef<HTMLButtonElement | null>(null)
  const streamRef = useRef<HTMLDivElement | null>(null)
  const followMessagesRef = useRef(true)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const requestSignalRef = useRef<AbortSignal | null>(null)
  const sendSignalRef = useRef<AbortSignal | null>(null)
  const sendPendingRef = useRef(false)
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

  const markRead = useCallback(async (signal: AbortSignal) => {
    if (signal.aborted) return
    try {
      await apiFetch('/api/support/chat/read', {
        method: 'POST',
        body: JSON.stringify({}),
        signal,
      })
      if (signal.aborted) return
      setConversation((prev) => (prev ? { ...prev, unreadCount: 0 } : prev))
      void refreshUnread()
    } catch {
      // Non-fatal
    }
  }, [refreshUnread])

  const loadChat = useCallback(
    async (quiet = false) => {
      const signal = requestSignalRef.current
      if (!signal || signal.aborted) return
      if (!quiet) setLoading(true)
      try {
        const res = await apiFetch<SupportChatDetail>('/api/support/chat', { signal })
        if (signal.aborted) return
        setConversation(res.conversation)
        setMessages(res.messages ?? [])
        setLoadError(null)
        if (res.conversation && res.conversation.unreadCount > 0) {
          void markRead(signal)
        }
      } catch (err) {
        if (!quiet && !signal.aborted) {
          setLoadError(err instanceof ApiError ? err.message : t('support.errors.loadChat'))
        }
      } finally {
        if (!quiet && !signal.aborted) setLoading(false)
      }
    },
    [markRead, t],
  )

  // Auto-close widget when entering a live match, game view, admin, or fullscreen tournament
  useEffect(() => {
    if (hidden && isOpen) {
      stopPlayerTyping()
      closeDrawer()
    }
  }, [hidden, isOpen, closeDrawer, stopPlayerTyping])

  function dismissChat() {
    stopPlayerTyping()
    closeDrawer()
  }

  useLayoutEffect(() => {
    if (!isOpen || hidden) return
    const controller = new AbortController()
    requestSignalRef.current = controller.signal
    return () => controller.abort()
  }, [isOpen, hidden])

  // An accepted send can finish while the drawer is closed or hidden.
  useLayoutEffect(() => {
    const controller = new AbortController()
    sendSignalRef.current = controller.signal
    return () => controller.abort()
  }, [])

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = document.activeElement
    const launcher = launcherRef.current
    const mobile = window.matchMedia('(max-width: 600px)')
    const viewport = window.visualViewport

    function updateViewport() {
      if (!dialog || !viewport || viewport.scale !== 1) return
      dialog.style.setProperty('--support-viewport-top', `${viewport.offsetTop}px`)
      dialog.style.setProperty('--support-viewport-height', `${viewport.height}px`)
    }

    function setDialogMode() {
      if (!dialog) return
      dialog.close()
      if (mobile.matches) dialog.showModal()
      else dialog.show()
      updateViewport()
    }

    setDialogMode()
    mobile.addEventListener('change', setDialogMode)
    viewport?.addEventListener('resize', updateViewport)
    viewport?.addEventListener('scroll', updateViewport)
    return () => {
      mobile.removeEventListener('change', setDialogMode)
      viewport?.removeEventListener('resize', updateViewport)
      viewport?.removeEventListener('scroll', updateViewport)
      dialog.close()
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
        opener.focus({ preventScroll: true })
      } else if (launcher) {
        window.requestAnimationFrame(() => {
          if (document.activeElement === document.body && !launcher.hidden) {
            launcher.focus({ preventScroll: true })
          }
        })
      }
    }
  }, [isOpen, hidden])

  // Load conversation directly whenever chat opens; clean up typing on close
  useEffect(() => {
    if (!isOpen || hidden) {
      stopPlayerTyping()
      setStaffTyping(false)
      return
    }
    followMessagesRef.current = true
    void loadChat(false)
  }, [isOpen, hidden, loadChat, stopPlayerTyping])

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
    const signal = requestSignalRef.current
    if (!isOpen || hidden || !signal) return
    return subscribeSupportSocketUpdate((payload) => {
      if (signal.aborted) return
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
          void markRead(signal)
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
  }, [isOpen, hidden, loadChat, markRead])

  // Real-time staff typing indicator
  useEffect(() => {
    const signal = requestSignalRef.current
    if (!isOpen || hidden || !signal) return
    return subscribeSupportTyping((payload) => {
      if (signal.aborted || payload.senderRole !== 'STAFF') return
      if (staffTypingTimeoutRef.current !== null) {
        window.clearTimeout(staffTypingTimeoutRef.current)
        staffTypingTimeoutRef.current = null
      }
      setStaffTyping(Boolean(payload.isTyping))
      if (payload.isTyping) {
        staffTypingTimeoutRef.current = window.setTimeout(() => {
          if (!signal.aborted) setStaffTyping(false)
        }, 6_000)
      }
    })
  }, [isOpen, hidden])

  // Gentle 20s visibility-aware fallback poll while open
  useEffect(() => {
    const signal = requestSignalRef.current
    if (!isOpen || hidden || !signal) return
    const timer = window.setInterval(() => {
      if (signal.aborted || document.visibilityState === 'hidden') return
      void loadChat(true)
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [isOpen, hidden, loadChat])

  // Auto-scroll to latest message or typing bubble
  useEffect(() => {
    const stream = streamRef.current
    if (isOpen && stream && followMessagesRef.current) {
      stream.scrollTop = stream.scrollHeight
    }
  }, [isOpen, messages.length, staffTyping])

  // Auto-grow composer height smoothly up to 112px
  const resizeComposer = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  const submitMessage = useCallback(async () => {
    const drawerSignal = requestSignalRef.current
    const signal = sendSignalRef.current
    if (!drawerSignal || drawerSignal.aborted || !signal || signal.aborted || sendPendingRef.current) return
    setError(null)

    const bodyCheck = validateSupportBody(draft)
    if (!bodyCheck.valid) {
      setError(bodyCheck.error)
      return
    }

    sendPendingRef.current = true
    setSending(true)
    stopPlayerTyping()
    try {
      const res = await apiFetch<SupportChatMessageResponse>('/api/support/chat/messages', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          message: bodyCheck.value,
          ...(selectedCategory ? { category: selectedCategory } : {}),
        }),
      })
      if (signal.aborted) return
      setDraft('')
      if (inputRef.current) {
        inputRef.current.style.height = ''
      }
      setSelectedCategory(null)
      setConversation(res.conversation)
      followMessagesRef.current = true
      setMessages((prev) => appendMessageDeduped(prev, res.message))
      void refreshUnread()
    } catch (err) {
      if (!signal.aborted) {
        setError(err instanceof ApiError ? err.message : t('support.errors.sendFailed'))
      }
    } finally {
      if (!signal.aborted) {
        sendPendingRef.current = false
        setSending(false)
      }
    }
  }, [draft, selectedCategory, stopPlayerTyping, refreshUnread, t])

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    void submitMessage()
  }

  function handleComposerKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) {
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

  if (hidden) return null

  const lastPlayerMsgId = [...messages].reverse().find((m) => m.senderRole === 'PLAYER')?.id ?? null
  const lastPlayerMsg = lastPlayerMsgId ? messages.find((m) => m.id === lastPlayerMsgId) ?? null : null
  const staffSeenLastPlayerMsg = Boolean(
    lastPlayerMsg &&
      conversation?.staffLastReadAt &&
      new Date(conversation.staffLastReadAt).getTime() >= new Date(lastPlayerMsg.createdAt).getTime(),
  )

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        className="ac-support-fab"
        hidden={isOpen}
        onClick={openDrawer}
        aria-haspopup="dialog"
        aria-label={unreadCount > 0
          ? `${t('support.openButtonAria')}. ${t('support.unreadAria', { count: unreadCount })}`
          : t('support.openButtonAria')}
      >
        <span className="ac-support-fab__icon">
          <SupportIcon size={17} />
        </span>
        <span className="ac-support-fab__label">{t('support.fabLabel')}</span>
        {unreadCount > 0 && (
          <span className="ac-support-fab__badge" aria-hidden="true">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <dialog
          ref={dialogRef}
          className="ac-support-chat"
          aria-label={t('support.chatTitle')}
          onCancel={(event) => {
            event.preventDefault()
            dismissChat()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.preventDefault()
              dismissChat()
            }
          }}
        >
          <header className="ac-support-chat__header">
            <div className="ac-support-chat__brand">
              <div className="ac-support-chat__avatar">
                <SupportIcon size={16} />
              </div>
              <div className="ac-support-chat__heading">
                <h2 className="ac-support-chat__title">{t('support.chatTitle')}</h2>
              </div>
            </div>
            <button
              type="button"
              className="ac-support-chat__close"
              onClick={dismissChat}
              aria-label={t('support.close')}
            >
              <CloseIcon size={17} />
            </button>
          </header>

          <div
            ref={streamRef}
            className="ac-support-chat__stream"
            tabIndex={0}
            aria-label="Conversation history"
            role="region"
            onScroll={(event) => {
              const stream = event.currentTarget
              followMessagesRef.current = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 48
            }}
          >
            {loadError && (
              <div>
                <p role="alert" className="ac-support-alert ac-support-alert--error">{loadError}</p>
                <button type="button" className="ac-btn ac-btn--ghost" disabled={loading} onClick={() => void loadChat()}>
                  Retry loading messages
                </button>
              </div>
            )}

            {loading && messages.length === 0 ? (
              <p className="ac-support-chat__loading" role="status">{t('support.loading')}</p>
            ) : (
              <>
                {messages.length === 0 && !loadError && (
                  <div className="ac-support-welcome">
                    <p>Choose a topic or tell us what you need help with.</p>

                    <div className="ac-support-quick-topics" role="group" aria-label={t('support.quickTopicsLabel')}>
                      {QUICK_TOPICS.map((topic) => (
                        <button
                          key={topic}
                          type="button"
                          className={`ac-support-topic-chip${selectedCategory === topic ? ' is-selected' : ''}`}
                          onClick={() => handleQuickTopicSelect(topic)}
                          disabled={sending}
                          aria-pressed={selectedCategory === topic}
                        >
                          {t(`support.categories.${topic}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="ac-support-chat__messages" role="log" aria-label="Support messages">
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
                </div>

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

              </>
            )}
          </div>

          <form className="ac-support-composer" onSubmit={handleFormSubmit}>
            {error && <p role="alert" className="ac-support-alert ac-support-alert--error">{error}</p>}
            {selectedCategory && (
              <div className="ac-support-selected-topic">
                <span>{t(`support.categories.${selectedCategory}`)}</span>
                <button
                  type="button"
                  onClick={() => setSelectedCategory(null)}
                  disabled={sending}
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
                  if (sendPendingRef.current) return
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
                readOnly={sending}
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
              <span>Keep passwords and reset links private.</span>
              {draft.length > 1600 && (
                <span className="ac-support-mono">
                  {draft.length}/{SUPPORT_BODY_MAX_LENGTH}
                </span>
              )}
            </div>
          </form>
        </dialog>
      )}
    </>
  )
}

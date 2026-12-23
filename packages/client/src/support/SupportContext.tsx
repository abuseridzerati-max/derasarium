import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import type { SupportUnreadSummary } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from '../lib/api'
import { createUnreadRequests } from './unreadRequests'
import { subscribeSupportSocketUpdate } from './supportEvents'

type SupportContextValue = {
  isOpen: boolean
  unreadCount: number
  unreadThreadsCount: number
  activeThreadsCount: number
  openDrawer: () => void
  closeDrawer: () => void
  toggleDrawer: () => void
  refreshUnread: () => Promise<void>
}

const SupportContext = createContext<SupportContextValue | null>(null)

const POLL_CLOSED_MS = 30_000
const POLL_OPEN_MS = 20_000

export function SupportProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null

  const [session, setSession] = useState(() => ({ userId, requests: createUnreadRequests() }))
  const { requests } = session
  const [isOpen, setIsOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [unreadThreadsCount, setUnreadThreadsCount] = useState(0)
  const [activeThreadsCount, setActiveThreadsCount] = useState(0)

  // Reset before rendering children under a different identity. Keying the
  // entire provider would also remount the game and navigation tree.
  if (session.userId !== userId) {
    setSession({ userId, requests: createUnreadRequests() })
    setIsOpen(false)
    setUnreadCount(0)
    setUnreadThreadsCount(0)
    setActiveThreadsCount(0)
  }

  useLayoutEffect(() => requests.activate(), [requests])

  const refreshUnread = useCallback(async () => {
    if (!userId) return
    try {
      await requests.run(
        signal => apiFetch<SupportUnreadSummary>('/api/support/unread-count', { signal }),
        res => {
          setUnreadCount(res.unreadCount ?? 0)
          setUnreadThreadsCount(res.unreadThreadsCount ?? 0)
          setActiveThreadsCount(res.activeThreadsCount ?? 0)
        },
      )
    } catch {
      // Quietly ignore transient polling failures
    }
  }, [userId, requests])

  useEffect(() => {
    void refreshUnread()
  }, [refreshUnread])

  useLayoutEffect(() => {
    if (!userId) return
    const unsub = subscribeSupportSocketUpdate((payload) => {
      if (payload.event === 'read' && payload.senderRole === 'PLAYER') {
        requests.cancel()
        setUnreadCount(0)
        setUnreadThreadsCount(0)
        return
      }
      void refreshUnread()
    })
    return unsub
  }, [userId, refreshUnread, requests])

  useEffect(() => {
    if (!userId) return
    const intervalMs = isOpen ? POLL_OPEN_MS : POLL_CLOSED_MS
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void refreshUnread()
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [userId, isOpen, refreshUnread])

  const openDrawer = useCallback(() => {
    if (!userId) return
    setIsOpen(true)
  }, [userId])

  const closeDrawer = useCallback(() => {
    setIsOpen(false)
  }, [])

  const toggleDrawer = useCallback(() => {
    if (!userId) return
    setIsOpen((prev) => !prev)
  }, [userId])

  return (
    <SupportContext.Provider
      value={{
        isOpen,
        unreadCount,
        unreadThreadsCount,
        activeThreadsCount,
        openDrawer,
        closeDrawer,
        toggleDrawer,
        refreshUnread,
      }}
    >
      {children}
    </SupportContext.Provider>
  )
}

export function useSupport(): SupportContextValue {
  const ctx = useContext(SupportContext)
  if (!ctx) {
    throw new Error('useSupport must be used inside SupportProvider')
  }
  return ctx
}

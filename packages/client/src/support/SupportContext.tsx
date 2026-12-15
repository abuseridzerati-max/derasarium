import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { SupportUnreadSummary } from '@fugluck/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from '../lib/api'
import { subscribeSupportSocketUpdate } from './supportEvents'

type SupportContextValue = {
  isOpen: boolean
  unreadCount: number
  unreadThreadsCount: number
  activeThreadsCount: number
  requestedThreadId: string | null
  openDrawer: (threadId?: string) => void
  closeDrawer: () => void
  toggleDrawer: () => void
  refreshUnread: () => Promise<void>
  clearRequestedThread: () => void
}

const SupportContext = createContext<SupportContextValue | null>(null)

const POLL_CLOSED_MS = 30_000
const POLL_OPEN_MS = 8_000

export function SupportProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null

  const [isOpen, setIsOpen] = useState(false)
  const [requestedThreadId, setRequestedThreadId] = useState<string | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [unreadThreadsCount, setUnreadThreadsCount] = useState(0)
  const [activeThreadsCount, setActiveThreadsCount] = useState(0)

  const refreshUnread = useCallback(async () => {
    if (!userId) return
    try {
      const res = await apiFetch<SupportUnreadSummary>('/api/support/unread-count')
      setUnreadCount(res.unreadCount ?? 0)
      setUnreadThreadsCount(res.unreadThreadsCount ?? 0)
      setActiveThreadsCount(res.activeThreadsCount ?? 0)
    } catch {
      // Quietly ignore transient polling failures
    }
  }, [userId])

  useEffect(() => {
    if (!userId) {
      setIsOpen(false)
      setRequestedThreadId(null)
      setUnreadCount(0)
      setUnreadThreadsCount(0)
      setActiveThreadsCount(0)
      return
    }
    void refreshUnread()
  }, [userId, refreshUnread])

  useEffect(() => {
    if (!userId) return
    const unsub = subscribeSupportSocketUpdate(() => {
      void refreshUnread()
    })
    return unsub
  }, [userId, refreshUnread])

  useEffect(() => {
    if (!userId) return
    const intervalMs = isOpen ? POLL_OPEN_MS : POLL_CLOSED_MS
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void refreshUnread()
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [userId, isOpen, refreshUnread])

  const openDrawer = useCallback((threadId?: string) => {
    if (!userId) return
    if (threadId) setRequestedThreadId(threadId)
    setIsOpen(true)
  }, [userId])

  const closeDrawer = useCallback(() => {
    setIsOpen(false)
  }, [])

  const toggleDrawer = useCallback(() => {
    if (!userId) return
    setIsOpen((prev) => !prev)
  }, [userId])

  const clearRequestedThread = useCallback(() => {
    setRequestedThreadId(null)
  }, [])

  return (
    <SupportContext.Provider
      value={{
        isOpen,
        unreadCount,
        unreadThreadsCount,
        activeThreadsCount,
        requestedThreadId,
        openDrawer,
        closeDrawer,
        toggleDrawer,
        refreshUnread,
        clearRequestedThread,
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

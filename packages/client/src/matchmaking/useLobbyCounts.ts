import { useSyncExternalStore } from 'react'
import {
  GAME_MANIFESTS,
  type ClientToServerEvents,
  type QueueStateEntry,
  type QueueStateUpdatePayload,
  type ServerToClientEvents,
} from '@derasarium/shared'
import type { Socket } from 'socket.io-client'
import { useAuth } from '../auth/AuthContext'
import { getCachedGuestProof } from '../lib/guestId'
import { guestDisplayId } from './lobbyState'

export interface LobbyCountsStoreState {
  counts: Record<string, number>
  entries: QueueStateEntry[]
  totalWaiting: number
  updatedAt: number
  loaded: boolean
}

function createZeroCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const manifest of GAME_MANIFESTS) {
    counts[manifest.id] = 0
  }
  return counts
}

function normalizeCounts(raw?: Record<string, number>): Record<string, number> {
  const next = createZeroCounts()
  if (!raw) return next
  for (const manifest of GAME_MANIFESTS) {
    const val = raw[manifest.id]
    next[manifest.id] = typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.floor(val) : 0
  }
  return next
}

function countsFromEntries(entries: QueueStateEntry[]): { counts: Record<string, number>; totalWaiting: number } {
  const counts = createZeroCounts()
  let totalWaiting = 0
  for (const entry of entries) {
    if (entry.gameId in counts) {
      counts[entry.gameId] += 1
      totalWaiting += 1
    }
  }
  return { counts, totalWaiting }
}

let state: LobbyCountsStoreState = {
  counts: createZeroCounts(),
  entries: [],
  totalWaiting: 0,
  updatedAt: 0,
  loaded: false,
}

const listeners = new Set<(next: LobbyCountsStoreState) => void>()

function publish(next: LobbyCountsStoreState) {
  state = next
  for (const listener of listeners) {
    listener(state)
  }
}

function applyQueueUpdatePayload(payload: QueueStateUpdatePayload) {
  if (typeof payload.updatedAt === 'number' && payload.updatedAt < state.updatedAt) return
  if (!Array.isArray(payload.entries)) return clearLobbySnapshot()
  const entries = payload.entries
  const derived = payload.counts
    ? {
        counts: normalizeCounts(payload.counts),
        totalWaiting:
          typeof payload.totalWaiting === 'number' && Number.isFinite(payload.totalWaiting)
            ? Math.max(0, Math.floor(payload.totalWaiting))
            : Object.values(normalizeCounts(payload.counts)).reduce((sum, n) => sum + n, 0),
      }
    : countsFromEntries(entries)
  publish({
    counts: derived.counts,
    entries,
    totalWaiting: derived.totalWaiting,
    updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : Date.now(),
    loaded: true,
  })
}

function clearLobbySnapshot() {
  publish({ counts: createZeroCounts(), entries: [], totalWaiting: 0, updatedAt: 0, loaded: false })
}

// Only the presence owner opens a socket. A second signed-in socket would
// take over delivery of friend invitations and active match reconnects.
export function observeLobby(socket: Socket<ServerToClientEvents, ClientToServerEvents>) {
  socket.on('disconnect', clearLobbySnapshot)
  socket.on('queueStateUpdate', applyQueueUpdatePayload)
  return () => {
    socket.off('disconnect', clearLobbySnapshot)
    socket.off('queueStateUpdate', applyQueueUpdatePayload)
    clearLobbySnapshot()
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

function getSnapshot() { return state }

export function useLobbyCounts() {
  const { user, loading } = useAuth()
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const viewerId = user?.id ?? guestDisplayId(getCachedGuestProof())
  const viewerQueued = Boolean(viewerId && snapshot.entries.some(entry => entry.userId === viewerId))
  return { ...snapshot, loaded: !loading && snapshot.loaded, viewerId, viewerQueued }
}

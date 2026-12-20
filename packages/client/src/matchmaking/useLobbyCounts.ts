import { useEffect, useState } from 'react'
import {
  GAME_MANIFESTS,
  type ClientToServerEvents,
  type LobbyCountsPayload,
  type QueueStateEntry,
  type QueueStateUpdatePayload,
  type ServerToClientEvents,
} from '@derasarium/shared'
import { io, type Socket } from 'socket.io-client'
import { API_URL, apiFetch } from '../lib/api'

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
let sharedSocket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null
let bootstrapController: AbortController | null = null

function publish(next: LobbyCountsStoreState) {
  state = next
  for (const listener of listeners) {
    listener(state)
  }
}

function applyCountsPayload(payload: LobbyCountsPayload) {
  if (typeof payload.updatedAt === 'number' && payload.updatedAt < state.updatedAt) {
    return
  }
  const counts = normalizeCounts(payload.counts)
  const totalWaiting =
    typeof payload.totalWaiting === 'number' && Number.isFinite(payload.totalWaiting)
      ? Math.max(0, Math.floor(payload.totalWaiting))
      : Object.values(counts).reduce((sum, n) => sum + n, 0)
  publish({
    ...state,
    counts,
    totalWaiting,
    updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : Date.now(),
    loaded: true,
  })
}

function applyQueueUpdatePayload(payload: QueueStateUpdatePayload) {
  const entries = Array.isArray(payload.entries) ? payload.entries : []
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

function startSharedConnection() {
  if (!sharedSocket) {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, {
      withCredentials: true,
    })
    socket.on('lobby:counts', applyCountsPayload)
    socket.on('queueStateUpdate', applyQueueUpdatePayload)
    sharedSocket = socket
  }

  // Single lightweight REST bootstrap on mount (zero polling intervals).
  bootstrapController?.abort()
  const controller = new AbortController()
  bootstrapController = controller
  void apiFetch<LobbyCountsPayload>('/api/matches/lobby-counts', { signal: controller.signal })
    .then((snapshot) => {
      if (controller.signal.aborted) return
      applyCountsPayload(snapshot)
    })
    .catch(() => {
      // Non-blocking fallback; Socket.IO push delivers live updates as soon as connected.
    })
}

function stopSharedConnection() {
  bootstrapController?.abort()
  bootstrapController = null
  if (sharedSocket) {
    sharedSocket.off('lobby:counts', applyCountsPayload)
    sharedSocket.off('queueStateUpdate', applyQueueUpdatePayload)
    sharedSocket.disconnect()
    sharedSocket = null
  }
}

export function useLobbyCounts(): LobbyCountsStoreState {
  const [snapshot, setSnapshot] = useState<LobbyCountsStoreState>(state)

  useEffect(() => {
    const wasEmpty = listeners.size === 0
    listeners.add(setSnapshot)
    setSnapshot(state)
    if (wasEmpty) {
      startSharedConnection()
    }
    return () => {
      listeners.delete(setSnapshot)
      if (listeners.size === 0) {
        stopSharedConnection()
      }
    }
  }, [])

  return snapshot
}

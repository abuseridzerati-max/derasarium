import { GAME_MANIFESTS } from '@derasarium/shared'

export type ArcadeShelf = { favorites: string[]; recent: string[] }
const games = new Set<string>(GAME_MANIFESTS.map(game => game.id))
const memory = new Map<string, ArcadeShelf>()
const recentLimit = 6

export function shelfKey(userId?: string) {
  return 'derasarium:arcade:v1:' + (userId ? 'player:' + userId : 'guest')
}

export function parseShelf(value: string | null): ArcadeShelf {
  const ids = (items: unknown) => Array.isArray(items)
    ? [...new Set(items.filter((id): id is string => typeof id === 'string' && games.has(id)))]
    : []
  try {
    const data = JSON.parse(value ?? '{}')
    return { favorites: ids(data?.favorites), recent: ids(data?.recent).slice(0, recentLimit) }
  } catch {
    return { favorites: [], recent: [] }
  }
}

export function readShelf(key: string): ArcadeShelf {
  const fallback = memory.get(key)
  if (fallback) return fallback
  try {
    return parseShelf(localStorage.getItem(key))
  } catch {
    return parseShelf(null)
  }
}

// Storage events only reach other tabs. Notify local readers too, including
// when a pending launch is recorded after Home has already mounted.
const listeners = new Set<(key: string) => void>()

export function subscribeShelf(key: string, receive: (data: ArcadeShelf) => void) {
  const refresh = (changed: string | null) => {
    if (changed === null || changed === key) receive(readShelf(key))
  }
  const onStorage = (event: StorageEvent) => refresh(event.key)
  listeners.add(refresh)
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  refresh(key)
  return () => {
    listeners.delete(refresh)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

// Persist only catalog IDs. If storage is blocked or full, keep this tab usable.
export function updateShelf(key: string, action: 'favorite' | 'played', id: string) {
  const current = readShelf(key)
  if (!games.has(id)) return current
  const next = { ...current }
  if (action === 'played') {
    next.recent = [id, ...current.recent.filter(item => item !== id)].slice(0, recentLimit)
  } else {
    next.favorites = current.favorites.includes(id)
      ? current.favorites.filter(item => item !== id)
      : [id, ...current.favorites]
  }
  try {
    localStorage.setItem(key, JSON.stringify(next))
    memory.delete(key)
  } catch {
    memory.set(key, next)
  }
  for (const notify of listeners) notify(key)
  return next
}

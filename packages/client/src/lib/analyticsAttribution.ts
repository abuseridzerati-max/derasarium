import { GAME_MANIFEST_MAP } from '@derasarium/shared'

const SIGNUP_GAME_INTENT_KEY = 'derasarium_signup_game_intent'

function normalizeGameId(gameId: unknown): string | null {
  if (typeof gameId !== 'string') return null
  const trimmed = gameId.trim()
  if (!trimmed || !Object.prototype.hasOwnProperty.call(GAME_MANIFEST_MAP, trimmed)) return null
  return trimmed
}

export function recordSignupGameIntent(gameId: unknown): void {
  const valid = normalizeGameId(gameId)
  if (!valid) return
  try {
    sessionStorage.setItem(SIGNUP_GAME_INTENT_KEY, valid)
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

export function readSignupGameIntent(): string | null {
  try {
    return normalizeGameId(sessionStorage.getItem(SIGNUP_GAME_INTENT_KEY))
  } catch {
    return null
  }
}

export function clearSignupGameIntent(): void {
  try {
    sessionStorage.removeItem(SIGNUP_GAME_INTENT_KEY)
  } catch {
    // Ignore storage errors
  }
}

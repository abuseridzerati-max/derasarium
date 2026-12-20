import type { SupportTypingPayload, SupportUpdatePayload } from '@derasarium/shared'

type SupportUpdateListener = (payload: SupportUpdatePayload) => void
type SupportTypingListener = (payload: SupportTypingPayload) => void
type SupportTypingEmitter = (payload: SupportTypingPayload) => void
type FullscreenListener = (active: boolean) => void

const supportUpdateListeners = new Set<SupportUpdateListener>()
const supportTypingListeners = new Set<SupportTypingListener>()
const fullscreenListeners = new Set<FullscreenListener>()
let activeFullscreenCount = 0
let playerTypingEmitter: SupportTypingEmitter | null = null

export function dispatchSupportSocketUpdate(payload: SupportUpdatePayload): void {
  for (const listener of supportUpdateListeners) {
    try {
      listener(payload)
    } catch {
      // Isolate individual listener errors
    }
  }
}

export function subscribeSupportSocketUpdate(listener: SupportUpdateListener): () => void {
  supportUpdateListeners.add(listener)
  return () => {
    supportUpdateListeners.delete(listener)
  }
}

export function dispatchSupportTyping(payload: SupportTypingPayload): void {
  for (const listener of supportTypingListeners) {
    try {
      listener(payload)
    } catch {
      // Isolate individual listener errors
    }
  }
}

export function subscribeSupportTyping(listener: SupportTypingListener): () => void {
  supportTypingListeners.add(listener)
  return () => {
    supportTypingListeners.delete(listener)
  }
}

export function setSupportTypingEmitter(emitter: SupportTypingEmitter | null): void {
  playerTypingEmitter = emitter
}

export function emitPlayerSupportTyping(payload: SupportTypingPayload): void {
  try {
    playerTypingEmitter?.(payload)
  } catch {
    // Non-fatal ephemeral typing emit
  }
}

export function registerCompetitionFullscreenOverlay(): () => void {
  activeFullscreenCount += 1
  if (activeFullscreenCount === 1) {
    for (const listener of fullscreenListeners) listener(true)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    activeFullscreenCount = Math.max(0, activeFullscreenCount - 1)
    if (activeFullscreenCount === 0) {
      for (const listener of fullscreenListeners) listener(false)
    }
  }
}

export function isCompetitionFullscreenOverlayActive(): boolean {
  return activeFullscreenCount > 0
}

export function subscribeCompetitionFullscreenOverlay(listener: FullscreenListener): () => void {
  fullscreenListeners.add(listener)
  return () => {
    fullscreenListeners.delete(listener)
  }
}

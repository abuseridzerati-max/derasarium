import type { ActivityEvent } from '@derasarium/shared'
import { API_URL } from './api'

// Best effort. Never queue identifiers, retry events or block a navigation.
export function trackActivity(event: ActivityEvent, gameId: string) {
  try {
    if (navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return
    void fetch(API_URL + '/api/activity', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, gameId }),
    }).catch(() => {})
  } catch {
    // Privacy settings or unavailable networking must never interrupt play.
  }
}

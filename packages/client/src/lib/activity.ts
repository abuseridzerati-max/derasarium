import type { ActivityEvent } from '@derasarium/shared'
import { API_URL } from './api'

const visible = new Set<string>()
let pending = false
function flushImpressions() {
  const ids = Array.from(visible)
  visible.clear()
  pending = false
  if (ids.length) sendActivity({ impressions: ids })
}

// Best effort. Never queue identifiers, retry events or block a navigation.
export function trackActivity(event: ActivityEvent, gameId: string) {
  if (event === 'home_impression') {
    visible.add(gameId)
    if (!pending) {
      pending = true
      setTimeout(flushImpressions, 40)
    }
    return
  }
  sendActivity({ event, gameId })
}

function sendActivity(payload: object) {
  try {
    if (navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return
    void fetch(API_URL + '/api/activity', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {})
  } catch {
    // Privacy settings or unavailable networking must never interrupt play.
  }
}

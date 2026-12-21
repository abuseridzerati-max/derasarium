import type { GameEngine } from '@derasarium/games'

export function engineLabel(engine: GameEngine): string {
  return engine
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  if (!isoTimestamp) return ''
  const parsed = Date.parse(isoTimestamp)
  if (!Number.isFinite(parsed)) return ''
  const diffSec = Math.floor((nowMs - parsed) / 1000)
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.floor(diffHr / 24)
  return `${diffDays}d ago`
}

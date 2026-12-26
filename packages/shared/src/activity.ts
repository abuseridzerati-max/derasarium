export const ACTIVITY_EVENTS = [
  'home_impression', 'home_open', 'discovery', 'selection', 'practice_start', 'practice_finish', 'practice_abandon',
  'invite_start', 'invite_match', 'queue_start', 'queue_match', 'load_failure',
] as const

export type ActivityEvent = typeof ACTIVITY_EVENTS[number]
export type ActivityCounts = Record<ActivityEvent, number>
export type ActivityReport = {
  since: string
  games: Array<{ gameId: string; counts: ActivityCounts }>
  api: Array<{ group: string; requests: number; failures: number; p95Ms: number }>
  pool: { open: number; idle: number; waiting: number }
}

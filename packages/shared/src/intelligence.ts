export const MAX_INTELLIGENCE_DAYS = 90
export const INTELLIGENCE_RETENTION_DAYS = [1, 7, 30] as const

export type IntelligencePeriod = {
  start: string
  end: string
  comparisonStart: string
  comparisonEnd: string
}

export type IntelligenceRate = { successes: number; sample: number }
export type IntelligenceRetention = Record<typeof INTELLIGENCE_RETENTION_DAYS[number], IntelligenceRate>
export type IntelligenceDay = { day: string; activePlayers: number; registrations: number; matches: number }

export type IntelligencePlatform = {
  daily: number
  weekly: number
  monthly: number
  registrations: number
  matches: number
  uniquePlayers: number
  tournamentPlayers: number
  tournamentEntries: number
  returningPlayers: number
  retention: IntelligenceRetention
}

export type IntelligenceGameMetrics = {
  players: number
  firstTimePlayers: number
  returningPlayers: number
  recordedPlayerMatches: number
  retention: IntelligenceRetention
  rematches: IntelligenceRate
  matches: number
  completion: IntelligenceRate
  abandonment: IntelligenceRate
  disconnects: IntelligenceRate
  forfeits: IntelligenceRate
  duration: { seconds: number | null; sample: number }
  tournamentFill: IntelligenceRate
  replay: { bytes: number; matches: number }
}

export type IntelligenceGame = {
  id: string
  title: string
  current: IntelligenceGameMetrics
  previous: IntelligenceGameMetrics
  // Game series omit dates with zero activity.
  days: IntelligenceDay[]
  previousDays: IntelligenceDay[]
}

export type IntelligenceReport = {
  generatedAt: string
  period: IntelligencePeriod
  observedThrough: string
  coverage: { activity: string | null; registrations: string | null; gameActivity: string | null; matches: string | null }
  platform: IntelligencePlatform
  previousPlatform: IntelligencePlatform
  days: IntelligenceDay[]
  previousDays: IntelligenceDay[]
  games: IntelligenceGame[]
  online: { players: number; observedAt: string }
  homepage: { since: string; games: Array<{ gameId: string; impressions: number; opens: number; waitSamples: number; averageWaitMs: number | null }> }
}

export type IntelligenceRatingDistribution = {
  generatedAt: string
  bands: Array<{ label: string; players: number }>
}




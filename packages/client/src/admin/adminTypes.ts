export type {
  AdminRole,
  AdminPermission,
  AdminAnalyticsResponse,
  AnalyticsCohortMode,
  AnalyticsGameRow,
  AnalyticsTimeRange,
  DecisionRuleEvaluation,
} from '@derasarium/shared'
import type { AdminRole } from '@derasarium/shared'

export type Tab =
  | 'dashboard'
  | 'games'
  | 'lifecycle'
  | 'integrity'
  | 'security'
  | 'maintenance'
  | 'capacity'
  | 'staff'
  | 'analytics'
  | 'live'
  | 'users'
  | 'partners'
  | 'support'
  | 'matches'
  | 'ledger'
  | 'audit'
  | 'competitions_overview'
  | 'competitions_templates'
  | 'competitions_instances'
  | 'competitions_accounting'
  | 'competitions_eligibility'
  | 'test_funding'
  | 'operations'

export type AdminUser = {
  id: string
  username: string
  email: string | null
  role: AdminRole
  status: string
}

export type Metrics = {
  registeredUsers: number
  activeUsers: number
  suspendedUsers: number
  bannedUsers: number
  activeMatchesCount: number
  completedMatchesTotal: number
  matchesCompletedToday: number
  matchesVoidedToday: number
  totalMatchesVoided: number
  coinsCirculation: number
}

export type UserItem = {
  id: string
  username: string
  email: string | null
  role: AdminRole
  status: 'active' | 'suspended' | 'banned'
  statusReason: string | null
  gamesPlayed?: number
  gamesWon?: number
  balances: { coins: number }
  sandboxBalances: { availableMinor: number; reservedMinor: number }
  createdAt: string
}

export type MatchItem = {
  competitionInstanceId?: string | null
  id: string
  gameId: string
  player1Id: string
  player2Id: string
  winnerId: string | null
  currency: string
  stake: number
  status: string
  scoreP1?: number | null
  scoreP2?: number | null
  statusReason?: string | null
  startedAt?: string | null
  endedAt?: string | null
  createdAt: string
}

export type LedgerItem = {
  id: string
  userId: string
  currency: string
  amount: number
  reason: string
  createdAt: string
}

export type AuditItem = {
  id: string
  adminUserId: string
  action: string
  targetType: string
  targetId: string | null
  amount: number | null
  currency: string | null
  reason: string
  idempotencyKey?: string | null
  details?: any
  createdAt: string
}

export type MatchDetail = {
  match: MatchItem
  settlement: {
    matchId: string
    status: string
    currency: string
    stake: number
    settledAt: string
  } | null
  relatedLedger: LedgerItem[]
  relatedAuditLogs: AuditItem[]
}

export type UserDetail = {
  user: UserItem
  recentMatches: MatchItem[]
  recentLedger: LedgerItem[]
  userAuditLogs: AuditItem[]
  recentSandboxLedger: SandboxLedgerEntryAdmin[]
  recentCompetitions: CompetitionHistoryAdmin[]
}

export type CompetitionHistoryAdmin = {
  currency: string
  instanceId: string
  gameId: string
  templateTitle: string | null
  instanceStatus: string
  participantStatus: string
  entryFeeMinor: number
  score: number | null
  rank: number | null
  prizeWonMinor: number
  registeredAt: string
  settledAt: string | null
}

export type SandboxFundingGrantAdmin = {
  id: string
  adminUserId: string
  adminUsername: string | null
  targetUserId: string
  targetUsername: string | null
  amountMinor: number
  currency: string
  reason: string
  details: { accountingReferenceId?: string } | null
  createdAt: string
}

export type CompetitionOverviewMetrics = {
  totalTemplatesCount: number
  enabledTemplatesCount: number
  waitingInstancesCount: number
  lockedInstancesCount: number
  activeInstancesCount: number
  verifyingInstancesCount: number
  settledTodayCount: number
  cancelledTodayCount: number
  voidedTodayCount: number
  totalInstancesCount: number
  entriesReservedMinor: number
  entriesCapturedMinor: number
  prizesAwardedMinor: number
  platformMarginMinor: number
  promotionalSubsidiesMinor: number
  systemLedgerSumMinor: number
  reconciliationDiscrepancyMinor: number
}

export type SandboxAccountingSummary = {
  totalFundingGrantsMinor: number
  availableUserTestFundsMinor: number
  reservedEntryFundsMinor: number
  capturedEntryFundsMinor: number
  prizeAwardsMinor: number
  refundsMinor: number
  platformFeesMinor: number
  promotionalSubsidiesMinor: number
  systemLedgerSumMinor: number
  discrepancyMinor: number
}

export type CompetitionDashboardMetrics = {
  templates: {
    total: number
    enabled: number
  }
  instances: {
    waiting: number
    locked: number
    active: number
    verifying: number
    settledToday: number
    cancelledToday: number
    voidedToday: number
    total: number
  }
  accounting: {
    totalGrantsMinor: number
    availableUserFundsMinor: number
    reservedEntryFundsMinor: number
    capturedEscrowFundsMinor: number
    totalPrizeAwardsMinor: number
    totalRefundsMinor: number
    platformFeesRetainedMinor: number
    promotionalSubsidiesMinor: number
    totalLedgerSum: number
    systemReconciled: boolean
  }
  currency: string
  isSandbox: boolean
}

export type CompetitionTemplateAdmin = {
  id: string
  gameId: string
  title: string
  format: string
  participantCapacity: number
  currency: string
  entryFeeMinor: number
  rulesVersion: string
  skillAssessmentVersion: string
  enabled: boolean
  jurisdiction: string
  createdAt: string
  updatedAt: string
  prizes: Array<{
    id?: string
    placement: number
    amountMinor: number
    currency: string
  }>
  economics: {
    expectedEntriesMinor: number
    predeterminedPrizesMinor: number
    expectedPlatformMarginMinor: number
    expectedPromotionalSubsidyMinor: number
  }
}

export type CompetitionInstanceAdmin = {
  id: string
  templateId: string
  templateTitle: string
  gameId: string
  format: string
  status: string
  currentParticipants: number
  participantCapacity: number
  entryFeeMinor: number
  currency: string
  matchId: string | null
  winnerUserId: string | null
  createdAt: string
  lockedAt: string | null
  startedAt: string | null
  settledAt: string | null
  totalPrizeMinor: number
}

export type CompetitionParticipantAdmin = {
  id: string
  userId: string
  username: string
  seatIndex: number
  status: string
  score: number | null
  rank: number | null
  prizeWonMinor: number
  registeredAt: string
  entryFeeMinor: number
}

export type CompetitionInstanceAdminDetail = {
  instance: {
    id: string
    templateId: string
    gameId: string
    format: string
    status: string
    currentParticipants: number
    participantCapacity: number
    entryFeeMinor: number
    currency: string
    rulesVersion: string
    skillAssessmentVersion: string
    jurisdiction: string
    matchId: string | null
    winnerUserId: string | null
    createdAt: string
    lockedAt: string | null
    startedAt: string | null
    settledAt: string | null
    prizes: Array<{
      id: string
      placement: number
      amountMinor: number
      currency: string
      awardedUserId?: string | null
    }>
  }
  currentTemplate: {
    id: string
    title: string
    gameId: string
    format: string
    participantCapacity: number
    entryFeeMinor: number
    currency: string
    rulesVersion: string
    jurisdiction: string
    enabled: boolean
    prizes: Array<{
      placement: number
      amountMinor: number
      currency: string
    }>
  } | null
  participants: CompetitionParticipantAdmin[]
  coinAccounting: { outcome:string|null; captured:number|null; awarded:number|null; reserved:number } | null
  reconciliation: null | {
    reconciled: boolean
    totalCapturedMinor: number
    totalPrizesMinor: number
    totalRefundedMinor: number
    platformMarginMinor: number
    promotionalSubsidyMinor: number
    discrepancyMinor: number
  }
}

export type SandboxLedgerEntryAdmin = {
  id: string
  accountingReferenceId: string
  idempotencyKey: string
  userId: string | null
  accountId: string
  competitionInstanceId: string | null
  eventType: string
  currency: string
  amountMinor: number
  balanceType: string
  description: string | null
  createdAt: string
}

export type GameEligibilityAdminItem = {
  gameId: string
  status: string
  testGelEligible: boolean
  practice: boolean
  casualCoins: boolean
  authorityVersion: string | null
  technicalNotes: string
}

export type AdminOperationsData = {
  checkedAt: string
  backend: { healthy: boolean; environment: string; runtimeMode: string; uptimeSeconds: number; revision: string | null }
  database: {
    healthy: boolean; region: string | null
    identity?: { fingerprint: string | null; projectRef: string | null; expectedFingerprintMatches: boolean; intendedStagingTargetMatches: boolean }
    migrations?: { status: string; expectedHead: string | null; appliedHead: string | null; appliedCount: number; expectedCount: number } | null
  }
  frontend: { revision: string | null }
  commercial?: { moneyEnabled: boolean; deposits: { allowed: boolean }; withdrawals: { allowed: boolean }; competitions: { allowed: boolean } }
  commercialFinance?: { mode: 'MOCK_CANDIDATE_ONLY'; transactionCount: number; pendingCount: number; reviewCount: number; providerAnomalyCount: number; ledgerBalanced: boolean } | null
  competitions: { instances: Record<string, number>; activeCount: number }
  authority: {
    sessions: Record<string, number>
    activeSessionCount: number
    recentAdmissions: Array<{ instanceId: string; gameId: string; sampledAt: string; sampleCount: number; p95RttMs: number | null; medianRttMs: number | null; jitterMs: number | null; accepted: boolean }>
    recentReconnects: Array<{ instanceId: string; gameId: string; occurredAt: string }>
    recentErrors: Array<{ code: string; occurredAt: string }>
    telemetryLifetime: string
  }
  accounting: { discrepancyMinor: number; reconciled: boolean } | null
  databaseRegionStatus: string
  sourceErrors: string[]
}

export type LiveUserStatus = 'idle' | 'queued' | 'in_match'

export type LiveOnlineUser = {
  userId: string
  username: string
  status: LiveUserStatus
  gameId: string | null
}

export type LiveActiveMatch = {
  matchId: string
  gameId: string
  mode: 'PvP' | 'Friend' | 'Tournament' | 'Competition'
  players: Array<{ userId: string; username: string }>
  startedAt: string
  elapsedSeconds: number
}

export type LiveQueuedPlayer = {
  userId: string
  username: string
  gameId: string
  queuedAt: string
}

export type AdminLiveSnapshot = {
  timestamp: string
  summary: {
    onlineUsersCount: number
    activeMatchesCount: number
    queuedPlayersCount: number
  }
  onlineUsers: LiveOnlineUser[]
  activeMatches: LiveActiveMatch[]
  queuedPlayers: LiveQueuedPlayer[]
}

import { useCallback, useState, useEffect } from 'react'
import { apiFetch, ApiError } from '../lib/api'
import { hasPermission, type AdminPermission } from '@derasarium/shared'
import { useAnalyticsReport } from './useAnalyticsReport'
import type { ConfirmModalConfig } from './AdminModals'
import { formatGEL } from './CompetitionAdminViews'
import type {
  Tab,
  AdminUser,
  UserItem,
  MatchItem,
  LedgerItem,
  AuditItem,
  UserDetail,
  MatchDetail,
  CompetitionOverviewMetrics,
  CompetitionTemplateAdmin,
  CompetitionInstanceAdmin,
  CompetitionInstanceAdminDetail,
  SandboxAccountingSummary,
  SandboxLedgerEntryAdmin,
  SandboxFundingGrantAdmin,
  GameEligibilityAdminItem,
  AdminOperationsData,
  AdminLiveSnapshot,
} from './adminTypes'

export type Workspace = ReturnType<typeof useWorkspace>
export function useWorkspace(activeTab: Tab, adminUser: AdminUser, search: string, focus: string) {
  const hasPerm = (key: AdminPermission) => hasPermission(adminUser.role, key)
  const [isLoading, setIsLoading] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // Competition States
  const [compMetrics, setCompMetrics] = useState<CompetitionOverviewMetrics | null>(null)
  const [compTemplates, setCompTemplates] = useState<CompetitionTemplateAdmin[]>([])
  const [createTemplateModalOpen, setCreateTemplateModalOpen] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<CompetitionTemplateAdmin | null>(null)

  const [compInstances, setCompInstances] = useState<CompetitionInstanceAdmin[]>([])
  const [compInstancePage, setCompInstancePage] = useState(1)
  const [compInstanceTotal, setCompInstanceTotal] = useState(0)
  const [compStatusFilter, setCompStatusFilter] = useState('')
  const [compGameFilter, setCompGameFilter] = useState('')
  const [selectedCompInstanceDetail, setSelectedCompInstanceDetail] =
    useState<CompetitionInstanceAdminDetail | null>(null)
  const [cancelCompInstanceId, setCancelCompInstanceId] = useState<string | null>(null)
  const [voidCompInstanceId, setVoidCompInstanceId] = useState<string | null>(null)

  const [sandboxSummary, setSandboxSummary] = useState<SandboxAccountingSummary | null>(null)
  const [sandboxLedger, setSandboxLedger] = useState<SandboxLedgerEntryAdmin[]>([])
  const [sandboxLedgerPage, setSandboxLedgerPage] = useState(1)
  const [sandboxLedgerTotal, setSandboxLedgerTotal] = useState(0)
  const [sandboxLedgerAccountFilter, setSandboxLedgerAccountFilter] = useState('')
  const [sandboxLedgerEventFilter, setSandboxLedgerEventFilter] = useState('')
  const [grantSandboxFundsOpen, setGrantSandboxFundsOpen] = useState(false)
  const [grantTestFundsOpen, setGrantTestFundsOpen] = useState(false)
  const [grantTestFundsUser, setGrantTestFundsUser] = useState<UserItem | null>(null)
  const [fundingGrants, setFundingGrants] = useState<SandboxFundingGrantAdmin[]>([])
  const [fundingQuery, setFundingQuery] = useState('')
  const [gameEligibility, setGameEligibility] = useState<GameEligibilityAdminItem[]>([])
  const [operationsData, setOperationsData] = useState<AdminOperationsData | null>(null)
  const [liveData, setLiveData] = useState<AdminLiveSnapshot | null>(null)
  const [liveLoading, setLiveLoading] = useState(false)

  // Tab 2: Users
  const [userQuery, setUserQuery] = useState(search)
  const [userStatusFilter, setUserStatusFilter] = useState('')
  const [userRoleFilter, setUserRoleFilter] = useState('')
  const [userPage, setUserPage] = useState(1)
  const [userTotal, setUserTotal] = useState(0)
  const [usersList, setUsersList] = useState<UserItem[]>([])
  const [selectedUserDetail, setSelectedUserDetail] = useState<UserDetail | null>(null)

  // Tab 3: Matches
  const [matchGameFilter, setMatchGameFilter] = useState('')
  const [matchStatusFilter, setMatchStatusFilter] = useState('')
  const [matchCurrencyFilter, setMatchCurrencyFilter] = useState('')
  const [matchIdQuery, setMatchIdQuery] = useState(search)
  const [matchPage, setMatchPage] = useState(1)
  const [matchTotal, setMatchTotal] = useState(0)
  const [matchesList, setMatchesList] = useState<MatchItem[]>([])
  const [selectedMatchDetail, setSelectedMatchDetail] = useState<MatchDetail | null>(null)

  // Tab 4: Ledger
  const [ledgerUserIdQuery, setLedgerUserIdQuery] = useState('')
  const [ledgerPage, setLedgerPage] = useState(1)
  const [ledgerTotal, setLedgerTotal] = useState(0)
  const [ledgerList, setLedgerList] = useState<LedgerItem[]>([])

  // Tab 5: Audit Log
  const [auditActionFilter, setAuditActionFilter] = useState('')
  const [auditTargetTypeFilter, setAuditTargetTypeFilter] = useState('')
  const [auditTargetIdQuery, setAuditTargetIdQuery] = useState('')
  const [auditAdminIdQuery, setAuditAdminIdQuery] = useState('')
  const [auditPage, setAuditPage] = useState(1)
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditList, setAuditList] = useState<AuditItem[]>([])
  const [viewingAuditJson, setViewingAuditJson] = useState<AuditItem | null>(null)

  // Modals state
  const [confirmModalConfig, setConfirmModalConfig] = useState<ConfirmModalConfig | null>(null)
  const [grantModalUser, setGrantModalUser] = useState<UserItem | null>(null)
  const fetchUsers = useCallback(
    async (page = userPage, queryOverride?: string) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        const search = queryOverride ?? userQuery
        if (search.trim()) params.append('query', search.trim())
        if (userStatusFilter) params.append('status', userStatusFilter)
        if (userRoleFilter) params.append('role', userRoleFilter)
        params.append('page', String(page))
        params.append('limit', '20')

        const res = await apiFetch<{ users: UserItem[]; pagination: { page: number; total: number } }>(
          `/api/admin/users?${params.toString()}`,
        )
        setUsersList(res.users || [])
        setUserTotal(res.pagination?.total ?? 0)
        setUserPage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load users list.')
      } finally {
        setIsLoading(false)
      }
    },
    [userQuery, userStatusFilter, userRoleFilter, userPage],
  )

  const fetchFundingGrants = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const params = new URLSearchParams({ page: '1', limit: '50' })
      if (fundingQuery.trim()) params.set('query', fundingQuery.trim())
      const result = await apiFetch<{ grants: SandboxFundingGrantAdmin[] }>(
        `/api/admin/competitions/accounting/grants?${params}`,
      )
      setFundingGrants(result.grants || [])
    } catch (e) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load test funding history.')
    } finally {
      setIsLoading(false)
    }
  }, [fundingQuery])

  const fetchMatches = useCallback(
    async (page = matchPage) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        if (matchIdQuery.trim()) params.append('matchId', matchIdQuery.trim())
        if (matchGameFilter) params.append('gameId', matchGameFilter)
        if (matchStatusFilter) params.append('status', matchStatusFilter)
        if (matchCurrencyFilter) params.append('currency', matchCurrencyFilter)
        params.append('page', String(page))
        params.append('limit', '20')

        const res = await apiFetch<{ matches: MatchItem[]; pagination: { page: number; total: number } }>(
          `/api/admin/matches?${params.toString()}`,
        )
        setMatchesList(res.matches || [])
        setMatchTotal(res.pagination?.total ?? 0)
        setMatchPage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load matches list.')
      } finally {
        setIsLoading(false)
      }
    },
    [matchIdQuery, matchGameFilter, matchStatusFilter, matchCurrencyFilter, matchPage],
  )

  const fetchLedger = useCallback(
    async (page = ledgerPage) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        if (ledgerUserIdQuery.trim()) params.append('userId', ledgerUserIdQuery.trim())
        params.append('currency', 'COINS')
        params.append('page', String(page))
        params.append('limit', '20')

        const res = await apiFetch<{ ledger: LedgerItem[]; pagination: { page: number; total: number } }>(
          `/api/admin/ledger?${params.toString()}`,
        )
        setLedgerList(res.ledger || [])
        setLedgerTotal(res.pagination?.total ?? 0)
        setLedgerPage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load ledger records.')
      } finally {
        setIsLoading(false)
      }
    },
    [ledgerUserIdQuery, ledgerPage],
  )

  const fetchAudit = useCallback(
    async (page = auditPage) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        if (auditActionFilter) params.append('action', auditActionFilter)
        if (auditTargetTypeFilter) params.append('targetType', auditTargetTypeFilter)
        if (auditTargetIdQuery.trim()) params.append('targetId', auditTargetIdQuery.trim())
        if (auditAdminIdQuery.trim()) params.append('adminUserId', auditAdminIdQuery.trim())
        params.append('page', String(page))
        params.append('limit', '25')

        const res = await apiFetch<{ auditLogs: AuditItem[]; pagination: { page: number; total: number } }>(
          `/api/admin/audit-logs?${params.toString()}`,
        )
        setAuditList(res.auditLogs || [])
        setAuditTotal(res.pagination?.total ?? 0)
        setAuditPage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load audit logs.')
      } finally {
        setIsLoading(false)
      }
    },
    [auditActionFilter, auditTargetTypeFilter, auditTargetIdQuery, auditAdminIdQuery, auditPage],
  )

  // ---------------------------------------------------------------------------
  // Competition Data Fetching Handlers
  // ---------------------------------------------------------------------------
  const fetchCompMetrics = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await apiFetch<{ metrics: CompetitionOverviewMetrics }>('/api/admin/competitions/overview')
      setCompMetrics(res.metrics)
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load competition overview.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchCompTemplates = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await apiFetch<{ templates: CompetitionTemplateAdmin[] }>(
        '/api/admin/competitions/templates',
      )
      setCompTemplates(res.templates || [])
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load competition templates.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchCompInstances = useCallback(
    async (page = compInstancePage) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        if (compStatusFilter) params.append('status', compStatusFilter)
        if (compGameFilter) params.append('gameId', compGameFilter)
        params.append('page', String(page))
        params.append('limit', '20')

        const res = await apiFetch<{ instances: CompetitionInstanceAdmin[]; page: number; total: number }>(
          `/api/admin/competitions/instances?${params.toString()}`,
        )
        setCompInstances(res.instances || [])
        setCompInstanceTotal(res.total ?? 0)
        setCompInstancePage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load competition instances.')
      } finally {
        setIsLoading(false)
      }
    },
    [compStatusFilter, compGameFilter, compInstancePage],
  )

  const inspectCompInstance = useCallback(async (instanceId: string) => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await apiFetch<CompetitionInstanceAdminDetail>(
        `/api/admin/competitions/instances/${instanceId}`,
      )
      setSelectedCompInstanceDetail(res)
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load competition instance details.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchSandboxSummary = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await apiFetch<{ summary: SandboxAccountingSummary }>(
        '/api/admin/competitions/accounting/summary',
      )
      setSandboxSummary(res.summary)
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load sandbox accounting summary.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchSandboxLedger = useCallback(
    async (page = sandboxLedgerPage) => {
      setIsLoading(true)
      setErrorMessage(null)
      try {
        const params = new URLSearchParams()
        if (sandboxLedgerAccountFilter) params.append('account', sandboxLedgerAccountFilter)
        if (sandboxLedgerEventFilter) params.append('eventType', sandboxLedgerEventFilter)
        params.append('page', String(page))
        params.append('limit', '25')

        const res = await apiFetch<{
          ledger: SandboxLedgerEntryAdmin[]
          pagination: { page: number; total: number }
        }>(`/api/admin/competitions/accounting/ledger?${params.toString()}`)
        setSandboxLedger(res.ledger || [])
        setSandboxLedgerTotal(res.pagination?.total ?? 0)
        setSandboxLedgerPage(page)
      } catch (e: any) {
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load sandbox ledger records.')
      } finally {
        setIsLoading(false)
      }
    },
    [sandboxLedgerAccountFilter, sandboxLedgerEventFilter, sandboxLedgerPage],
  )

  const fetchGameEligibility = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const res = await apiFetch<{ registry: GameEligibilityAdminItem[] }>(
        '/api/admin/competitions/eligibility',
      )
      setGameEligibility(res.registry || [])
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load game eligibility.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchOperations = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage(null)
    try {
      const revision = import.meta.env.VITE_BUILD_REVISION
      const suffix =
        typeof revision === 'string' && /^[a-f0-9]{7,40}$/i.test(revision)
          ? `?frontendRevision=${revision}`
          : ''
      setOperationsData(await apiFetch<AdminOperationsData>(`/api/admin/operations${suffix}`))
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load operations status.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const fetchLive = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!silent) {
      setLiveLoading(true)
      setErrorMessage(null)
    }
    try {
      const snapshot = await apiFetch<AdminLiveSnapshot>('/api/admin/live')
      setLiveData(snapshot)
      setErrorMessage(null)
    } catch (e: any) {
      {
        setLiveData(null)
        setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load live monitor snapshot.')
      }
    } finally {
      if (!silent) setLiveLoading(false)
    }
  }, [])

  // Competition Action Handlers
  const handleCreateTemplate = async (params: any) => {
    await apiFetch('/api/admin/competitions/templates', {
      method: 'POST',
      body: JSON.stringify(params),
    })
    setStatusMessage('Competition template created successfully.')
    fetchCompTemplates()
  }

  const handleEditTemplate = async (templateId: string, params: any) => {
    await apiFetch(`/api/admin/competitions/templates/${templateId}`, {
      method: 'PUT',
      body: JSON.stringify(params),
    })
    setStatusMessage('Competition template updated successfully (future instances only).')
    fetchCompTemplates()
  }

  const handleToggleTemplate = async (template: CompetitionTemplateAdmin) => {
    if (!window.confirm((template.enabled ? 'Disable' : 'Enable') + ' this template for future tournaments?'))
      return
    try {
      await apiFetch(
        `/api/admin/competitions/templates/${template.id}/${template.enabled ? 'disable' : 'enable'}`,
        {
          method: 'POST',
        },
      )
      setStatusMessage(`Template "${template.title}" ${!template.enabled ? 'enabled' : 'disabled'}.`)
      fetchCompTemplates()
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to update template status.')
    }
  }

  const handleCancelCompetition = async (instanceId: string, reason: string) => {
    await apiFetch(`/api/admin/competitions/instances/${instanceId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
    setStatusMessage(`Competition instance ${instanceId} cancelled and reservations released.`)
    fetchCompInstances()
    if (selectedCompInstanceDetail?.instance.id === instanceId) {
      inspectCompInstance(instanceId)
    }
  }

  const handleVoidCompetition = async (instanceId: string, reason: string) => {
    await apiFetch(`/api/admin/competitions/instances/${instanceId}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
    setStatusMessage(`Competition instance ${instanceId} voided and captured entries refunded.`)
    fetchCompInstances()
    if (selectedCompInstanceDetail?.instance.id === instanceId) {
      inspectCompInstance(instanceId)
    }
  }

  const handleGrantSandboxFunds = async (params: {
    targetUserId: string
    amountMinor: number
    reason: string
  }) => {
    const result = await apiFetch<{ availableMinor: number; accountingReferenceId: string }>(
      '/api/admin/competitions/accounting/grant',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
    )
    setStatusMessage(
      `Granted ${formatGEL(params.amountMinor)} TEST GEL. New available balance: ${formatGEL(result.availableMinor)}. Reference: ${result.accountingReferenceId}.`,
    )
    fetchUsers(1)
    if (selectedUserDetail?.user.id === params.targetUserId) inspectUser(params.targetUserId)
    if (activeTab === 'test_funding') fetchFundingGrants()
    if (activeTab === 'competitions_accounting') {
      fetchSandboxSummary()
      fetchSandboxLedger()
    }
  }

  function startTestFunding(user: UserItem | null = null) {
    if (!hasPerm('WALLET_GRANT_SANDBOX')) return
    setGrantTestFundsUser(user)
    setGrantTestFundsOpen(true)
  }

  const analytics = useAnalyticsReport(activeTab === 'analytics' && hasPerm('ANALYTICS_VIEW'))

  // Switch tabs & trigger data loads
  useEffect(() => {
    setStatusMessage(null)
    setErrorMessage(null)
    if (activeTab === 'competitions_overview' && hasPerm('WALLET_VIEW')) fetchCompMetrics()
    if (activeTab === 'competitions_templates') fetchCompTemplates()
    if (activeTab === 'competitions_instances') fetchCompInstances(1)
    if (activeTab === 'competitions_accounting') {
      fetchSandboxSummary()
      fetchSandboxLedger(1)
    }
    if (activeTab === 'competitions_eligibility') fetchGameEligibility()
    if (activeTab === 'operations') fetchOperations()
    if (activeTab === 'test_funding') fetchFundingGrants()
    if (activeTab === 'users') {
      void fetchUsers(1)
      if (focus) void inspectUser(focus)
    }
    if (activeTab === 'matches' && focus) void inspectMatch(focus)
    if (activeTab === 'competitions_instances' && focus) void inspectCompInstance(focus)
    if (activeTab === 'matches') fetchMatches(1)
    if (activeTab === 'ledger') fetchLedger(1)
    if (activeTab === 'audit') fetchAudit(1)
  }, [activeTab])

  // Auto-poll Live Now monitor every 5s while the tab is open
  useEffect(() => {
    if (activeTab !== 'live') return
    let cancelled = false
    let inFlight = false
    const poll = async (silent: boolean) => {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        await fetchLive({ silent })
      } finally {
        inFlight = false
      }
    }
    void poll(false)
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void poll(true)
    }, 5_000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [activeTab, fetchLive])

  // ---------------------------------------------------------------------------
  // Action Handlers
  // ---------------------------------------------------------------------------
  async function inspectUser(userId: string) {
    setIsLoading(true)
    try {
      const res = await apiFetch<UserDetail>(`/api/admin/users/${userId}`)
      setSelectedUserDetail(res)
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load user details.')
    } finally {
      setIsLoading(false)
    }
  }

  async function inspectMatch(matchId: string) {
    setIsLoading(true)
    try {
      const res = await apiFetch<MatchDetail>(`/api/admin/matches/${matchId}`)
      setSelectedMatchDetail(res)
    } catch (e: any) {
      setErrorMessage(e instanceof ApiError ? e.message : 'Failed to load match details.')
    } finally {
      setIsLoading(false)
    }
  }

  function triggerUserAction(action: 'suspend' | 'ban' | 'unban' | 'role' | 'reset_coins', user: UserItem) {
    if (action === 'suspend') {
      setConfirmModalConfig({
        title: `Suspend Account: ${user.username}`,
        actionLabel: 'Suspend Account',
        intent: 'warning',
        targetDescription: `User ${user.username} (${user.id})`,
        impactWarning:
          'Account will be immediately restricted from signing in and starting or joining matches.',
        onConfirm: async (reason) => {
          await apiFetch(`/api/admin/users/${user.id}/suspend`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
          })
          setStatusMessage(`User "${user.username}" suspended successfully.`)
          fetchUsers()
          if (selectedUserDetail) inspectUser(user.id)
        },
        onClose: () => setConfirmModalConfig(null),
      })
    } else if (action === 'ban') {
      setConfirmModalConfig({
        title: `Ban Account: ${user.username}`,
        actionLabel: 'Permanently Ban',
        intent: 'danger',
        targetDescription: `User ${user.username} (${user.id})`,
        impactWarning:
          'User will be banned from all platform features. Active sessions and socket connections are terminated.',
        onConfirm: async (reason) => {
          await apiFetch(`/api/admin/users/${user.id}/ban`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
          })
          setStatusMessage(`User "${user.username}" banned successfully.`)
          fetchUsers()
          if (selectedUserDetail) inspectUser(user.id)
        },
        onClose: () => setConfirmModalConfig(null),
      })
    } else if (action === 'unban') {
      setConfirmModalConfig({
        title: `Reactivate Account: ${user.username}`,
        actionLabel: 'Reactivate Account',
        intent: 'primary',
        targetDescription: `User ${user.username} (${user.id})`,
        impactWarning: 'Restores user account status to ACTIVE.',
        onConfirm: async (reason) => {
          await apiFetch(`/api/admin/users/${user.id}/unban`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
          })
          setStatusMessage(`User "${user.username}" reactivated to active status.`)
          fetchUsers()
          if (selectedUserDetail) inspectUser(user.id)
        },
        onClose: () => setConfirmModalConfig(null),
      })
    } else if (action === 'role') {
      setConfirmModalConfig({
        title: `Change Administrative Role: ${user.username}`,
        actionLabel: 'Update Role',
        intent: 'warning',
        roleSelection: true,
        currentRole: user.role,
        targetDescription: `User ${user.username} (Current: ${user.role})`,
        impactWarning:
          'Administrative privilege grants or revokes access to the Command Center and sensitive APIs.',
        onConfirm: async (reason, newRole) => {
          await apiFetch(`/api/admin/users/${user.id}/role`, {
            method: 'POST',
            body: JSON.stringify({ role: newRole, reason }),
          })
          setStatusMessage(`User "${user.username}" role updated to ${newRole}.`)
          fetchUsers()
          if (selectedUserDetail) inspectUser(user.id)
        },
        onClose: () => setConfirmModalConfig(null),
      })
    } else if (action === 'reset_coins') {
      const topUp = user.balances.coins < 1000 ? 1000 - user.balances.coins : 0
      setConfirmModalConfig({
        title: `Reset Coins Allowance: ${user.username}`,
        actionLabel:
          topUp > 0 ? `Top Up +${topUp.toLocaleString()} COINS` : 'Run Allowance Check (No Change)',
        intent: 'primary',
        targetDescription: `User ${user.username} (${user.id}) — Current balance: ${user.balances.coins.toLocaleString()} COINS`,
        impactWarning:
          topUp > 0
            ? `Will credit +${topUp.toLocaleString()} COINS so ${user.username} reaches exactly 1,000 COINS. Users at 1,000+ COINS are never reduced.`
            : `${user.username} already has ${user.balances.coins.toLocaleString()} COINS (>= 1,000). Their balance will remain untouched, and the check will be audit-logged.`,
        initialReason: 'Manual single-user 1,000 COINS allowance reset',
        onConfirm: async (reason) => {
          const idempotencyKey = `ui_reset_coins_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
          const res = await apiFetch<{
            previousCoins: number
            topUp: number
            newCoins: number
            toppedUp: boolean
          }>('/api/admin/wallet/reset-coins', {
            method: 'POST',
            body: JSON.stringify({ targetUserId: user.id, reason, idempotencyKey }),
          })
          setStatusMessage(
            res.toppedUp
              ? `Reset "${user.username}": +${res.topUp.toLocaleString()} COINS (${res.previousCoins.toLocaleString()} -> ${res.newCoins.toLocaleString()} COINS).`
              : `"${user.username}" already had ${res.newCoins.toLocaleString()} COINS (>= 1,000); balance left untouched.`,
          )
          fetchUsers()
          if (selectedUserDetail) inspectUser(user.id)
          if (activeTab === 'ledger') fetchLedger()
        },
        onClose: () => setConfirmModalConfig(null),
      })
    }
  }

  function triggerReverseLedger(entry: LedgerItem) {
    setConfirmModalConfig({
      title: `Reverse Ledger Entry: ${entry.id}`,
      actionLabel: 'Issue Compensating Reversal',
      intent: 'danger',
      targetDescription: `Entry ${entry.id} | User: ${entry.userId} | Amount: ${entry.amount} ${entry.currency}`,
      impactWarning: `This will insert a new compensating ledger entry of ${-entry.amount} ${entry.currency} into the append-only ledger.`,
      onConfirm: async (reason) => {
        const idempotencyKey = `ui_rev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
        await apiFetch('/api/admin/wallet/reverse', {
          method: 'POST',
          body: JSON.stringify({ originalLedgerId: entry.id, reason, idempotencyKey }),
        })
        setStatusMessage(`Ledger entry [${entry.id}] reversed successfully.`)
        fetchLedger()
      },
      onClose: () => setConfirmModalConfig(null),
    })
  }

  async function handleGrantCurrency(userId: string, amount: number, reason: string) {
    const idempotencyKey = `ui_grant_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
    await apiFetch('/api/admin/wallet/grant-coins', {
      method: 'POST',
      body: JSON.stringify({ targetUserId: userId, amount, reason, idempotencyKey }),
    })
    setStatusMessage(`Successfully granted ${amount} COINS to user ${userId}.`)
    fetchUsers()
    if (selectedUserDetail) inspectUser(userId)
    if (activeTab === 'ledger') fetchLedger()
  }

  return {
    hasPerm,
    isLoading,
    userQuery,
    setUserQuery,
    userStatusFilter,
    setUserStatusFilter,
    userRoleFilter,
    setUserRoleFilter,
    userPage,
    userTotal,
    usersList,
    fetchUsers,
    startTestFunding,
    inspectUser,
    triggerUserAction,
    matchGameFilter,
    setMatchGameFilter,
    matchStatusFilter,
    setMatchStatusFilter,
    matchCurrencyFilter,
    setMatchCurrencyFilter,
    matchIdQuery,
    setMatchIdQuery,
    matchPage,
    matchTotal,
    matchesList,
    fetchMatches,
    inspectMatch,
    ledgerUserIdQuery,
    setLedgerUserIdQuery,
    ledgerPage,
    ledgerTotal,
    ledgerList,
    fetchLedger,
    triggerReverseLedger,
    auditActionFilter,
    setAuditActionFilter,
    auditTargetTypeFilter,
    setAuditTargetTypeFilter,
    auditTargetIdQuery,
    setAuditTargetIdQuery,
    auditAdminIdQuery,
    setAuditAdminIdQuery,
    auditPage,
    auditTotal,
    auditList,
    setViewingAuditJson,
    fetchAudit,
    setStatusMessage,
    setErrorMessage,
    compMetrics,
    compTemplates,
    createTemplateModalOpen,
    setCreateTemplateModalOpen,
    editingTemplate,
    setEditingTemplate,
    compInstances,
    compInstancePage,
    compInstanceTotal,
    compStatusFilter,
    setCompStatusFilter,
    compGameFilter,
    setCompGameFilter,
    selectedCompInstanceDetail,
    setSelectedCompInstanceDetail,
    cancelCompInstanceId,
    setCancelCompInstanceId,
    voidCompInstanceId,
    setVoidCompInstanceId,
    sandboxSummary,
    sandboxLedger,
    sandboxLedgerPage,
    sandboxLedgerTotal,
    sandboxLedgerAccountFilter,
    setSandboxLedgerAccountFilter,
    sandboxLedgerEventFilter,
    setSandboxLedgerEventFilter,
    grantSandboxFundsOpen,
    setGrantSandboxFundsOpen,
    grantTestFundsOpen,
    setGrantTestFundsOpen,
    grantTestFundsUser,
    setGrantTestFundsUser,
    fundingGrants,
    fundingQuery,
    setFundingQuery,
    gameEligibility,
    operationsData,
    liveData,
    liveLoading,
    selectedUserDetail,
    setSelectedUserDetail,
    selectedMatchDetail,
    setSelectedMatchDetail,
    viewingAuditJson,
    confirmModalConfig,
    grantModalUser,
    setGrantModalUser,
    fetchFundingGrants,
    fetchCompInstances,
    inspectCompInstance,
    fetchSandboxLedger,
    fetchOperations,
    fetchLive,
    handleCreateTemplate,
    handleEditTemplate,
    handleToggleTemplate,
    handleCancelCompetition,
    handleVoidCompetition,
    handleGrantSandboxFunds,
    analytics,
    handleGrantCurrency,
    errorMessage,
    statusMessage,
  }
}

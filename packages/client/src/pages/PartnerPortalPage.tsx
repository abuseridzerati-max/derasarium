import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getGameTitle,
  type PartnerDashboardResponse,
  type PartnerLedgerPageResponse,
  type PartnerPlayersPageResponse,
} from '@derasarium/shared'
import Footer from '../components/Footer'
import Navbar from '../components/Navbar'
import { useAuth } from '../auth/AuthContext'
import { apiFetch, ApiError } from '../lib/api'
import { copyTextToClipboard } from '../lib/clipboard'
import { formatPartnerStatusLabel } from '../lib/partnerPresentation'
import './partner.css'

type PartnerTab = 'players' | 'ledger'

type PartnerPortalPageProps = {
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends?: () => void
  onNavigateWallet?: () => void
  onNavigatePolicy?: (path: string) => void
}

function formatGelMinor(minor: number): string {
  return `₾${(minor / 100).toFixed(2)}`
}

export default function PartnerPortalPage({
  onNavigateHome,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigatePolicy,
}: PartnerPortalPageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()

  const [dashboard, setDashboard] = useState<PartnerDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [accessDenied, setAccessDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<PartnerTab>('players')
  const [playersPage, setPlayersPage] = useState(1)
  const [playersData, setPlayersData] = useState<PartnerPlayersPageResponse | null>(null)
  const [playersLoading, setPlayersLoading] = useState(false)
  const [playersError, setPlayersError] = useState<string | null>(null)

  const [ledgerPage, setLedgerPage] = useState(1)
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState('')
  const [ledgerData, setLedgerData] = useState<PartnerLedgerPageResponse | null>(null)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [ledgerError, setLedgerError] = useState<string | null>(null)

  const [copiedTarget, setCopiedTarget] = useState<'url' | 'code' | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError(null)
    setAccessDenied(false)
    try {
      const res = await apiFetch<PartnerDashboardResponse>('/api/partner/dashboard')
      setDashboard(res)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAccessDenied(true)
      } else {
        setError(err instanceof ApiError ? err.message : t('partner.loadError'))
      }
    } finally {
      setLoading(false)
    }
  }, [t])

  const loadPlayers = useCallback(async (page: number) => {
    setPlayersLoading(true)
    setPlayersError(null)
    try {
      const res = await apiFetch<PartnerPlayersPageResponse>(`/api/partner/players?page=${page}&limit=20`)
      setPlayersData(res)
    } catch (err) {
      setPlayersError(err instanceof ApiError ? err.message : t('partner.playersLoadError'))
    } finally {
      setPlayersLoading(false)
    }
  }, [t])

  const loadLedger = useCallback(async (page: number, status: string) => {
    setLedgerLoading(true)
    setLedgerError(null)
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' })
      if (status) params.set('status', status)
      const res = await apiFetch<PartnerLedgerPageResponse>(`/api/partner/ledger?${params.toString()}`)
      setLedgerData(res)
    } catch (err) {
      setLedgerError(err instanceof ApiError ? err.message : t('partner.ledgerLoadError'))
    } finally {
      setLedgerLoading(false)
    }
  }, [t])

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    void loadDashboard()
  }, [user, loadDashboard])

  useEffect(() => {
    if (!dashboard) return
    void loadPlayers(playersPage)
  }, [dashboard, playersPage, loadPlayers])

  useEffect(() => {
    if (!dashboard) return
    void loadLedger(ledgerPage, ledgerStatusFilter)
  }, [dashboard, ledgerPage, ledgerStatusFilter, loadLedger])

  async function handleCopy(text: string, target: 'url' | 'code') {
    setCopyError(null)
    try {
      const ok = await copyTextToClipboard(text)
      if (!ok) {
        setCopyError(t('partner.copyFailed'))
        return
      }
      setCopiedTarget(target)
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev))
      }, 2000)
    } catch {
      setCopyError(t('partner.copyFailed'))
    }
  }

  return (
    <div className="ac-shell">
      <Navbar
        activePage="profile"
        onNavigateHome={onNavigateHome}
        onNavigateProfile={onNavigateProfile}
        onNavigateFriends={onNavigateFriends}
        onNavigateWallet={onNavigateWallet}
      />

      <main className="ac-main">
        {!user ? (
          <div className="ac-panel" style={{ maxWidth: 560, margin: 'var(--space-6) auto' }}>
            <h1 style={{ margin: '0 0 var(--space-2)' }}>{t('partner.title')}</h1>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)' }}>
              {t('partner.signInRequired')}
            </p>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateHome}>
              {t('partner.backToHome')}
            </button>
          </div>
        ) : loading ? (
          <div className="ac-panel" style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
            <p className="ac-text-muted" style={{ margin: 0 }}>{t('partner.loading')}</p>
          </div>
        ) : accessDenied ? (
          <div className="ac-panel" style={{ maxWidth: 600, margin: 'var(--space-6) auto' }}>
            <h1 style={{ margin: '0 0 var(--space-2)' }}>{t('partner.accessRestrictedTitle')}</h1>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)' }}>
              {t('partner.accessRestrictedBody')}
            </p>
            <button type="button" className="ac-btn ac-btn--primary" onClick={onNavigateHome}>
              {t('partner.backToHome')}
            </button>
          </div>
        ) : error || !dashboard ? (
          <div className="ac-panel" style={{ maxWidth: 600, margin: 'var(--space-6) auto' }}>
            <h1 style={{ margin: '0 0 var(--space-2)' }}>{t('partner.title')}</h1>
            <p className="ac-field-error" role="alert">{error ?? t('partner.loadError')}</p>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={() => void loadDashboard()}>
              {t('partner.retry')}
            </button>
          </div>
        ) : (
          <div className="ac-partner-page">
            <header className="ac-partner-header">
              <div>
                <div className="ac-partner-eyebrow">
                  {t('partner.rateBadge', { pct: (dashboard.partner.commissionRateBps / 100).toFixed(2) })}
                </div>
                <h1 className="ac-partner-title">{t('partner.title')}</h1>
                <p className="ac-partner-subtitle">{t('partner.subtitle')}</p>
              </div>
              <button type="button" className="ac-btn ac-btn--ghost" onClick={() => void loadDashboard()}>
                {t('partner.refresh')}
              </button>
            </header>

            {/* Shareable Referral Link & Promo Code */}
            <section className="ac-partner-share-grid" aria-label={t('partner.shareSectionLabel')}>
              <div className="ac-partner-copy-card">
                <span className="ac-partner-copy-card__label">{t('partner.shareLinkLabel')}</span>
                <div className="ac-partner-copy-row">
                  <code className="ac-partner-code-box" title={dashboard.partner.shareUrl}>
                    {dashboard.partner.shareUrl}
                  </code>
                  <button
                    type="button"
                    className="ac-btn ac-btn--primary ac-btn--sm"
                    onClick={() => void handleCopy(dashboard.partner.shareUrl, 'url')}
                  >
                    {copiedTarget === 'url' ? t('partner.copied') : t('partner.copyLink')}
                  </button>
                </div>
              </div>

              <div className="ac-partner-copy-card">
                <span className="ac-partner-copy-card__label">{t('partner.promoCodeLabel')}</span>
                <div className="ac-partner-copy-row">
                  <code className="ac-partner-code-box ac-partner-code-box--gold">
                    {dashboard.partner.promoCode}
                  </code>
                  <button
                    type="button"
                    className="ac-btn ac-btn--ghost ac-btn--sm"
                    onClick={() => void handleCopy(dashboard.partner.promoCode, 'code')}
                  >
                    {copiedTarget === 'code' ? t('partner.copied') : t('partner.copyCode')}
                  </button>
                </div>
              </div>
            </section>

            {copyError && (
              <div className="ac-partner-inline-error" role="alert">
                <span>{copyError}</span>
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost ac-btn--sm"
                  onClick={() => setCopyError(null)}
                >
                  {t('common.close')}
                </button>
              </div>
            )}

            {/* Headline KPI Cards */}
            <section className="ac-partner-kpi-grid" aria-label={t('partner.kpiSectionLabel')}>
              <div className="ac-partner-kpi ac-partner-kpi--emerald">
                <span className="ac-partner-kpi__label">{t('partner.kpiAccruing')}</span>
                <span className="ac-partner-kpi__value ac-partner-kpi__value--emerald">
                  {formatGelMinor(dashboard.kpis.currentMonthAccruingMinor)}
                </span>
                <span className="ac-partner-kpi__hint">{t('partner.kpiAccruingHint')}</span>
              </div>

              <div className="ac-partner-kpi ac-partner-kpi--gold">
                <span className="ac-partner-kpi__label">{t('partner.kpiPendingAudit')}</span>
                <span className="ac-partner-kpi__value ac-partner-kpi__value--gold">
                  {formatGelMinor(dashboard.kpis.pendingAuditNet10Minor)}
                </span>
                <span className="ac-partner-kpi__hint">{t('partner.kpiPendingAuditHint')}</span>
              </div>

              <div className="ac-partner-kpi">
                <span className="ac-partner-kpi__label">{t('partner.kpiReadyPaid')}</span>
                <span className="ac-partner-kpi__value">
                  {formatGelMinor(dashboard.kpis.readyForPayoutMinor)} / {formatGelMinor(dashboard.kpis.totalPaidOutMinor)}
                </span>
                <span className="ac-partner-kpi__hint">{t('partner.kpiReadyPaidHint')}</span>
              </div>

              <div className="ac-partner-kpi">
                <span className="ac-partner-kpi__label">{t('partner.kpiReferredPlayers')}</span>
                <span className="ac-partner-kpi__value">
                  {dashboard.funnel.referredSignups.toLocaleString('en')}
                </span>
                <span className="ac-partner-kpi__hint">
                  {t('partner.kpiReferredHint', {
                    depositors: dashboard.funnel.depositingPlayers,
                    active: dashboard.funnel.activeTournamentPlayers,
                  })}
                </span>
              </div>
            </section>

            {/* Conversion Funnel */}
            <section className="ac-partner-funnel-bar" aria-label={t('partner.funnelSectionLabel')}>
              <div className="ac-partner-funnel-item">
                <span className="ac-partner-funnel-item__label">{t('partner.funnelSignups')}</span>
                <span className="ac-partner-funnel-item__val">{dashboard.funnel.referredSignups.toLocaleString('en')}</span>
              </div>
              <div className="ac-partner-funnel-item">
                <span className="ac-partner-funnel-item__label">{t('partner.funnelDepositors')}</span>
                <span className="ac-partner-funnel-item__val">{dashboard.funnel.depositingPlayers.toLocaleString('en')}</span>
              </div>
              <div className="ac-partner-funnel-item">
                <span className="ac-partner-funnel-item__label">{t('partner.funnelActivePlayers')}</span>
                <span className="ac-partner-funnel-item__val">{dashboard.funnel.activeTournamentPlayers.toLocaleString('en')}</span>
              </div>
              <div className="ac-partner-funnel-item">
                <span className="ac-partner-funnel-item__label">{t('partner.funnelVolume')}</span>
                <span className="ac-partner-funnel-item__val">{formatGelMinor(dashboard.funnel.totalSettledEntryFeesMinor)}</span>
              </div>
              <div className="ac-partner-funnel-item">
                <span className="ac-partner-funnel-item__label">{t('partner.funnelGrossRake')}</span>
                <span className="ac-partner-funnel-item__val">{formatGelMinor(dashboard.funnel.totalGrossRakeMinor)}</span>
              </div>
            </section>

            {/* Monthly & Net-10 Payout Schedule */}
            <section className="ac-partner-section">
              <div className="ac-partner-section__head">
                <div>
                  <h2 className="ac-partner-section__title">{t('partner.statementsTitle')}</h2>
                  <p className="ac-partner-section__note">{t('partner.statementsNote')}</p>
                </div>
              </div>
              <div className="ac-partner-table-wrap">
                <table className="ac-partner-table">
                  <thead>
                    <tr>
                      <th>{t('partner.colMonth')}</th>
                      <th>{t('partner.colSettledVolume')}</th>
                      <th>{t('partner.colGrossRake')}</th>
                      <th>{t('partner.colCommission')}</th>
                      <th>{t('partner.colVoided')}</th>
                      <th>{t('partner.colNetPayable')}</th>
                      <th>{t('partner.colAuditEnds')}</th>
                      <th>{t('partner.colStatus')}</th>
                      <th>{t('partner.colPayoutRef')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.statements.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '24px' }}>
                          {t('partner.statementsEmpty')}
                        </td>
                      </tr>
                    ) : (
                      dashboard.statements.map((stmt) => (
                        <tr key={stmt.id}>
                          <td className="ac-partner-mono">{stmt.periodMonth}</td>
                          <td className="ac-partner-mono">{formatGelMinor(stmt.settledEntryFeesMinor)}</td>
                          <td className="ac-partner-mono">{formatGelMinor(stmt.grossRakeMinor)}</td>
                          <td className="ac-partner-mono">{formatGelMinor(stmt.accruedCommissionMinor)}</td>
                          <td className="ac-partner-mono">{formatGelMinor(stmt.voidedCommissionMinor)}</td>
                          <td className="ac-partner-mono" style={{ color: '#34d399', fontWeight: 700 }}>
                            {formatGelMinor(stmt.netPayableMinor)}
                          </td>
                          <td className="ac-partner-mono">
                            {new Date(stmt.auditEndsAt).toISOString().slice(0, 10)} UTC
                          </td>
                          <td>
                            <span className={`ac-partner-badge ac-partner-badge--${stmt.status}`}>
                              {t(`partner.statuses.${stmt.status}`, {
                                defaultValue: formatPartnerStatusLabel(stmt.status),
                              })}
                            </span>
                          </td>
                          <td className="ac-partner-mono">
                            {stmt.payoutReference ?? '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Tabs: Attached Players (Anonymized) & Live Commission Feed */}
            <section className="ac-partner-section">
              <div className="ac-partner-tabs" role="tablist" aria-label={t('partner.activityTabsLabel')}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'players'}
                  className={`ac-partner-tab ${activeTab === 'players' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('players')}
                >
                  {t('partner.tabPlayers')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'ledger'}
                  className={`ac-partner-tab ${activeTab === 'ledger' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('ledger')}
                >
                  {t('partner.tabLedger')}
                </button>
              </div>

              {activeTab === 'players' ? (
                <>
                  <p className="ac-partner-section__note" style={{ margin: 0 }}>
                    {t('partner.privacyNotice')}
                  </p>
                  {playersError && (
                    <div className="ac-partner-inline-error" role="alert">
                      <span>{playersError}</span>
                      <button
                        type="button"
                        className="ac-btn ac-btn--ghost ac-btn--sm"
                        onClick={() => void loadPlayers(playersPage)}
                      >
                        {t('partner.retry')}
                      </button>
                    </div>
                  )}
                  <div className="ac-partner-table-wrap">
                    <table className="ac-partner-table">
                      <thead>
                        <tr>
                          <th>{t('partner.colPlayerHandle')}</th>
                          <th>{t('partner.colPlayerRef')}</th>
                          <th>{t('partner.colJoinedAt')}</th>
                          <th>{t('partner.colTournaments')}</th>
                          <th>{t('partner.colEntryFees')}</th>
                          <th>{t('partner.colCommission')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {playersLoading ? (
                          <tr>
                            <td colSpan={6} style={{ textAlign: 'center', padding: '24px' }}>
                              {t('partner.loading')}
                            </td>
                          </tr>
                        ) : !playersData || playersData.players.length === 0 ? (
                          <tr>
                            <td colSpan={6} style={{ textAlign: 'center', padding: '24px' }}>
                              {t('partner.playersEmpty')}
                            </td>
                          </tr>
                        ) : (
                          playersData.players.map((p) => (
                            <tr key={p.playerRef}>
                              <td className="ac-partner-mono" style={{ color: '#f3f6fc', fontWeight: 600 }}>
                                {p.maskedHandle}
                              </td>
                              <td className="ac-partner-mono">{p.playerRef}</td>
                              <td className="ac-partner-mono">{new Date(p.joinedAt).toISOString().slice(0, 10)}</td>
                              <td className="ac-partner-mono">{p.tournamentsEntered}</td>
                              <td className="ac-partner-mono">{formatGelMinor(p.totalEntryFeesMinor)}</td>
                              <td className="ac-partner-mono" style={{ color: '#34d399', fontWeight: 700 }}>
                                {formatGelMinor(p.totalCommissionMinor)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {playersData && (
                    <div className="ac-partner-pagination">
                      <span>
                        {t('partner.paginationSummary', {
                          page: playersData.pagination.page,
                          total: playersData.pagination.total,
                        })}
                      </span>
                      <div className="ac-partner-pagination__btns">
                        <button
                          type="button"
                          className="ac-btn ac-btn--ghost ac-btn--sm"
                          disabled={playersPage <= 1 || playersLoading}
                          onClick={() => setPlayersPage((p) => Math.max(1, p - 1))}
                        >
                          {t('partner.prev')}
                        </button>
                        <button
                          type="button"
                          className="ac-btn ac-btn--ghost ac-btn--sm"
                          disabled={playersPage * playersData.pagination.limit >= playersData.pagination.total || playersLoading}
                          onClick={() => setPlayersPage((p) => p + 1)}
                        >
                          {t('partner.next')}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <p className="ac-partner-section__note" style={{ margin: 0 }}>
                      {t('partner.ledgerNote')}
                    </p>
                    <select
                      aria-label={t('partner.filterStatus')}
                      value={ledgerStatusFilter}
                      onChange={(e) => {
                        setLedgerStatusFilter(e.target.value)
                        setLedgerPage(1)
                      }}
                      className="ac-input"
                      style={{ width: 'auto', minWidth: 160 }}
                    >
                      <option value="">{t('partner.allStatuses')}</option>
                      <option value="ACCRUING">
                        {t('partner.statuses.ACCRUING', { defaultValue: formatPartnerStatusLabel('ACCRUING') })}
                      </option>
                      <option value="PENDING_AUDIT">
                        {t('partner.statuses.PENDING_AUDIT', { defaultValue: formatPartnerStatusLabel('PENDING_AUDIT') })}
                      </option>
                      <option value="VOIDED">
                        {t('partner.statuses.VOIDED', { defaultValue: formatPartnerStatusLabel('VOIDED') })}
                      </option>
                      <option value="PAID">
                        {t('partner.statuses.PAID', { defaultValue: formatPartnerStatusLabel('PAID') })}
                      </option>
                    </select>
                  </div>
                  {ledgerError && (
                    <div className="ac-partner-inline-error" role="alert">
                      <span>{ledgerError}</span>
                      <button
                        type="button"
                        className="ac-btn ac-btn--ghost ac-btn--sm"
                        onClick={() => void loadLedger(ledgerPage, ledgerStatusFilter)}
                      >
                        {t('partner.retry')}
                      </button>
                    </div>
                  )}
                  <div className="ac-partner-table-wrap">
                    <table className="ac-partner-table">
                      <thead>
                        <tr>
                          <th>{t('partner.colSettledAt')}</th>
                          <th>{t('partner.colTournament')}</th>
                          <th>{t('partner.colPlayerHandle')}</th>
                          <th>{t('partner.colEntryFee')}</th>
                          <th>{t('partner.colCommission')}</th>
                          <th>{t('partner.colMonth')}</th>
                          <th>{t('partner.colStatus')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerLoading ? (
                          <tr>
                            <td colSpan={7} style={{ textAlign: 'center', padding: '24px' }}>
                              {t('partner.loading')}
                            </td>
                          </tr>
                        ) : !ledgerData || ledgerData.entries.length === 0 ? (
                          <tr>
                            <td colSpan={7} style={{ textAlign: 'center', padding: '24px' }}>
                              {t('partner.ledgerEmpty')}
                            </td>
                          </tr>
                        ) : (
                          ledgerData.entries.map((entry) => (
                            <tr key={entry.id}>
                              <td className="ac-partner-mono">
                                {new Date(entry.settledAt).toISOString().replace('T', ' ').slice(0, 16)} UTC
                              </td>
                              <td>
                                <div style={{ color: '#f3f6fc', fontWeight: 600 }}>{entry.tournamentTitle}</div>
                                <div className="ac-partner-mono" style={{ fontSize: 'var(--font-size-xs)', color: '#8b9bb4' }}>{getGameTitle(entry.gameId)}</div>
                              </td>
                              <td className="ac-partner-mono">{entry.playerMaskedHandle}</td>
                              <td className="ac-partner-mono">{formatGelMinor(entry.entryFeeMinor)}</td>
                              <td className="ac-partner-mono" style={{ color: entry.status === 'VOIDED' ? '#fca5a5' : '#34d399', fontWeight: 700 }}>
                                {formatGelMinor(entry.commissionMinor)}
                              </td>
                              <td className="ac-partner-mono">{entry.periodMonth}</td>
                              <td>
                                <span className={`ac-partner-badge ac-partner-badge--${entry.status}`}>
                                  {t(`partner.statuses.${entry.status}`, {
                                    defaultValue: formatPartnerStatusLabel(entry.status),
                                  })}
                                </span>
                                {entry.voidReason && (
                                  <div style={{ fontSize: 'var(--font-size-xs)', color: '#fca5a5', marginTop: 4 }}>
                                    {entry.voidReason}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {ledgerData && (
                    <div className="ac-partner-pagination">
                      <span>
                        {t('partner.paginationSummary', {
                          page: ledgerData.pagination.page,
                          total: ledgerData.pagination.total,
                        })}
                      </span>
                      <div className="ac-partner-pagination__btns">
                        <button
                          type="button"
                          className="ac-btn ac-btn--ghost ac-btn--sm"
                          disabled={ledgerPage <= 1 || ledgerLoading}
                          onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                        >
                          {t('partner.prev')}
                        </button>
                        <button
                          type="button"
                          className="ac-btn ac-btn--ghost ac-btn--sm"
                          disabled={ledgerPage * ledgerData.pagination.limit >= ledgerData.pagination.total || ledgerLoading}
                          onClick={() => setLedgerPage((p) => p + 1)}
                        >
                          {t('partner.next')}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>

      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import {
  DECISION_RULE_THRESHOLDS,
  formatMondayReviewMarkdown,
  type AdminAnalyticsResponse,
  type AnalyticsCohortMode,
  type AnalyticsGameRow,
  type AnalyticsTimeRange,
  type DecisionRuleStatus,
} from '@derasarium/shared'
import ActivityReportView from './ActivityReportView'
import { copyTextToClipboard } from '../lib/clipboard'

const RANGE_OPTIONS: Array<{ id: AnalyticsTimeRange; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'since_launch', label: 'Since Launch' },
]

const COHORT_OPTIONS: Array<{ id: AnalyticsCohortMode; label: string }> = [
  { id: 'first_game', label: 'First-Game Cohort' },
  { id: 'per_game_active', label: 'Per-Game Active Cohort' },
]

function formatPct(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`
}

function formatRatio(value: number | null): string {
  return value === null ? '—' : value.toFixed(2)
}

function statusBadgeLabel(status: DecisionRuleStatus): string {
  switch (status) {
    case 'PASS':
      return 'PASS — MARCH 1 BAR MET'
    case 'MISS':
      return 'MISS — BELOW MARCH 1 BAR'
    case 'IN_PROGRESS':
      return 'IN PROGRESS — AWAITING COHORT MATURITY'
    case 'INSUFFICIENT_DATA':
    default:
      return 'INSUFFICIENT DATA'
  }
}

function rowThresholdBadge(row: AnalyticsGameRow): { label: string; tone: 'pass' | 'progress' | 'miss' | 'muted' } {
  const hasActivity =
    row.firstGameUsers > 0 || row.activeMatchUsers > 0 || row.completedMatches > 0 || row.attributedSignups > 0
  if (!hasActivity) {
    return { label: 'No data', tone: 'muted' }
  }
  const d1Ok = row.d1RetentionPct !== null && row.d1RetentionPct > DECISION_RULE_THRESHOLDS.d1RetentionPct
  const d7Ok = row.d7RetentionPct !== null && row.d7RetentionPct > DECISION_RULE_THRESHOLDS.d7RetentionPct
  const rematchOk = row.rematchRatePct !== null && row.rematchRatePct > DECISION_RULE_THRESHOLDS.rematchRatePct
  const passed = Number(d1Ok) + Number(d7Ok) + Number(rematchOk)
  const mature = row.d1RetentionPct !== null && row.d7RetentionPct !== null && row.rematchRatePct !== null

  if (d1Ok && d7Ok && rematchOk) {
    return { label: '3/3 PASS', tone: 'pass' }
  }
  if (!mature) {
    return { label: `${passed}/3 maturing`, tone: 'progress' }
  }
  return { label: `${passed}/3 MISS`, tone: 'miss' }
}

export default function AdminAnalyticsView({
  data,
  range,
  loading,
  onRangeChange,
  onRefresh,
}: {
  data: AdminAnalyticsResponse | null
  range: AnalyticsTimeRange
  loading: boolean
  onRangeChange: (range: AnalyticsTimeRange) => void
  onRefresh: () => void
}) {
  const [cohortMode, setCohortMode] = useState<AnalyticsCohortMode>('first_game')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  async function handleCopyMondayMarkdown() {
    if (!data) return
    const markdown = formatMondayReviewMarkdown(data, cohortMode)
    const ok = await copyTextToClipboard(markdown)
    setCopyState(ok ? 'copied' : 'failed')
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 2800)
  }

  const rows = data
    ? cohortMode === 'first_game'
      ? data.firstGameCohort
      : data.perGameActiveCohort
    : []
  const rule = data
    ? cohortMode === 'first_game'
      ? data.decisionRule.firstGame
      : data.decisionRule.perGameActive
    : null
  const topGameId = rule?.topGame?.gameId ?? null

  return (
    <section className="admin-analytics-root" aria-label="Per-game funnel analytics and Monday weekly review">
      <div className="admin-analytics-header">
        <div>
          <h2 className="admin-analytics-title">Game activity and retention</h2>
          <p className="admin-analytics-subtitle">
            Select a date range for account cohorts. Live activity uses the current server session.
          </p>
        </div>

        <div className="admin-analytics-controls">
          <div className="admin-analytics-segmented" role="group" aria-label="Analytics time range">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`admin-analytics-seg-btn${range === opt.id ? ' is-active' : ''}`}
                aria-pressed={range === opt.id}
                onClick={() => onRangeChange(opt.id)}
                disabled={loading}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="admin-analytics-segmented" role="group" aria-label="Retention cohort attribution mode">
            {COHORT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`admin-analytics-seg-btn${cohortMode === opt.id ? ' is-active' : ''}`}
                aria-pressed={cohortMode === opt.id}
                onClick={() => setCohortMode(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="admin-analytics-copy-btn"
            onClick={() => void handleCopyMondayMarkdown()}
            disabled={!data || loading}
          >
            {copyState === 'copied'
              ? 'Copied Monday Review!'
              : copyState === 'failed'
                ? 'Copy Failed — Retry'
                : 'Copy Monday Review Markdown'}
          </button>

          <button
            type="button"
            className="admin-analytics-refresh-btn"
            onClick={onRefresh}
            disabled={loading}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
      </div>

      {!data && loading && (
        <div className="admin-analytics-empty">Loading indexed funnel analytics...</div>
      )}

      {data && rule && (
        <>
          {/* March 1 Decision Rule Indicator Banner */}
          <div className={`admin-analytics-rule-card admin-analytics-rule-card--${rule.status.toLowerCase()}`}>
            <div className="admin-analytics-rule-top">
              <div className="admin-analytics-rule-heading">
                <span className={`admin-analytics-status-pill admin-analytics-status-pill--${rule.status.toLowerCase()}`}>
                  {statusBadgeLabel(rule.status)}
                </span>
                <span className="admin-analytics-rule-date">
                  Jan 10 → Mar 1, 2027 Decision Rule · Top Game:{' '}
                  <strong>{rule.topGame ? rule.topGame.title : 'None yet'}</strong>
                </span>
              </div>
              <span className="admin-analytics-mono admin-analytics-timestamp">
                Generated {new Date(data.generatedAt).toLocaleString()} ({data.spanDays}d window)
              </span>
            </div>

            <p className="admin-analytics-rule-summary">{rule.summary}</p>

            <div className="admin-analytics-thresholds">
              <div className={`admin-analytics-criterion${rule.criteria.d1Passed ? ' is-pass' : ''}`}>
                <span className="admin-analytics-criterion__label">D1 Retention</span>
                <span className="admin-analytics-criterion__value admin-analytics-mono">
                  {formatPct(rule.topGame?.d1RetentionPct ?? null)}
                </span>
                <span className="admin-analytics-criterion__target admin-analytics-mono">
                  Target &gt;{DECISION_RULE_THRESHOLDS.d1RetentionPct}% · n={rule.topGame?.d1MatureUsers ?? 0}
                </span>
              </div>

              <div className={`admin-analytics-criterion${rule.criteria.d7Passed ? ' is-pass' : ''}`}>
                <span className="admin-analytics-criterion__label">D7 Retention</span>
                <span className="admin-analytics-criterion__value admin-analytics-mono">
                  {formatPct(rule.topGame?.d7RetentionPct ?? null)}
                </span>
                <span className="admin-analytics-criterion__target admin-analytics-mono">
                  Target &gt;{DECISION_RULE_THRESHOLDS.d7RetentionPct}% · n={rule.topGame?.d7MatureUsers ?? 0}
                </span>
              </div>

              <div className={`admin-analytics-criterion${rule.criteria.rematchPassed ? ' is-pass' : ''}`}>
                <span className="admin-analytics-criterion__label">Rematch Rate</span>
                <span className="admin-analytics-criterion__value admin-analytics-mono">
                  {formatPct(rule.topGame?.rematchRatePct ?? null)}
                </span>
                <span className="admin-analytics-criterion__target admin-analytics-mono">
                  Target &gt;{DECISION_RULE_THRESHOLDS.rematchRatePct}% · {rule.topGame?.rematchUsers ?? 0}/{rule.topGame?.activeMatchUsers ?? 0}
                </span>
              </div>
            </div>
          </div>

          {/* Platform Overview KPI Strip */}
          <div className="admin-analytics-kpi-grid">
            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">Signups</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">{data.overview.totalSignups}</span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.activeMatchUsers} active players
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">OTP Verification</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatPct(data.overview.otpVerificationPct)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.otpVerifiedUsers}/{data.overview.totalSignups} verified
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">1st-Match Conversion</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatPct(data.overview.firstMatchConversionPct)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.firstMatchUsers} completed 1st match
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">Rematch Rate</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatPct(data.overview.rematchRatePct)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.rematchUsers}/{data.overview.activeMatchUsers} players · {data.overview.rematchCompletedCount} rematches
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">D1 Retention</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatPct(data.overview.d1RetentionPct)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.d1RetainedUsers}/{data.overview.d1MatureUsers} mature
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">D7 Retention</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatPct(data.overview.d7RetentionPct)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.d7RetainedUsers}/{data.overview.d7MatureUsers} mature
              </span>
            </div>

            <div className="admin-analytics-kpi">
              <span className="admin-analytics-kpi__label">Matches / User / Wk</span>
              <span className="admin-analytics-kpi__value admin-analytics-mono">
                {formatRatio(data.overview.matchesPerUserPerWeek)}
              </span>
              <span className="admin-analytics-kpi__sub admin-analytics-mono">
                {data.overview.completedMatches} completions
              </span>
            </div>
          </div>

          {data.activity && <ActivityReportView activity={data.activity} />}

          {/* Per-Game Comparison Table */}
          <div className="admin-analytics-table-card">
            <div className="admin-analytics-table-head">
              <div>
                <h3 className="admin-analytics-table-title">
                  Per-Game Comparison ({cohortMode === 'first_game' ? 'First-Game Cohort' : 'Per-Game Active Cohort'})
                </h3>
                <p className="admin-analytics-legend admin-analytics-mono">{data.cohortDefinitions.legend}</p>
              </div>
              <span className="admin-analytics-mono admin-analytics-catalog-badge">
                {rows.length} Certified Games
              </span>
            </div>

            <div className="admin-live-table-wrap">
              <table className="admin-analytics-table">
                <thead>
                  <tr>
                    <th>Game</th>
                    <th className="is-num">First-Game / Signups</th>
                    <th className="is-num">OTP %</th>
                    <th className="is-num">1st-Match %</th>
                    <th className="is-num">Rematch %</th>
                    <th className="is-num">D1 % (returned / eligible)</th>
                    <th className="is-num">D7 % (returned / eligible)</th>
                    <th className="is-num">Matches / User / Wk</th>
                    <th>March 1 Bar</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isTop = topGameId === row.gameId
                    const badge = rowThresholdBadge(row)
                    const d1Pass =
                      row.d1RetentionPct !== null &&
                      row.d1RetentionPct > DECISION_RULE_THRESHOLDS.d1RetentionPct
                    const d7Pass =
                      row.d7RetentionPct !== null &&
                      row.d7RetentionPct > DECISION_RULE_THRESHOLDS.d7RetentionPct
                    const rematchPass =
                      row.rematchRatePct !== null &&
                      row.rematchRatePct > DECISION_RULE_THRESHOLDS.rematchRatePct

                    return (
                      <tr key={row.gameId} className={isTop ? 'is-top-game' : undefined}>
                        <td>
                          <div className="admin-analytics-game-cell">
                            <span className="admin-analytics-game-name">
                              {row.title}
                              {isTop && <span className="admin-analytics-top-tag">TOP</span>}
                            </span>
                            <span className="admin-analytics-game-genre">{row.genre}</span>
                          </div>
                        </td>
                        <td className="is-num admin-analytics-mono">
                          {row.firstGameUsers}
                          <span className="admin-analytics-sub"> ({row.attributedSignups})</span>
                        </td>
                        <td className="is-num admin-analytics-mono">{formatPct(row.otpVerificationPct)}</td>
                        <td className="is-num admin-analytics-mono">{formatPct(row.firstMatchConversionPct)}</td>
                        <td className={`is-num admin-analytics-mono${rematchPass ? ' is-metric-pass' : ''}`}>
                          {formatPct(row.rematchRatePct)}
                          <span className="admin-analytics-sub"> ({row.rematchUsers}/{row.activeMatchUsers})</span>
                        </td>
                        <td className={`is-num admin-analytics-mono${d1Pass ? ' is-metric-pass' : ''}`}>
                          {formatPct(row.d1RetentionPct)}
                          <span className="admin-analytics-sub"> ({row.d1RetainedUsers}/{row.d1MatureUsers})</span>
                        </td>
                        <td className={`is-num admin-analytics-mono${d7Pass ? ' is-metric-pass' : ''}`}>
                          {formatPct(row.d7RetentionPct)}
                          <span className="admin-analytics-sub"> ({row.d7RetainedUsers}/{row.d7MatureUsers})</span>
                        </td>
                        <td className="is-num admin-analytics-mono">{formatRatio(row.matchesPerUserPerWeek)}</td>
                        <td>
                          <span className={`admin-analytics-row-badge admin-analytics-row-badge--${badge.tone}`}>
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  )
}

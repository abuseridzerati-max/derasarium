import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type {
  AdminPartnerLedgerItem,
  AdminPartnerStatementItem,
  AdminPartnerSummaryItem,
  AdminPartnersOverviewResponse,
  PartnerStatus,
} from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'

type AdminPartnersViewProps = {
  canManage: boolean
  refreshNonce: number
  onStatus: (msg: string | null) => void
  onError: (msg: string | null) => void
}

function formatGelMinor(minor: number): string {
  return `₾${(minor / 100).toFixed(2)}`
}

export default function AdminPartnersView({
  canManage,
  refreshNonce,
  onStatus,
  onError,
}: AdminPartnersViewProps) {
  const [data, setData] = useState<AdminPartnersOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedPartnerFilter, setSelectedPartnerFilter] = useState('')
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState('')

  // Upsert Partner Form
  const [identifier, setIdentifier] = useState('')
  const [slug, setSlug] = useState('')
  const [promoCode, setPromoCode] = useState('')
  const [commissionRateBps, setCommissionRateBps] = useState('500')
  const [status, setStatus] = useState<PartnerStatus>('ACTIVE')
  const [reason, setReason] = useState('')
  const [savingPartner, setSavingPartner] = useState(false)

  // Void Ledger Modal
  const [voidTarget, setVoidTarget] = useState<AdminPartnerLedgerItem | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidSubmitting, setVoidSubmitting] = useState(false)

  // Mark Statement Paid Modal
  const [payTarget, setPayTarget] = useState<AdminPartnerStatementItem | null>(null)
  const [payoutReference, setPayoutReference] = useState('')
  const [payReason, setPayReason] = useState('')
  const [paySubmitting, setPaySubmitting] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (selectedPartnerFilter) params.set('partnerId', selectedPartnerFilter)
      if (ledgerStatusFilter) params.set('status', ledgerStatusFilter)
      const qs = params.toString()
      const res = await apiFetch<AdminPartnersOverviewResponse>(
        `/api/admin/partners${qs ? `?${qs}` : ''}`,
      )
      setData(res)
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to load partner overview.')
    } finally {
      setLoading(false)
    }
  }, [selectedPartnerFilter, ledgerStatusFilter, onError])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview, refreshNonce])

  function populateEditForm(p: AdminPartnerSummaryItem) {
    setIdentifier(p.username)
    setSlug(p.slug)
    setPromoCode(p.promoCode)
    setCommissionRateBps(String(p.commissionRateBps))
    setStatus(p.status)
    setReason(`Update partner profile for ${p.username}`)
  }

  async function handleSavePartner(e: FormEvent) {
    e.preventDefault()
    if (!canManage) return
    onStatus(null)
    onError(null)
    setSavingPartner(true)
    try {
      const res = await apiFetch<{ created: boolean; partner: { slug: string; promoCode: string } }>(
        '/api/admin/partners',
        {
          method: 'POST',
          body: JSON.stringify({
            identifier: identifier.trim(),
            slug: slug.trim(),
            promoCode: promoCode.trim(),
            commissionRateBps: Number(commissionRateBps),
            status,
            reason: reason.trim() || 'Admin partner profile update',
          }),
        },
      )
      onStatus(
        `${res.created ? 'Created' : 'Updated'} partner profile ?ref=${res.partner.slug} (${res.partner.promoCode}).`,
      )
      setIdentifier('')
      setSlug('')
      setPromoCode('')
      setCommissionRateBps('500')
      setStatus('ACTIVE')
      setReason('')
      await loadOverview()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to save partner profile.')
    } finally {
      setSavingPartner(false)
    }
  }

  async function handleConfirmVoid(e: FormEvent) {
    e.preventDefault()
    if (!voidTarget) return
    onStatus(null)
    onError(null)
    setVoidSubmitting(true)
    try {
      await apiFetch(`/api/admin/partners/ledger/${encodeURIComponent(voidTarget.id)}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason.trim() }),
      })
      onStatus(`Voided commission entry ${voidTarget.id} and recalculated ${voidTarget.periodMonth} statement.`)
      setVoidTarget(null)
      setVoidReason('')
      await loadOverview()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to void ledger entry.')
    } finally {
      setVoidSubmitting(false)
    }
  }

  async function handleConfirmMarkPaid(e: FormEvent) {
    e.preventDefault()
    if (!payTarget) return
    onStatus(null)
    onError(null)
    setPaySubmitting(true)
    try {
      await apiFetch(`/api/admin/partners/statements/${encodeURIComponent(payTarget.id)}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify({
          payoutReference: payoutReference.trim(),
          reason: payReason.trim() || undefined,
        }),
      })
      onStatus(
        `Marked ${payTarget.partnerSlug} (${payTarget.periodMonth}) statement PAID (${payoutReference.trim()}).`,
      )
      setPayTarget(null)
      setPayoutReference('')
      setPayReason('')
      await loadOverview()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Failed to mark statement paid.')
    } finally {
      setPaySubmitting(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, color: '#f3f6fc' }}>Partner Referrals &amp; Net-10 Commissions</h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#8b9bb4' }}>
            Manage 1:1 partner reps, review 5% settled paid entry commissions, void chargebacks during the Days 1-10 audit hold, and mark payouts PAID.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select
            aria-label="Filter by partner"
            value={selectedPartnerFilter}
            onChange={(e) => setSelectedPartnerFilter(e.target.value)}
            style={{ background: '#0e1420', border: '1px solid #222d42', color: '#f3f6fc', padding: '7px 10px', borderRadius: 6, fontSize: 12 }}
          >
            <option value="">All Partners</option>
            {(data?.partners ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.username} (?ref={p.slug})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter ledger by status"
            value={ledgerStatusFilter}
            onChange={(e) => setLedgerStatusFilter(e.target.value)}
            style={{ background: '#0e1420', border: '1px solid #222d42', color: '#f3f6fc', padding: '7px 10px', borderRadius: 6, fontSize: 12 }}
          >
            <option value="">All Ledger Statuses</option>
            <option value="ACCRUING">ACCRUING</option>
            <option value="PENDING_AUDIT">PENDING_AUDIT</option>
            <option value="VOIDED">VOIDED</option>
            <option value="PAID">PAID</option>
          </select>
        </div>
      </div>

      {/* Non-Blocking Head-to-Head >5 / 30d Informational Alerts */}
      {data && data.headToHeadAlerts.length > 0 && (
        <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.36)', borderRadius: 10, padding: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#fbbf24', marginBottom: 8 }}>
            Informational Head-to-Head Activity Notice (Non-Blocking · &gt;5 brackets in 30d)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#e2e8f0' }}>
            {data.headToHeadAlerts.map((alert) => (
              <div key={`${alert.partnerId}:${alert.playerUserId}`} style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                Partner <strong>{alert.partnerUsername}</strong> (?ref={alert.partnerSlug}) &harr; Referral{' '}
                <strong>{alert.playerUsername}</strong>: {alert.bracketMatchCount} completed brackets in last {alert.windowDays}d
                {' '}(last: {new Date(alert.lastMatchAt).toISOString().slice(0, 10)})
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create / Update Partner Rep Form */}
      {canManage && (
        <form
          onSubmit={handleSavePartner}
          style={{
            background: '#0e1420',
            border: '1px solid #222d42',
            borderRadius: 10,
            padding: 16,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 10,
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              User ID / Username / Email
            </label>
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="username or email"
              required
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontSize: 12 }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              URL Slug (?ref=)
            </label>
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="nika_geo"
              required
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontSize: 12, fontFamily: 'var(--font-mono, monospace)' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              Promo Code (UPPERCASE)
            </label>
            <input
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              placeholder="NIKA2026"
              required
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#fbbf24', padding: '8px 10px', borderRadius: 6, fontSize: 12, fontFamily: 'var(--font-mono, monospace)' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              Rate (bps, 500 = 5%)
            </label>
            <input
              type="number"
              min={0}
              max={5000}
              value={commissionRateBps}
              onChange={(e) => setCommissionRateBps(e.target.value)}
              required
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontSize: 12, fontFamily: 'var(--font-mono, monospace)' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PartnerStatus)}
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontSize: 12 }}
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, color: '#8b9bb4', marginBottom: 4 }}>
              Audit Reason
            </label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Onboard partner rep"
              required
              minLength={3}
              style={{ width: '100%', boxSizing: 'border-box', background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontSize: 12 }}
            />
          </div>
          <button
            type="submit"
            disabled={savingPartner}
            style={{
              background: '#10b981',
              color: '#04130d',
              border: 'none',
              borderRadius: 6,
              padding: '9px 14px',
              fontWeight: 700,
              fontSize: 12,
              cursor: savingPartner ? 'not-allowed' : 'pointer',
              opacity: savingPartner ? 0.6 : 1,
            }}
          >
            {savingPartner ? 'Saving...' : 'Create / Update Partner'}
          </button>
        </form>
      )}

      {/* Partner Directory & Cohort Volume */}
      <div style={{ background: '#0e1420', border: '1px solid #222d42', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #222d42', fontWeight: 700, fontSize: 14, color: '#f3f6fc' }}>
          Partner Reps &amp; Cohort Metrics ({data?.partners.length ?? 0})
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#0b1019', borderBottom: '1px solid #222d42', color: '#8b9bb4', textAlign: 'left' }}>
                <th style={{ padding: 10 }}>Partner</th>
                <th style={{ padding: 10 }}>Slug / Code</th>
                <th style={{ padding: 10 }}>Rate</th>
                <th style={{ padding: 10 }}>Status</th>
                <th style={{ padding: 10 }}>Signups / Dep / Active</th>
                <th style={{ padding: 10 }}>Settled Vol</th>
                <th style={{ padding: 10 }}>Payable / Paid</th>
                <th style={{ padding: 10, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ padding: 20, textAlign: 'center', color: '#8b9bb4' }}>Loading partner data...</td></tr>
              ) : !data || data.partners.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: 20, textAlign: 'center', color: '#8b9bb4' }}>No partner profiles configured yet.</td></tr>
              ) : (
                data.partners.map((p) => (
                  <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: 10 }}>
                      <div style={{ fontWeight: 700, color: '#f3f6fc' }}>{p.username}</div>
                      {p.email && <div style={{ fontSize: 12, color: '#8b9bb4' }}>{p.email}</div>}
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      <div style={{ color: '#34d399' }}>?ref={p.slug}</div>
                      <div style={{ color: '#fbbf24' }}>{p.promoCode}</div>
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      {(p.commissionRateBps / 100).toFixed(2)}%
                    </td>
                    <td style={{ padding: 10 }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          background: p.status === 'ACTIVE' ? 'rgba(16,185,129,0.16)' : 'rgba(239,68,68,0.16)',
                          color: p.status === 'ACTIVE' ? '#34d399' : '#fca5a5',
                        }}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      {p.referredSignups} / {p.depositingPlayers} / {p.activeTournamentPlayers}
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      {formatGelMinor(p.settledEntryFeesMinor)}
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      <span style={{ color: '#fbbf24' }}>{formatGelMinor(p.netPayableMinor)}</span>
                      {' / '}
                      <span style={{ color: '#34d399' }}>{formatGelMinor(p.paidOutMinor)}</span>
                    </td>
                    <td style={{ padding: 10, textAlign: 'right' }}>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => populateEditForm(p)}
                          style={{ background: '#151d2e', border: '1px solid #334361', color: '#f3f6fc', borderRadius: 4, padding: '4px 9px', fontSize: 12, cursor: 'pointer' }}
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly Net-10 Statements */}
      <div style={{ background: '#0e1420', border: '1px solid #222d42', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #222d42', fontWeight: 700, fontSize: 14, color: '#f3f6fc' }}>
          Monthly &amp; Net-10 Statements ({data?.statements.length ?? 0})
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#0b1019', borderBottom: '1px solid #222d42', color: '#8b9bb4', textAlign: 'left' }}>
                <th style={{ padding: 10 }}>Month</th>
                <th style={{ padding: 10 }}>Partner</th>
                <th style={{ padding: 10 }}>Settled Vol</th>
                <th style={{ padding: 10 }}>Accrued</th>
                <th style={{ padding: 10 }}>Voided</th>
                <th style={{ padding: 10 }}>Net Payable</th>
                <th style={{ padding: 10 }}>Audit Ends</th>
                <th style={{ padding: 10 }}>Status</th>
                <th style={{ padding: 10, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {!data || data.statements.length === 0 ? (
                <tr><td colSpan={9} style={{ padding: 20, textAlign: 'center', color: '#8b9bb4' }}>No monthly statements yet.</td></tr>
              ) : (
                data.statements.map((stmt) => (
                  <tr key={stmt.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>{stmt.periodMonth}</td>
                    <td style={{ padding: 10 }}>
                      <div style={{ fontWeight: 600, color: '#f3f6fc' }}>{stmt.partnerUsername}</div>
                      <div style={{ fontSize: 12, color: '#8b9bb4', fontFamily: 'var(--font-mono, monospace)' }}>?ref={stmt.partnerSlug}</div>
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>{formatGelMinor(stmt.settledEntryFeesMinor)}</td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>{formatGelMinor(stmt.accruedCommissionMinor)}</td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)', color: '#fca5a5' }}>{formatGelMinor(stmt.voidedCommissionMinor)}</td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)', color: '#34d399', fontWeight: 700 }}>{formatGelMinor(stmt.netPayableMinor)}</td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>{new Date(stmt.auditEndsAt).toISOString().slice(0, 10)}</td>
                    <td style={{ padding: 10 }}>
                      <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: stmt.status === 'PAID' ? '#4ade80' : stmt.status === 'READY_FOR_PAYOUT' ? '#34d399' : '#fbbf24' }}>
                        {stmt.status}
                      </span>
                      {stmt.payoutReference && (
                        <div style={{ fontSize: 12, color: '#8b9bb4', fontFamily: 'var(--font-mono, monospace)' }}>{stmt.payoutReference}</div>
                      )}
                    </td>
                    <td style={{ padding: 10, textAlign: 'right' }}>
                      {canManage && stmt.status === 'READY_FOR_PAYOUT' && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayTarget(stmt)
                            setPayoutReference('')
                            setPayReason('')
                          }}
                          style={{ background: '#10b981', color: '#04130d', border: 'none', borderRadius: 4, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                        >
                          Mark Paid
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Commission Ledger Entries (Void Chargebacks during Net-10 Window) */}
      <div style={{ background: '#0e1420', border: '1px solid #222d42', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #222d42', fontWeight: 700, fontSize: 14, color: '#f3f6fc' }}>
          Commission Ledger ({data?.ledger.length ?? 0})
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#0b1019', borderBottom: '1px solid #222d42', color: '#8b9bb4', textAlign: 'left' }}>
                <th style={{ padding: 10 }}>Settled</th>
                <th style={{ padding: 10 }}>Partner</th>
                <th style={{ padding: 10 }}>Player</th>
                <th style={{ padding: 10 }}>Tournament</th>
                <th style={{ padding: 10 }}>Source</th>
                <th style={{ padding: 10 }}>Entry / Comm</th>
                <th style={{ padding: 10 }}>Status</th>
                <th style={{ padding: 10, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {!data || data.ledger.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: 20, textAlign: 'center', color: '#8b9bb4' }}>No commission ledger entries recorded yet.</td></tr>
              ) : (
                data.ledger.map((row) => (
                  <tr key={row.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      {new Date(row.settledAt).toISOString().replace('T', ' ').slice(0, 16)}
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>?ref={row.partnerSlug}</td>
                    <td style={{ padding: 10 }}>{row.playerUsername}</td>
                    <td style={{ padding: 10 }}>
                      <div>{row.tournamentTitle}</div>
                      <div style={{ fontSize: 12, color: '#8b9bb4', fontFamily: 'var(--font-mono, monospace)' }}>{row.gameId} · {row.periodMonth}</div>
                    </td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }}>{row.fundingSource}</td>
                    <td style={{ padding: 10, fontFamily: 'var(--font-mono, monospace)' }}>
                      {formatGelMinor(row.entryFeeMinor)} &rarr;{' '}
                      <strong style={{ color: row.status === 'VOIDED' ? '#fca5a5' : '#34d399' }}>
                        {formatGelMinor(row.commissionMinor)}
                      </strong>
                    </td>
                    <td style={{ padding: 10 }}>
                      <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }}>{row.status}</span>
                      {row.voidReason && <div style={{ fontSize: 12, color: '#fca5a5' }}>{row.voidReason}</div>}
                    </td>
                    <td style={{ padding: 10, textAlign: 'right' }}>
                      {canManage && (row.status === 'ACCRUING' || row.status === 'PENDING_AUDIT') && (
                        <button
                          type="button"
                          onClick={() => {
                            setVoidTarget(row)
                            setVoidReason('')
                          }}
                          style={{ background: '#7f1d1d', color: '#fecaca', border: '1px solid #991b1b', borderRadius: 4, padding: '4px 9px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                        >
                          Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setVoidTarget(null)}
        >
          <form
            onSubmit={handleConfirmVoid}
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#0e1420', border: '1px solid #334361', borderRadius: 10, padding: 20, maxWidth: 440, width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <h3 style={{ margin: 0, color: '#fca5a5', fontSize: 16 }}>Void Commission Ledger Entry</h3>
            <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1' }}>
              Voiding {formatGelMinor(voidTarget.commissionMinor)} for <strong>{voidTarget.playerUsername}</strong> ({voidTarget.periodMonth}) will immediately deduct it from the partner&apos;s monthly Net-10 statement.
            </p>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#8b9bb4' }}>
              Void / Chargeback Reason (required)
              <input
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Player deposit chargeback #CB-1042"
                required
                minLength={3}
                style={{ background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6 }}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setVoidTarget(null)} style={{ background: '#151d2e', border: '1px solid #334361', color: '#cbd5e1', borderRadius: 6, padding: '7px 14px', cursor: 'pointer' }}>
                Cancel
              </button>
              <button type="submit" disabled={voidSubmitting} style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, padding: '7px 14px', fontWeight: 700, cursor: 'pointer' }}>
                {voidSubmitting ? 'Voiding...' : 'Confirm Void'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark Statement Paid Modal */}
      {payTarget && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setPayTarget(null)}
        >
          <form
            onSubmit={handleConfirmMarkPaid}
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#0e1420', border: '1px solid #334361', borderRadius: 10, padding: 20, maxWidth: 440, width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <h3 style={{ margin: 0, color: '#34d399', fontSize: 16 }}>Mark Monthly Statement PAID</h3>
            <p style={{ margin: 0, fontSize: 12, color: '#cbd5e1' }}>
              Settling <strong>{formatGelMinor(payTarget.netPayableMinor)}</strong> for <strong>{payTarget.partnerUsername}</strong> ({payTarget.periodMonth}).
            </p>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#8b9bb4' }}>
              Bank Wire / Payout Reference (required)
              <input
                value={payoutReference}
                onChange={(e) => setPayoutReference(e.target.value)}
                placeholder="e.g. BOG-WIRE-20270111-001"
                required
                minLength={3}
                maxLength={128}
                style={{ background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6, fontFamily: 'var(--font-mono, monospace)' }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#8b9bb4' }}>
              Audit Note (optional)
              <input
                value={payReason}
                onChange={(e) => setPayReason(e.target.value)}
                placeholder="Reconciled after Net-10 hold"
                style={{ background: '#070a10', border: '1px solid #222d42', color: '#f3f6fc', padding: '8px 10px', borderRadius: 6 }}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setPayTarget(null)} style={{ background: '#151d2e', border: '1px solid #334361', color: '#cbd5e1', borderRadius: 6, padding: '7px 14px', cursor: 'pointer' }}>
                Cancel
              </button>
              <button type="submit" disabled={paySubmitting} style={{ background: '#10b981', color: '#04130d', border: 'none', borderRadius: 6, padding: '7px 14px', fontWeight: 700, cursor: 'pointer' }}>
                {paySubmitting ? 'Saving...' : 'Confirm Payout'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

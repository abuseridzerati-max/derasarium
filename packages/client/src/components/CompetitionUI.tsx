import React, { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompetitionTemplate } from '@derasarium/shared'
import { competitionResult, moneyLabelForDisplay, type PlayerCompetition } from '../lib/competitionPresentation'
import { getClientGamePlugin } from '../games/registry'
import { CloseIcon, UsersIcon } from './icons'

export function CompetitionPlayerSlots({ joined, capacity, asDots }: { joined: number; capacity: number; asDots?: boolean }) {
  const { t } = useTranslation()
  if (asDots) {
    return (
      <div className="competition-tier-seats">
        <span className="competition-tier-seats__count">
          <UsersIcon size={14} /> {t('competition.playersCount', { joined, capacity })}
        </span>
        <span className="competition-tier-seats__dots" aria-hidden="true">
          {Array.from({ length: capacity }, (_, i) => <i key={i} className={i < joined ? 'is-occupied' : undefined} />)}
        </span>
      </div>
    )
  }
  const safeCap = Math.max(1, capacity)
  const pct = Math.min(100, Math.max(0, Math.round((joined / safeCap) * 100)))
  const isFilling = joined > 0 && joined < capacity
  return <div className="competition-players" aria-label={t('competition.playersCount', { joined, capacity })}>
    <div className="competition-progress-row">
      <span className="competition-progress-label">{t('competition.players')}</span>
      <strong className="competition-progress-count">{joined}/{capacity}</strong>
    </div>
    <div
      className="competition-progress-track"
      role="progressbar"
      aria-valuenow={joined}
      aria-valuemin={0}
      aria-valuemax={capacity}
      aria-label={t('competition.playersCount', { joined, capacity })}
    >
      <div className={`competition-progress-fill${isFilling ? ' is-filling' : ''}`} style={{ width: `${pct}%` }} />
    </div>
  </div>
}
export function CompetitionTerms({ entryMinor, prizeMinor, currency = 'GEL' }: { entryMinor: number; prizeMinor: number; currency?: string }) {
  const { t } = useTranslation()
  return <dl className="competition-terms"><div><dt>{t('competition.entry')}</dt><dd>{entryMinor === 0 ? t('competition.free') : moneyLabelForDisplay(entryMinor, currency)}</dd></div><div><dt>{t('competition.prize')}</dt><dd>{moneyLabelForDisplay(prizeMinor, currency)}</dd></div></dl>
}
export function CompetitionGameVisual({ gameId }: { gameId: string }) {
  return <div className={`competition-visual ${gameId === 'penalty-clash' ? 'is-hopper' : ''}`} aria-hidden="true">
    {gameId === 'peakguess' ? <svg viewBox="0 0 300 110"><rect x="30" y="8" width="240" height="94" rx="8" fill="#09101d" stroke="#38bdf8" strokeOpacity="0.55" strokeWidth="1.5" /><path d="M44 90 102 36l36 28 42-40 62 66Z" fill="#132238" stroke="#38bdf8" strokeWidth="1.5" strokeLinejoin="round" /><path d="m180 24 14 15-8 2-6-6-6 6-8-2Z" fill="#e2e8f0" /><rect x="242" y="18" width="12" height="72" rx="4" fill="#0f172a" stroke="#334155" strokeWidth="1.2" /><rect x="244" y="34" width="8" height="54" rx="3" fill="#2dd4bf" /><circle cx="180" cy="24" r="4" fill="#f59e0b" /></svg> : gameId === 'lexiduel' ? <svg viewBox="0 0 300 110"><rect x="44" y="8" width="212" height="94" rx="8" fill="#0b1220" stroke="#2dd4bf" strokeOpacity="0.55" strokeWidth="1.5" /><rect x="58" y="20" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><text x="74" y="40" textAnchor="middle" fill="#f0fdfa" fontFamily="monospace" fontWeight="bold" fontSize="15">S</text><rect x="96" y="20" width="32" height="30" rx="5" fill="#1e293b" stroke="#475569" strokeWidth="1.2" /><text x="112" y="40" textAnchor="middle" fill="#94a3b8" fontFamily="monospace" fontWeight="bold" fontSize="15">P</text><rect x="134" y="20" width="32" height="30" rx="5" fill="#78350f" stroke="#f59e0b" strokeWidth="1.5" /><text x="150" y="40" textAnchor="middle" fill="#fef3c7" fontFamily="monospace" fontWeight="bold" fontSize="15">A</text><rect x="172" y="20" width="32" height="30" rx="5" fill="#1e293b" stroke="#475569" strokeWidth="1.2" /><text x="188" y="40" textAnchor="middle" fill="#94a3b8" fontFamily="monospace" fontWeight="bold" fontSize="15">R</text><rect x="210" y="20" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><text x="226" y="40" textAnchor="middle" fill="#f0fdfa" fontFamily="monospace" fontWeight="bold" fontSize="15">K</text><rect x="58" y="58" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><rect x="96" y="58" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><rect x="134" y="58" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><rect x="172" y="58" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /><rect x="210" y="58" width="32" height="30" rx="5" fill="#134e4a" stroke="#2dd4bf" strokeWidth="1.5" /></svg> : gameId === 'checkers' ? <svg viewBox="0 0 300 110"><rect x="96" y="8" width="108" height="94" rx="8" fill="#2b1d14" stroke="#f0d9b5" strokeOpacity="0.4" strokeWidth="1.5" /><rect x="105" y="16" width="30" height="26" fill="#f0d9b5" /><rect x="135" y="16" width="30" height="26" fill="#b58863" /><rect x="165" y="16" width="30" height="26" fill="#f0d9b5" /><rect x="105" y="42" width="30" height="26" fill="#b58863" /><rect x="135" y="42" width="30" height="26" fill="#f0d9b5" /><rect x="165" y="42" width="30" height="26" fill="#b58863" /><rect x="105" y="68" width="30" height="26" fill="#f0d9b5" /><rect x="135" y="68" width="30" height="26" fill="#b58863" /><rect x="165" y="68" width="30" height="26" fill="#f0d9b5" /><circle cx="150" cy="29" r="9.5" fill="#27272a" stroke="#09090b" strokeWidth="1.5" /><circle cx="120" cy="55" r="9.5" fill="#dc2626" stroke="#facc15" strokeWidth="2" /><circle cx="180" cy="55" r="9.5" fill="#27272a" stroke="#09090b" strokeWidth="1.5" /><circle cx="150" cy="81" r="9.5" fill="#dc2626" stroke="#991b1b" strokeWidth="1.5" /></svg> : gameId === 'connect-4' ? <svg viewBox="0 0 300 110"><rect x="78" y="10" width="144" height="90" rx="10" fill="#1d4ed8" stroke="#93c5fd" strokeWidth="1.5" /><circle cx="102" cy="82" r="9" fill="#ef4444" /><circle cx="126" cy="82" r="9" fill="#facc15" /><circle cx="150" cy="82" r="9" fill="#ef4444" /><circle cx="174" cy="82" r="9" fill="#facc15" /><circle cx="126" cy="58" r="9" fill="#ef4444" stroke="#34d399" strokeWidth="2" /><circle cx="150" cy="58" r="9" fill="#ef4444" stroke="#34d399" strokeWidth="2" /><circle cx="174" cy="58" r="9" fill="#ef4444" stroke="#34d399" strokeWidth="2" /><circle cx="198" cy="58" r="9" fill="#ef4444" stroke="#34d399" strokeWidth="2" /><circle cx="198" cy="82" r="9" fill="#facc15" /><circle cx="102" cy="58" r="9" fill="#0b1120" /><circle cx="102" cy="34" r="9" fill="#0b1120" /><circle cx="126" cy="34" r="9" fill="#0b1120" /><circle cx="150" cy="34" r="9" fill="#0b1120" /><circle cx="174" cy="34" r="9" fill="#0b1120" /><circle cx="198" cy="34" r="9" fill="#0b1120" /></svg> : gameId === 'blitz-chess' ? <svg viewBox="0 0 300 110"><rect x="102" y="8" width="96" height="94" rx="8" fill="#0d1422" stroke="#60a5fa" strokeWidth="1.5" /><rect x="110" y="16" width="26" height="26" fill="#1e2c44" /><rect x="136" y="16" width="26" height="26" fill="#10192b" /><rect x="162" y="16" width="28" height="26" fill="#1e2c44" /><rect x="110" y="42" width="26" height="26" fill="#10192b" /><rect x="136" y="42" width="26" height="26" fill="#10b981" fillOpacity="0.3" /><rect x="162" y="42" width="28" height="26" fill="#10192b" /><rect x="110" y="68" width="26" height="26" fill="#1e2c44" /><rect x="136" y="68" width="26" height="26" fill="#10192b" /><rect x="162" y="68" width="28" height="26" fill="#1e2c44" /><circle cx="149" cy="55" r="10" fill="#e2e8f0" stroke="#38bdf8" strokeWidth="1.5" /><text x="149" y="60" textAnchor="middle" fill="#09101a" fontFamily="sans-serif" fontWeight="bold" fontSize="14">♘</text><circle cx="123" cy="29" r="10" fill="#111827" stroke="#f59e0b" strokeWidth="1.5" /><text x="123" y="34" textAnchor="middle" fill="#f8fafc" fontFamily="sans-serif" fontWeight="bold" fontSize="14">♚</text></svg> : gameId === 'brick-breaker' ? <svg viewBox="0 0 300 110"><rect x="30" y="8" width="240" height="94" rx="8" fill="#0a101d" stroke="#38bdf8" strokeWidth="1.5" /><rect x="44" y="18" width="48" height="12" rx="2" fill="#f59e0b" /><rect x="98" y="18" width="48" height="12" rx="2" fill="#f59e0b" /><rect x="152" y="18" width="48" height="12" rx="2" fill="#f59e0b" /><rect x="206" y="18" width="48" height="12" rx="2" fill="#f59e0b" /><rect x="44" y="36" width="48" height="12" rx="2" fill="#fb923c" /><rect x="152" y="36" width="48" height="12" rx="2" fill="#06b6d4" /><rect x="206" y="36" width="48" height="12" rx="2" fill="#fb923c" /><circle cx="172" cy="66" r="6" fill="#ffffff" stroke="#38bdf8" strokeWidth="2" /><rect x="112" y="84" width="76" height="10" rx="3" fill="#10b981" stroke="#ffffff" strokeWidth="1.2" /></svg> : gameId === 'minesweeper-sprint' ? <svg viewBox="0 0 300 110"><rect x="64" y="10" width="172" height="90" rx="8" fill="#0b1220" stroke="#38bdf8" strokeWidth="1.5" /><rect x="76" y="20" width="32" height="30" rx="4" fill="#0d1526" /><text x="92" y="40" textAnchor="middle" fill="#38bdf8" fontFamily="monospace" fontWeight="bold" fontSize="16">1</text><rect x="114" y="20" width="32" height="30" rx="4" fill="#281e12" stroke="#f59e0b" strokeWidth="1.5" /><path d="M126 26v16m0-16 11 5-11 5" stroke="#f43f5e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /><rect x="152" y="20" width="32" height="30" rx="4" fill="#3b0d14" stroke="#f43f5e" strokeWidth="1.5" /><circle cx="168" cy="35" r="7" fill="#f43f5e" /><rect x="190" y="20" width="32" height="30" rx="4" fill="#162238" /><rect x="76" y="56" width="32" height="30" rx="4" fill="#0d1526" /><rect x="114" y="56" width="32" height="30" rx="4" fill="#0d1526" /><text x="130" y="76" textAnchor="middle" fill="#34d399" fontFamily="monospace" fontWeight="bold" fontSize="16">2</text><rect x="152" y="56" width="32" height="30" rx="4" fill="#162238" /><rect x="190" y="56" width="32" height="30" rx="4" fill="#162238" /></svg> : gameId === 'neon-snake' ? <svg viewBox="0 0 300 110"><rect x="30" y="10" width="240" height="90" rx="8" fill="#0a101d" stroke="#10b981" strokeWidth="1.5" /><rect x="64" y="64" width="22" height="18" rx="3" fill="#06b6d4" /><rect x="90" y="64" width="22" height="18" rx="3" fill="#10b981" /><rect x="116" y="64" width="22" height="18" rx="3" fill="#06b6d4" /><rect x="116" y="42" width="22" height="18" rx="3" fill="#10b981" /><rect x="142" y="40" width="26" height="22" rx="4" fill="#34d399" stroke="#ffffff" strokeWidth="1.5" /><circle cx="216" cy="51" r="10" fill="#f43f5e" /><circle cx="204" cy="80" r="7" fill="#f59e0b" stroke="#fde047" strokeWidth="1.5" /></svg> : gameId === '2048-blitz' ? <svg viewBox="0 0 300 110"><rect x="100" y="8" width="100" height="94" rx="8" fill="#0d1422" stroke="#38bdf8" strokeWidth="1.5" /><rect x="108" y="16" width="26" height="24" rx="4" fill="#17253b" stroke="#38bdf8" strokeWidth="1.2" /><rect x="138" y="16" width="26" height="24" rx="4" fill="#3a2710" stroke="#f59e0b" strokeWidth="1.2" /><rect x="168" y="16" width="24" height="24" rx="4" fill="#12302b" stroke="#14b8a6" strokeWidth="1.2" /><rect x="108" y="46" width="56" height="48" rx="6" fill="#0f3a36" stroke="#34d399" strokeWidth="1.75" /><text x="136" y="75" textAnchor="middle" fill="#ffffff" fontFamily="monospace" fontWeight="bold" fontSize="15">2048</text><rect x="168" y="46" width="24" height="48" rx="4" fill="#3b0d14" stroke="#f43f5e" strokeWidth="1.2" /></svg> : gameId === 'stack-tower' ? <svg viewBox="0 0 300 110"><rect x="95" y="86" width="110" height="24" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.5" /><rect x="102" y="70" width="96" height="14" rx="2" fill="#10b981" /><rect x="108" y="54" width="84" height="14" rx="2" fill="#06b6d4" /><rect x="114" y="38" width="72" height="14" rx="2" fill="#38bdf8" /><rect x="142" y="16" width="72" height="14" rx="2" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.5" /></svg> : gameId === 'penalty-clash' ? <svg viewBox="0 0 300 110"><rect x="44" y="14" width="212" height="66" fill="#07121f" stroke="#f8fafc" strokeWidth="3.5" /><rect x="0" y="80" width="300" height="30" fill="#072e20" /><path d="M150 100 Q186 58 224 32" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" /><path d="M126 68 L184 44 L190 54 L134 76 Z" fill="#0284c7" stroke="#38bdf8" strokeWidth="1.2" /><circle cx="196" cy="46" r="6" fill="#f59e0b" /><circle cx="224" cy="32" r="8" fill="#f8fafc" stroke="#10b981" strokeWidth="2" /><circle cx="224" cy="32" r="3" fill="#0f172a" /></svg> : <svg viewBox="0 0 300 110"><rect x="92" y="10" width="116" height="90" rx="6" fill="#0b1220" stroke="#283a5a" strokeWidth="1.5" /><rect x="102" y="72" width="20" height="20" rx="2" fill="#06b6d4" /><rect x="126" y="72" width="20" height="20" rx="2" fill="#06b6d4" /><rect x="174" y="72" width="20" height="20" rx="2" fill="#facc15" /><rect x="126" y="34" width="20" height="20" rx="2" fill="#10b981" /><rect x="150" y="34" width="20" height="20" rx="2" fill="#10b981" /><rect x="174" y="34" width="20" height="20" rx="2" fill="#10b981" /><rect x="150" y="54" width="20" height="20" rx="2" fill="#10b981" /></svg>}
  </div>
}
export function CompetitionDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  React.useEffect(() => { const previous = document.activeElement as HTMLElement | null; const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); previous?.focus() } }, [])
  return <dialog ref={ref} role="dialog" aria-modal="true" aria-label={title} className="competition-dialog" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { const rect = e.currentTarget.getBoundingClientRect(); if (e.target === e.currentTarget && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) onClose() }} onKeyDown={e => {
    if (e.key !== 'Tab') return
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')).filter(el => el.getClientRects().length > 0)
    const first = items[0], last = items.at(-1)
    if (!first) { e.preventDefault(); e.currentTarget.focus(); return }
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }}>
    <div className="competition-dialog-heading"><h2>{title}</h2><button type="button" className="ac-btn ac-btn--ghost" aria-label={t('common.close')} onClick={onClose}><CloseIcon size={16} /></button></div>{children}
  </dialog>
}
export function CompetitionRules({ template, defaultOpen = false }: { template: CompetitionTemplate; defaultOpen?: boolean }) {
  const { t } = useTranslation()
  const isCoins = template.currency === 'COINS'
  return <details open={defaultOpen || undefined} className="competition-rules"><summary>{t('competition.rulesDetails')}</summary>
    <dl><div><dt>{t('competition.format')}</dt><dd>{t(`competition.formats.${template.format}`)}</dd></div><div><dt>{t('competition.players')}</dt><dd>{template.participantCapacity}</dd></div></dl>
    <p>{t(getClientGamePlugin(template.gameId)?.competitionControlsKey ?? 'competition.prismDropControls')}</p><p>{t(template.format === 'TOURNAMENT_BRACKET' ? 'competition.knockout.rules' : 'competition.gameRules')}</p><p>{t(isCoins ? 'competition.coinsLeaveRule' : template.format === 'TOURNAMENT_BRACKET' ? 'competition.knockout.leaveRule' : 'competition.leaveRule')}</p>
    <div className="competition-policy-links"><a href="/rules" target="_blank" rel="noreferrer">{t('competition.rules')}</a><a href="/entry-fees-prizes" target="_blank" rel="noreferrer">{t('competition.entryPrizeDetails')}</a><a href="/fair-play" target="_blank" rel="noreferrer">{t('competition.fairPlay')}</a><a href="/terms" target="_blank" rel="noreferrer">{t('competition.terms')}</a>{isCoins ? <a href="/coins" target="_blank" rel="noreferrer">{t('competition.coinsDetails')}</a> : <a href="/sandbox-notice" target="_blank" rel="noreferrer">{t('competition.sandboxDetails')}</a>}</div>
  </details>
}
export function CompetitionBracket({ instance, userId, defaultOpen = false }: { instance: PlayerCompetition; userId?: string; defaultOpen?: boolean }) {
  const { t } = useTranslation(); const bracket = instance.tournament; if (!bracket) return null;
  return <details open={defaultOpen || undefined} className={`competition-rules competition-bracket${defaultOpen ? ' is-expanded' : ''}`}><summary>{t('competition.knockout.bracket')}</summary>
    {Array.from(new Set(bracket.matches.map(m => m.round))).map(round => <section key={round}><h3>{t(`competition.knockout.rounds.${bracket.matches.find(m => m.round === round)!.roundName}`)}</h3>
      <ul>{bracket.matches.filter(m => m.round === round).map(m => <li key={m.id} className={m.players.includes(userId ?? '') ? 'is-yours' : ''}>
        {m.players.map((id, i) => <span key={i}>{m.winnerUserId === id && id ? '★ ' : ''}{id === userId ? t('competition.knockout.you') : m.playerNames[i] ?? t('competition.knockout.pendingPlayer')}</span>)}
      </li>)}</ul></section>)}
  </details>
}
export function CompetitionQualification({ template }: { template: CompetitionTemplate }) {
  const { t, i18n } = useTranslation(), info = template.tournament; if (!info || info.promosEnabled === false || template.currency === 'COINS') return null;
  const date = (value: string) => new Intl.DateTimeFormat([i18n.resolvedLanguage ?? 'en', 'en-GB'], { timeZone: info.cycle?.timezone ?? 'Asia/Tbilisi', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
  return <div className="competition-qualification">
    {info.cycle && <p>{t('competition.knockout.starts', { date: date(info.cycle.startsAt), zone: info.cycle.timezone })}</p>}
    {info.product !== 'STANDARD' && <p>{t(`competition.knockout.eligibility.${info.eligibility}`)}</p>}
    <details><summary>{t('competition.knockout.qualification')}</summary>
      {(['promo', 'gift'] as const).map(product => { const track = info[product], cycle = product === 'promo' ? info.nextPromoCycle : info.nextGiftCycle; return <p key={product}>{t(`competition.knockout.products.${product.toUpperCase()}`)}: {track.progress} / {track.threshold} {track.ticketStatus && t(`competition.knockout.tickets.${track.ticketStatus}`)}{cycle && <small>{t('competition.knockout.next', { date: date(cycle.startsAt) })}</small>}</p> })}
      <p>{t('competition.knockout.qualificationRule', { promo: info.promo.threshold, gift: info.gift.threshold })}</p>
    </details>
  </div>
}
export function CompetitionResult({ instance, userId, onRetry }: { instance: PlayerCompetition | null; userId?: string; onRetry?: () => void }) {
  const { t } = useTranslation(); const result = competitionResult(instance, userId)
  const icon = result.kind === 'win' ? '★' : result.kind === 'loss' ? '⚑' : result.kind === 'draw' ? '＝' : result.kind === 'pending' ? '…' : '↩'
  return <section className={`competition-result is-${result.kind}`} aria-live="polite">
    <p className="competition-test-label">{t(instance?.currency === 'COINS' ? 'competition.coinsLabel' : 'competition.testLabel')}</p>
    <div className="competition-result-icon" aria-hidden="true">{icon}</div><h2>{t(`competition.results.${result.kind}`)}</h2>
    {result.kind === 'pending' ? <><p>{t('competition.resultPending')}</p>{onRetry && <button type="button" className="ac-btn ac-btn--secondary" onClick={onRetry}>{t('competition.retry')}</button>}</> : <>
      <dl className="competition-terms"><div><dt>{t('competition.yourScore')}</dt><dd>{result.yourScore ?? '—'}</dd></div><div><dt>{t('competition.opponentScore')}</dt><dd>{result.opponentScore ?? '—'}</dd></div></dl>
      {'prizeMinor' in result && <p className="competition-award">{t('competition.prize')} <strong>{moneyLabelForDisplay(result.prizeMinor ?? 0, result.currency)}</strong></p>}
      {'returnedMinor' in result && <p>{result.returnedMinor === undefined ? t('competition.returnPending') : t('competition.entryReturned', { amount: moneyLabelForDisplay(result.returnedMinor, result.currency) })}</p>}
    </>}
  </section>
}

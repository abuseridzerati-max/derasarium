import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  PeakGuessPhase,
  PeakGuessPlayerRoundDetail,
  PeakGuessPromptPublic,
} from '@derasarium/shared'
import {
  defaultPromptEstimate,
  formatCompactCityTick,
  formatDelta,
  formatPeakValue,
  formatRoundSeconds,
  isLogarithmicCategory,
  LOG_SLIDER_RESOLUTION,
  sliderPosToValue,
  stepperIncrements,
  valueToSliderPos,
} from './peakguessFormat'
import './peakguess.css'

type RevealDisplay = {
  trueAnswer: number
  you: PeakGuessPlayerRoundDetail
  opponent?: PeakGuessPlayerRoundDetail
  opponentUsername?: string
}

type PeakGuessBoardProps = {
  roundIndex: number
  totalRounds: number
  phase: PeakGuessPhase
  remainingMs: number
  prompt: PeakGuessPromptPublic
  yourLabel: string
  yourTotalScore: number
  yourAltitudeMeters: number
  yourSubmitted: boolean
  yourLockedGuess: number | null
  opponent?: {
    username: string
    totalScore: number
    altitudeMeters: number
    submitted: boolean
  }
  reveal: RevealDisplay | null
  submitting?: boolean
  locked?: boolean
  errorNotice?: string | null
  onSubmitGuess: (guess: number) => void
  onNextRound?: () => void
  footerRight?: React.ReactNode
}

export function PeakGuessBoard({
  roundIndex,
  totalRounds,
  phase,
  remainingMs,
  prompt,
  yourLabel,
  yourTotalScore,
  yourAltitudeMeters,
  yourSubmitted,
  yourLockedGuess,
  opponent,
  reveal,
  submitting = false,
  locked = false,
  errorNotice,
  onSubmitGuess,
  onNextRound,
  footerRight,
}: PeakGuessBoardProps) {
  const { t } = useTranslation()
  const [estimate, setEstimate] = useState<number>(() => defaultPromptEstimate(prompt))
  const [inputText, setInputText] = useState<string>(() => String(defaultPromptEstimate(prompt)))

  // Reset estimate cleanly when moving to a new prompt
  useEffect(() => {
    const initial = defaultPromptEstimate(prompt)
    setEstimate(initial)
    setInputText(String(initial))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt.id, roundIndex])

  const canInteract = phase === 'guessing' && !yourSubmitted && !submitting && !locked
  const sliderPos = valueToSliderPos(estimate, prompt)
  const isLog = isLogarithmicCategory(prompt.category)
  const steppers = stepperIncrements(prompt, estimate)

  const applyNumeric = (next: number) => {
    const clamped = Math.max(prompt.min, Math.min(prompt.max, Math.round(next)))
    setEstimate(clamped)
    setInputText(String(clamped))
  }

  const handleSliderChange = (rawPos: number) => {
    if (!canInteract) return
    const nextVal = sliderPosToValue(rawPos, prompt)
    setEstimate(nextVal)
    setInputText(String(nextVal))
  }

  const handleInputChange = (raw: string) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '')
    setInputText(digitsOnly)
    const parsed = parseInt(digitsOnly, 10)
    if (Number.isFinite(parsed)) {
      setEstimate(Math.max(prompt.min, Math.min(prompt.max, parsed)))
    }
  }

  const handleLockSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!canInteract) return
    const parsed = parseInt(inputText, 10)
    const finalGuess = Number.isFinite(parsed)
      ? Math.max(prompt.min, Math.min(prompt.max, parsed))
      : estimate
    setEstimate(finalGuess)
    setInputText(String(finalGuess))
    onSubmitGuess(finalGuess)
  }

  const yourAltPct = Math.max(2, Math.min(98, (yourAltitudeMeters / 5_000) * 100))
  const oppAltPct = opponent ? Math.max(2, Math.min(98, (opponent.altitudeMeters / 5_000) * 100)) : 0
  const urgentClock = phase === 'guessing' && remainingMs <= 5_000

  const sliderTicks = isLog
    ? [
        formatCompactCityTick(prompt.min),
        '1M',
        '3M',
        '10M',
        formatCompactCityTick(prompt.max),
      ]
    : [
        formatPeakValue(prompt.min, prompt.unit),
        formatPeakValue(Math.round((prompt.min + prompt.max) / 2), prompt.unit),
        formatPeakValue(prompt.max, prompt.unit),
      ]

  const formatStepperLabel = (val: number, sign: '+' | '−'): string => {
    if (prompt.category === 'cities') {
      return `${sign}${formatCompactCityTick(val)}`
    }
    return `${sign}${val.toLocaleString()}`
  }

  return (
    <div className="pg-root" data-testid="peakguess-board">
      <div className="pg-hud">
        <div className="pg-score-col">
          <span className="pg-player-name">{yourLabel}</span>
          <span className="pg-player-pts">
            {yourTotalScore.toLocaleString()} {t('peakguess.ptsShort', { defaultValue: 'pts' })}
          </span>
        </div>

        <div className="pg-hud-center">
          <span className="pg-round-pill" data-testid="peakguess-round">
            {t('peakguess.roundProgress', {
              current: Math.min(roundIndex + 1, totalRounds),
              total: totalRounds,
              defaultValue: `Round ${Math.min(roundIndex + 1, totalRounds)} / ${totalRounds}`,
            })}
          </span>
          <div
            className={`pg-timer${urgentClock ? ' pg-timer--urgent' : ''}`}
            role="timer"
            aria-live="off"
            data-testid="peakguess-timer"
          >
            {phase === 'reveal'
              ? t('peakguess.revealTag', { defaultValue: 'REVEAL' })
              : formatRoundSeconds(remainingMs)}
          </div>
        </div>

        {opponent ? (
          <div className="pg-score-col pg-score-col--right">
            <span className="pg-player-name">{opponent.username}</span>
            <span className="pg-player-pts pg-player-pts--opp">
              {opponent.totalScore.toLocaleString()} {t('peakguess.ptsShort', { defaultValue: 'pts' })}
              {phase === 'guessing' && opponent.submitted ? ' · ✓' : ''}
            </span>
          </div>
        ) : (
          <div className="pg-score-col pg-score-col--right">
            <span className="pg-player-name">{t('peakguess.soloBadge', { defaultValue: 'Practice' })}</span>
            <span className="pg-player-pts">
              {yourAltitudeMeters.toLocaleString()}m {t('peakguess.altShort', { defaultValue: 'alt' })}
            </span>
          </div>
        )}
      </div>

      {/* Alpine Summit Altitude Meter */}
      <div className="pg-summit-card" aria-label={t('peakguess.summitMeterAria', { defaultValue: 'Summit altitude meter' })}>
        <div className="pg-summit-header">
          <span className="pg-summit-title">
            {t('peakguess.summitMeterTitle', { defaultValue: 'Summit Altitude Meter' })}
          </span>
          <div className="pg-summit-readings">
            <span style={{ color: '#34d399' }}>▲ {yourAltitudeMeters.toLocaleString()}m</span>
            {opponent && (
              <span style={{ color: '#fbbf24' }}>▲ {opponent.altitudeMeters.toLocaleString()}m</span>
            )}
          </div>
        </div>

        <div className="pg-summit-track">
          <svg viewBox="0 0 600 40" preserveAspectRatio="none" className="pg-summit-svg" aria-hidden="true">
            <path
              d="M0 40 L95 28 L185 32 L305 16 L410 24 L535 6 L600 12 L600 40 Z"
              fill="#111b2e"
              stroke="#1f3150"
              strokeWidth="1"
            />
            <path d="M518 11 L535 6 L551 11 L541 13 L535 10 L528 13 Z" fill="#e2e8f0" opacity="0.45" />
          </svg>
          <div className="pg-summit-fill" style={{ width: `${yourAltPct}%` }} />
          {opponent && (
            <div
              className="pg-climber pg-climber--opp"
              style={{ left: `${oppAltPct}%` }}
              title={`${opponent.username}: ${opponent.altitudeMeters}m`}
            >
              O
            </div>
          )}
          <div
            className="pg-climber pg-climber--you"
            style={{ left: `${yourAltPct}%` }}
            title={`${yourLabel}: ${yourAltitudeMeters}m`}
          >
            ▲
          </div>
        </div>

        <div className="pg-summit-camps">
          <span>0m {t('peakguess.campBase', { defaultValue: 'Base' })}</span>
          <span>1,500m {t('peakguess.campRidge', { defaultValue: 'Ridge' })}</span>
          <span>3,200m {t('peakguess.campAlpine', { defaultValue: 'Alpine' })}</span>
          <span>5,000m {t('peakguess.campSummit', { defaultValue: 'Summit' })}</span>
        </div>
      </div>

      <div className="pg-stage">
        {errorNotice && (
          <div className="pg-error-toast" role="alert" data-testid="peakguess-error">
            {errorNotice}
          </div>
        )}

        <div className="pg-prompt-card">
          <div className="pg-prompt-meta">
            <span className="pg-cat-badge">{prompt.categoryLabel}</span>
            <span className="pg-region-tag">{prompt.region}</span>
          </div>

          <h2 className="pg-prompt-entity" data-testid="peakguess-entity">
            {prompt.entity}
          </h2>
          <p className="pg-prompt-question">{prompt.prompt}</p>

          {(phase === 'reveal' || phase === 'ended') && reveal ? (
            <div className="pg-reveal-box" data-testid="peakguess-reveal">
              <div className="pg-reveal-answer-label">
                {t('peakguess.trueValueLabel', { defaultValue: 'Verified Answer' })}
              </div>
              <div className="pg-reveal-answer" data-testid="peakguess-true-answer">
                {formatPeakValue(reveal.trueAnswer, prompt.unit)}
              </div>

              <div className={`pg-reveal-grid${reveal.opponent ? '' : ' pg-reveal-grid--solo'}`}>
                <div className={`pg-reveal-cell${reveal.you.points >= 700 ? ' pg-reveal-cell--high' : ''}`}>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                    {yourLabel}
                  </span>
                  <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '0.95rem' }}>
                    {formatPeakValue(reveal.you.guess, prompt.unit)}
                  </strong>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                    {formatDelta(reveal.you.delta, prompt.unit)} · {(reveal.you.responseTimeMs / 1000).toFixed(1)}s
                  </span>
                  <span className={`pg-reveal-pts${reveal.you.points < 350 ? ' pg-reveal-pts--low' : ''}`}>
                    +{reveal.you.points.toLocaleString()} {t('peakguess.ptsShort', { defaultValue: 'pts' })}
                  </span>
                </div>

                {reveal.opponent && (
                  <div className={`pg-reveal-cell${reveal.opponent.points >= 700 ? ' pg-reveal-cell--high' : ''}`}>
                    <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                      {reveal.opponentUsername}
                    </span>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '0.95rem' }}>
                      {formatPeakValue(reveal.opponent.guess, prompt.unit)}
                    </strong>
                    <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                      {formatDelta(reveal.opponent.delta, prompt.unit)} · {(reveal.opponent.responseTimeMs / 1000).toFixed(1)}s
                    </span>
                    <span className={`pg-reveal-pts${reveal.opponent.points < 350 ? ' pg-reveal-pts--low' : ''}`}>
                      +{reveal.opponent.points.toLocaleString()} {t('peakguess.ptsShort', { defaultValue: 'pts' })}
                    </span>
                  </div>
                )}
              </div>

              {onNextRound && (
                <button
                  type="button"
                  className="ac-btn ac-btn--primary"
                  style={{ width: '100%', marginTop: '0.75rem' }}
                  onClick={onNextRound}
                >
                  {t('peakguess.nextRoundBtn', { defaultValue: 'Next Round →' })}
                </button>
              )}
            </div>
          ) : yourSubmitted ? (
            <div className="pg-locked-banner" data-testid="peakguess-locked">
              {t('peakguess.lockedWaiting', {
                value: formatPeakValue(yourLockedGuess ?? estimate, prompt.unit),
                opponent: opponent?.username ?? 'opponent',
                defaultValue: `Estimate locked at ${formatPeakValue(yourLockedGuess ?? estimate, prompt.unit)} — waiting for ${opponent?.username ?? 'opponent'}…`,
              })}
            </div>
          ) : (
            <form onSubmit={handleLockSubmit}>
              <div className="pg-input-row">
                <div className="pg-number-box">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    className="pg-number-input"
                    aria-label={t('peakguess.estimateInputAria', { defaultValue: 'Numeric estimate' })}
                    value={inputText}
                    disabled={!canInteract}
                    onChange={(e) => handleInputChange(e.target.value)}
                  />
                  {prompt.unit !== 'year' && (
                    <span className="pg-unit-suffix">{prompt.unit}</span>
                  )}
                </div>
              </div>

              <div className="pg-slider-wrap">
                <input
                  type="range"
                  className="pg-slider"
                  min={0}
                  max={LOG_SLIDER_RESOLUTION}
                  step={1}
                  value={sliderPos}
                  disabled={!canInteract}
                  aria-label={
                    isLog
                      ? t('peakguess.logSliderAria', { defaultValue: 'Logarithmic population estimate slider' })
                      : t('peakguess.sliderAria', { defaultValue: 'Estimate slider' })
                  }
                  onChange={(e) => handleSliderChange(Number(e.target.value))}
                />
                <div className="pg-slider-ticks">
                  {sliderTicks.map((tick, idx) => (
                    <span key={idx}>{tick}</span>
                  ))}
                </div>
              </div>

              <div className="pg-steppers">
                <button
                  type="button"
                  className="pg-step-btn"
                  disabled={!canInteract}
                  onClick={() => applyNumeric(estimate - steppers.large)}
                >
                  {formatStepperLabel(steppers.large, '−')}
                </button>
                <button
                  type="button"
                  className="pg-step-btn"
                  disabled={!canInteract}
                  onClick={() => applyNumeric(estimate - steppers.small)}
                >
                  {formatStepperLabel(steppers.small, '−')}
                </button>
                <button
                  type="button"
                  className="pg-step-btn"
                  disabled={!canInteract}
                  onClick={() => applyNumeric(estimate + steppers.small)}
                >
                  {formatStepperLabel(steppers.small, '+')}
                </button>
                <button
                  type="button"
                  className="pg-step-btn"
                  disabled={!canInteract}
                  onClick={() => applyNumeric(estimate + steppers.large)}
                >
                  {formatStepperLabel(steppers.large, '+')}
                </button>
              </div>

              <button
                type="submit"
                disabled={!canInteract}
                className="ac-btn ac-btn--primary pg-lock-btn"
                data-testid="peakguess-submit"
              >
                {t('peakguess.lockEstimateBtn', {
                  value: formatPeakValue(estimate, prompt.unit),
                  defaultValue: `Lock Estimate (${formatPeakValue(estimate, prompt.unit)})`,
                })}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="pg-footer">
        <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
          {isLog
            ? t('peakguess.logScaleHint', { defaultValue: 'Logarithmic slider scale · Type exact value anytime' })
            : t('peakguess.inputHint', { defaultValue: 'Drag slider, tap steppers, or type directly' })}
        </span>
        {footerRight}
      </div>
    </div>
  )
}

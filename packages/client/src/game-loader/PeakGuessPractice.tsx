import { ProgressReceipt } from '../components/ProgressActivity'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PEAKGUESS_GAME_ID, PEAKGUESS_MAX_ROUND_POINTS, PEAKGUESS_ROUND_MS, type PeakGuessPracticeState } from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { usePracticeActivity } from './usePracticeActivity'
import { PeakGuessBoard } from './PeakGuessBoard'
import { formatPeakValue, formatTotalSeconds } from './peakguessFormat'

type PeakGuessPracticeProps = {
  onExit: () => void
  onPlayWithFriend?: () => void
}

export function PeakGuessPractice({ onExit, onPlayWithFriend }: PeakGuessPracticeProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<PeakGuessPracticeState | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [guessError, setGuessError] = useState<string | null>(null)
  const [displayRemainingMs, setDisplayRemainingMs] = useState(PEAKGUESS_ROUND_MS)
  const anchorRef = useRef<{ remainingMs: number; localTimeMs: number }>({
    remainingMs: PEAKGUESS_ROUND_MS,
    localTimeMs: Date.now(),
  })
  const timeoutRequestedKeyRef = useRef<string | null>(null)

  const startRequestRef = useRef<AbortController | null>(null)
  const currentSessionId = useRef<string | null>(null)
  const { start, end } = usePracticeActivity(PEAKGUESS_GAME_ID)

  const startSession = useCallback(async () => {
    if (startRequestRef.current) return
    const controller = new AbortController()
    startRequestRef.current = controller
    currentSessionId.current = null
    end(false)
    setLoading(true)
    setLoadError(null)
    setGuessError(null)
    timeoutRequestedKeyRef.current = null
    try {
      const res = await apiFetch<{ state: PeakGuessPracticeState }>('/api/peakguess/practice/start', {
        method: 'POST',
        body: JSON.stringify({ locale: 'en' }),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      currentSessionId.current = res.state.sessionId
      anchorRef.current = { remainingMs: res.state.remainingMs, localTimeMs: Date.now() }
      setDisplayRemainingMs(res.state.remainingMs)
      setState(res.state)
    } catch (err) {
      if (controller.signal.aborted) return
      trackActivity('load_failure', PEAKGUESS_GAME_ID)
      setLoadError(err instanceof ApiError ? err.message : 'Could not start PeakGuess practice run.')
    } finally {
      if (!controller.signal.aborted) {
        startRequestRef.current = null
        setLoading(false)
      }
    }
  }, [end])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void startSession()
    })
    return () => {
      cancelled = true
      startRequestRef.current?.abort()
      startRequestRef.current = null
      currentSessionId.current = null
    }
  }, [startSession])

  const sessionId = state?.sessionId
  const ended = state?.ended
  useEffect(() => {
    if (sessionId) start()
  }, [sessionId, start])

  useEffect(() => {
    if (ended) end(true)
  }, [sessionId, ended, end])

  useEffect(() => {
    if (!state || state.phase !== 'guessing' || state.ended) return
    const roundKey = `${state.sessionId}:${state.roundIndex}`
    const id = window.setInterval(() => {
      if (currentSessionId.current !== state.sessionId) return
      const elapsed = Date.now() - anchorRef.current.localTimeMs
      const rem = Math.max(0, anchorRef.current.remainingMs - elapsed)
      setDisplayRemainingMs(rem)
      if (rem === 0 && timeoutRequestedKeyRef.current !== roundKey) {
        timeoutRequestedKeyRef.current = roundKey
        void apiFetch<{ state: PeakGuessPracticeState }>('/api/peakguess/practice/timeout', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.sessionId }),
        })
          .then((res) => {
            if (currentSessionId.current !== state.sessionId) return
            anchorRef.current = { remainingMs: res.state.remainingMs, localTimeMs: Date.now() }
            setDisplayRemainingMs(res.state.remainingMs)
            setState(res.state)
          })
          .catch(() => {})
      }
    }, 100)
    return () => window.clearInterval(id)
  }, [state])

  const handleSubmitGuess = useCallback(
    async (guess: number) => {
      if (!state || state.phase !== 'guessing' || submitting) return
      setSubmitting(true)
      setGuessError(null)
      try {
        const res = await apiFetch<{ state: PeakGuessPracticeState }>('/api/peakguess/practice/guess', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.sessionId, guess }),
        })
        if (currentSessionId.current !== state.sessionId) return
        anchorRef.current = { remainingMs: res.state.remainingMs, localTimeMs: Date.now() }
        setDisplayRemainingMs(res.state.remainingMs)
        setState(res.state)
      } catch (err) {
        setGuessError(err instanceof ApiError ? err.message : 'Could not submit estimate.')
      } finally {
        setSubmitting(false)
      }
    },
    [state, submitting],
  )

  const handleNextRound = useCallback(async () => {
    if (!state || state.phase !== 'reveal' || submitting) return
    setSubmitting(true)
    setGuessError(null)
    try {
      const res = await apiFetch<{ state: PeakGuessPracticeState }>('/api/peakguess/practice/next', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.sessionId }),
      })
      if (currentSessionId.current !== state.sessionId) return
      anchorRef.current = { remainingMs: res.state.remainingMs, localTimeMs: Date.now() }
      setDisplayRemainingMs(res.state.remainingMs)
      setState(res.state)
    } catch (err) {
      setGuessError(err instanceof ApiError ? err.message : 'Could not advance round.')
    } finally {
      setSubmitting(false)
    }
  }, [state, submitting])

  if (loading && !state) {
    return (
      <div className="pg-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 360, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>PeakGuess</h2>
          <p className="ac-text-muted" style={{ margin: 0 }}>
            {t('common.loading', { defaultValue: 'Loading…' })}
          </p>
        </div>
      </div>
    )
  }

  if (loadError || !state) {
    return (
      <div className="pg-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 400, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>PeakGuess</h2>
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)' }}>
            {loadError ?? 'Unable to load practice session.'}
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'center' }}>
            <button type="button" className="ac-btn ac-btn--primary" onClick={() => void startSession()}>
              {t('competition.retry', { defaultValue: 'Retry' })}
            </button>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onExit}>
              {t('common.back', { defaultValue: 'Back' })}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const reveal = state.lastReveal
    ? {
        trueAnswer: state.lastReveal.trueAnswer,
        you: {
          guess: state.lastReveal.guess,
          points: state.lastReveal.points,
          responseTimeMs: state.lastReveal.responseTimeMs,
          delta: state.lastReveal.delta,
          pctError: state.lastReveal.pctError,
        },
      }
    : null

  return (
    <>
      <PeakGuessBoard
        roundIndex={state.roundIndex}
        totalRounds={state.totalRounds}
        phase={state.phase}
        remainingMs={displayRemainingMs}
        prompt={state.currentPrompt}
        yourLabel={t('peakguess.youLabel', { defaultValue: 'You' })}
        yourTotalScore={state.totalScore}
        yourAltitudeMeters={state.altitudeMeters}
        yourSubmitted={state.phase !== 'guessing'}
        yourLockedGuess={state.lastReveal?.guess ?? null}
        reveal={reveal}
        submitting={submitting}
        errorNotice={guessError}
        onSubmitGuess={(g) => void handleSubmitGuess(g)}
        onNextRound={state.phase === 'reveal' ? () => void handleNextRound() : undefined}
        footerRight={
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            onClick={() => void startSession()}
          >
            {t('peakguess.newRunBtn', { defaultValue: 'New Climb' })}
          </button>
        }
      />

      {state.ended && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'var(--space-4)',
            background: 'rgba(7, 10, 16, 0.86)',
            backdropFilter: 'blur(6px)',
            zIndex: 10,
          }}
        >
          <div className="ac-panel ac-modal-panel" style={{ maxWidth: 460, width: '100%', maxHeight: '100%', overflowY: 'auto', textAlign: 'center', border: '1px solid rgba(56, 189, 248, 0.5)' }}>
            <ProgressReceipt gameId="peakguess" />
            <div className="ac-badge ac-badge--sandbox" style={{ marginBottom: 'var(--space-2)' }}>
              {t('peakguess.climbComplete', { defaultValue: 'CLIMB COMPLETE' })}
            </div>
            <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-2xl)' }}>
              {state.totalScore.toLocaleString()} / {(state.totalRounds * PEAKGUESS_MAX_ROUND_POINTS).toLocaleString()} {t('peakguess.ptsShort', { defaultValue: 'pts' })}
            </h2>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)' }}>
              ▲ {state.altitudeMeters.toLocaleString()}m {t('peakguess.altitudeReached', { defaultValue: 'altitude' })} · {formatTotalSeconds(state.totalResponseMs)}
            </p>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)' }}>
              {t('peakguess.practiceScoring', { defaultValue: 'Closer guesses earn more points. A round with no answer earns zero.' })}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 'var(--space-4)', textAlign: 'left' }}>
              {state.completedRounds.map((r) => (
                <div
                  key={r.roundIndex}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'var(--color-surface-raised)',
                    border: '1px solid var(--color-border)',
                    fontSize: '0.78rem',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.prompt.entity}
                    </strong>
                    <span className="ac-text-muted">
                      {r.guess === null
                        ? t('peakguess.practiceRoundTimedOut', {
                          answer: formatPeakValue(r.trueAnswer, r.prompt.unit),
                          defaultValue: 'Time ran out · Answer {{answer}}',
                        })
                        : `${formatPeakValue(r.guess, r.prompt.unit)} vs ${formatPeakValue(r.trueAnswer, r.prompt.unit)}`}
                    </span>
                  </div>
                  <strong style={{ fontFamily: 'var(--font-mono)', color: '#34d399', whiteSpace: 'nowrap' }}>
                    +{r.points}
                  </strong>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <button type="button" className="ac-btn ac-btn--primary" onClick={() => void startSession()}>
                {t('peakguess.playAgainBtn', { defaultValue: 'Climb Again' })}
              </button>
              {onPlayWithFriend && (
                <button type="button" className="ac-btn ac-btn--secondary" onClick={onPlayWithFriend}>
                  {t('gameHub.playWithFriendCta', { defaultValue: 'Play with a Friend (Invite Link)' })}
                </button>
              )}
              <button type="button" className="ac-btn ac-btn--ghost" onClick={onExit}>
                {t('common.back', { defaultValue: 'Back' })}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

import { ProgressReceipt } from '../components/ProgressActivity'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_GAME_ID,
  LEXIDUEL_MAX_GUESSES,
  LEXIDUEL_WORD_LENGTH,
  type LexiDuelPracticeState,
} from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { usePracticeActivity } from './usePracticeActivity'
import { LexiDuelBoard } from './LexiDuelBoard'
import { formatSolveSeconds } from './lexiduelFormat'

type LexiDuelPracticeProps = {
  onExit: () => void
  onPlayWithFriend?: () => void
}

export function LexiDuelPractice({ onExit, onPlayWithFriend }: LexiDuelPracticeProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<LexiDuelPracticeState | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [guessError, setGuessError] = useState<string | null>(null)
  const [errorNonce, setErrorNonce] = useState(0)
  const [displayRemainingMs, setDisplayRemainingMs] = useState(LEXIDUEL_DURATION_MS)
  const anchorRef = useRef<{ remainingMs: number; localTimeMs: number }>({
    remainingMs: LEXIDUEL_DURATION_MS,
    localTimeMs: Date.now(),
  })
  const timeoutRequestedRef = useRef<string | null>(null)

  const startRequestRef = useRef<AbortController | null>(null)
  const currentSessionId = useRef<string | null>(null)
  const { start, end } = usePracticeActivity(LEXIDUEL_GAME_ID)

  const startRound = useCallback(async () => {
    if (startRequestRef.current) return
    const controller = new AbortController()
    startRequestRef.current = controller
    currentSessionId.current = null
    end(false)
    setLoading(true)
    setLoadError(null)
    setGuessError(null)
    timeoutRequestedRef.current = null
    try {
      const res = await apiFetch<{ state: LexiDuelPracticeState }>('/api/lexiduel/practice/start', {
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
      trackActivity('load_failure', LEXIDUEL_GAME_ID)
      setLoadError(err instanceof ApiError ? err.message : 'Could not start LexiDuel practice round.')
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
      if (!cancelled) void startRound()
    })
    return () => {
      cancelled = true
      startRequestRef.current?.abort()
      startRequestRef.current = null
      currentSessionId.current = null
    }
  }, [startRound])

  const sessionId = state?.sessionId
  const ended = state?.ended
  useEffect(() => {
    if (sessionId) start()
  }, [sessionId, start])

  useEffect(() => {
    if (ended) end(true)
  }, [sessionId, ended, end])

  useEffect(() => {
    if (!state || state.ended) return
    const id = window.setInterval(() => {
      if (currentSessionId.current !== state.sessionId) return
      const elapsed = Date.now() - anchorRef.current.localTimeMs
      const rem = Math.max(0, anchorRef.current.remainingMs - elapsed)
      setDisplayRemainingMs(rem)
      if (rem === 0 && timeoutRequestedRef.current !== state.sessionId) {
        timeoutRequestedRef.current = state.sessionId
        void apiFetch<{ state: LexiDuelPracticeState }>('/api/lexiduel/practice/timeout', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.sessionId }),
        })
          .then((res) => {
            if (currentSessionId.current === state.sessionId) setState(res.state)
          })
          .catch(() => {})
      }
    }, 100)
    return () => window.clearInterval(id)
  }, [state])

  const handleSubmitGuess = useCallback(
    async (guess: string) => {
      if (!state || state.ended || submitting) return
      setSubmitting(true)
      setGuessError(null)
      try {
        const res = await apiFetch<{ state: LexiDuelPracticeState }>('/api/lexiduel/practice/guess', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.sessionId, guess }),
        })
        if (currentSessionId.current !== state.sessionId) return
        anchorRef.current = { remainingMs: res.state.remainingMs, localTimeMs: Date.now() }
        setDisplayRemainingMs(res.state.remainingMs)
        setState(res.state)
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Could not submit guess.'
        setGuessError(msg)
        setErrorNonce((n) => n + 1)
      } finally {
        setSubmitting(false)
      }
    },
    [state, submitting],
  )

  if (loading && !state) {
    return (
      <div className="ld-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 360, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>LexiDuel</h2>
          <p className="ac-text-muted" style={{ margin: 0 }}>
            {t('common.loading', { defaultValue: 'Loading…' })}
          </p>
        </div>
      </div>
    )
  }

  if (loadError || !state) {
    return (
      <div className="ld-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 400, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>LexiDuel</h2>
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)' }}>
            {loadError ?? 'Unable to load practice session.'}
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'center' }}>
            <button type="button" className="ac-btn ac-btn--primary" onClick={() => void startRound()}>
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

  return (
    <>
      <LexiDuelBoard
        wordLength={state.wordLength || LEXIDUEL_WORD_LENGTH}
        maxGuesses={state.maxGuesses || LEXIDUEL_MAX_GUESSES}
        guesses={state.guesses}
        status={state.status}
        solveTimeMs={state.solveTimeMs}
        remainingMs={displayRemainingMs}
        ended={state.ended}
        submitting={submitting}
        errorNotice={guessError}
        errorNonce={errorNonce}
        yourLabel={t('lexiduel.youLabel', { defaultValue: 'You' })}
        onSubmitGuess={(g) => void handleSubmitGuess(g)}
        footerRight={
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            onClick={() => void startRound()}
          >
            {t('lexiduel.newWordBtn', { defaultValue: 'New Word' })}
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
            background: 'rgba(7, 10, 16, 0.84)',
            backdropFilter: 'blur(6px)',
            zIndex: 10,
          }}
        >
          <div className="ld-result-card" style={{ maxHeight: '100%', overflowY: 'auto' }}>
            <ProgressReceipt gameId="lexiduel" />
            <div
              className="ac-badge"
              style={{
                background:
                  state.status === 'solved' ? 'rgba(6, 182, 212, 0.16)' : 'rgba(249, 115, 22, 0.16)',
                border:
                  state.status === 'solved'
                    ? '1px solid rgba(34, 211, 238, 0.5)'
                    : '1px solid rgba(249, 115, 22, 0.5)',
                color: state.status === 'solved' ? '#67e8f9' : '#fdba74',
                marginBottom: 'var(--space-2)',
              }}
            >
              {state.status === 'solved'
                ? t('lexiduel.practiceSolved', { defaultValue: 'WORD SOLVED' })
                : state.status === 'timeout'
                  ? t('lexiduel.timeUp', { defaultValue: 'TIME UP' })
                  : t('lexiduel.outOfGuesses', { defaultValue: 'OUT OF GUESSES' })}
            </div>

            <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-xl)' }}>
              {state.status === 'solved'
                ? t('lexiduel.solvedSummary', {
                    guesses: state.guesses.length,
                    time: formatSolveSeconds(state.solveTimeMs),
                    defaultValue: `Solved in ${state.guesses.length}/6 · ${formatSolveSeconds(state.solveTimeMs)}`,
                  })
                : t('lexiduel.letterScoreSummary', {
                    score: state.letterScore,
                    defaultValue: `Letter Score: ${state.letterScore}`,
                  })}
            </h2>

            {state.status !== 'solved' && (
              <p className="ac-text-muted" style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--font-size-sm)' }}>
                {t('lexiduel.practiceLetterScoring', {
                  defaultValue: 'Each matched letter counts once. A correct position earns 2 points and a misplaced match earns 1.',
                })}
              </p>
            )}

            {state.solutionWord && (
              <div>
                <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', marginTop: 'var(--space-2)' }}>
                  {t('lexiduel.targetWordLabel', { defaultValue: 'Hidden Word' })}
                </div>
                <div className="ld-solution-pill" data-testid="lexiduel-solution">
                  {Array.from(state.solutionWord).map((ch, idx) => (
                    <span key={idx} className="ld-solution-char">
                      {ch}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
              <button
                type="button"
                className="ac-btn ac-btn--primary"
                onClick={() => void startRound()}
              >
                {t('lexiduel.playAgainBtn', { defaultValue: 'Play Another Word' })}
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

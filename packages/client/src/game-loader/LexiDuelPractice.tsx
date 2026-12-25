import { useCallback, useEffect, useRef, useState } from 'react'
import { LEXIDUEL_GAME_ID, type LexiDuelPracticeMode, type LexiDuelPracticeState } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { useProgressReceipt } from '../components/ProgressActivity'
import { apiFetch, ApiError } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { LexiDuelBoard } from './LexiDuelBoard'
import { formatSolveSeconds } from './lexiduelFormat'
import {
  ensureDailyKey,
  practiceProfileKey,
  readPracticeProfile,
  recentPracticeResults,
  recordPracticeState,
  summarizePractice,
  utcPuzzleDate,
} from './lexiduelPracticeProfile'
import { usePracticeActivity } from './usePracticeActivity'
import './lexiduelPractice.css'

type LexiDuelPracticeProps = {
  onExit: () => void
  onPlayWithFriend?: () => void
}

type PracticeResponse = { state: LexiDuelPracticeState }

const MODES = [
  { id: 'free', label: 'Free Practice', description: 'Six guesses. No time limit.' },
  { id: 'classic', label: 'Timed Classic', description: 'Six guesses in three minutes.' },
  { id: 'daily', label: 'Daily Puzzle', description: 'One shared word each day, with no timer. Resets at midnight UTC.' },
] as const

const RESULT_LABELS = { solved: 'Solved', exhausted: 'Out of guesses', timeout: 'Time up' }

export function LexiDuelPractice(props: LexiDuelPracticeProps) {
  const { user } = useAuth()
  const profileKey = practiceProfileKey(user?.id ?? 'guest')
  return <PracticeSession key={profileKey} {...props} profileKey={profileKey} />
}

function PracticeSession({ onExit, onPlayWithFriend, profileKey }: LexiDuelPracticeProps & { profileKey: string }) {
  const [profile, setProfile] = useState(() => readPracticeProfile(profileKey))
  const [today, setToday] = useState(utcPuzzleDate)
  const [state, setState] = useState<LexiDuelPracticeState | null>(null)
  const [loading, setLoading] = useState<LexiDuelPracticeMode | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [guessError, setGuessError] = useState<string | null>(null)
  const [errorNonce, setErrorNonce] = useState(0)
  const [displayRemainingMs, setDisplayRemainingMs] = useState(0)
  const [receiptId, setReceiptId] = useState<string>()
  const [timeoutFailed, setTimeoutFailed] = useState(false)
  const [sessionExpired, setSessionExpired] = useState(false)
  const profileRef = useRef(profile)
  const startRequest = useRef<AbortController | null>(null)
  const roundRequest = useRef<AbortController | null>(null)
  const currentSessionId = useRef<string | null>(null)
  const deadline = useRef(0)
  const nextTimeoutAttempt = useRef(0)
  const timeoutFailures = useRef(0)
  const { start, end } = usePracticeActivity(LEXIDUEL_GAME_ID)
  const receipt = useProgressReceipt(LEXIDUEL_GAME_ID, receiptId)

  const updateProfile = useCallback((next: typeof profile) => {
    profileRef.current = next
    setProfile(next)
  }, [])

  const applyState = useCallback((next: LexiDuelPracticeState) => {
    currentSessionId.current = next.sessionId
    deadline.current = Date.now() + next.remainingMs
    setDisplayRemainingMs(next.remainingMs)
    setState(next)
    const stored = recordPracticeState(profileKey, profileRef.current, next)
    updateProfile(stored.profile)
    if (next.ended) end(true)
    if (stored.newResultId) setReceiptId(stored.newResultId)
  }, [end, profileKey, updateProfile])

  useEffect(() => {
    function syncProfile(event: StorageEvent) {
      if (event.key !== profileKey && event.key !== null) return
      const latest = readPracticeProfile(profileKey)
      updateProfile(latest)
      const attempt = latest.daily
      if (attempt?.sessionId === currentSessionId.current) {
        setState((previous) => (
          attempt && !previous?.ended && (attempt.ended || attempt.guesses.length > (previous?.guesses.length ?? 0))
            ? attempt
            : previous
        ))
        if (attempt?.ended) end(false)
      }
    }
    const clockId = window.setInterval(() => setToday(utcPuzzleDate()), 1000)
    window.addEventListener('storage', syncProfile)
    return () => {
      window.clearInterval(clockId)
      window.removeEventListener('storage', syncProfile)
      startRequest.current?.abort()
      roundRequest.current?.abort()
      currentSessionId.current = null
    }
  }, [end, profileKey, updateProfile])

  const startRound = useCallback(async (mode: LexiDuelPracticeMode) => {
    if (startRequest.current) return
    const controller = new AbortController()
    startRequest.current = controller
    roundRequest.current?.abort()
    roundRequest.current = null
    currentSessionId.current = null
    end(false)
    setState(null)
    setLoading(mode)
    setLoadError(null)
    setGuessError(null)
    setSubmitting(false)
    setTimeoutFailed(false)
    setSessionExpired(false)
    setReceiptId(undefined)
    nextTimeoutAttempt.current = 0
    timeoutFailures.current = 0
    try {
      const todayAtStart = utcPuzzleDate()
      setToday(todayAtStart)
      const latest = readPracticeProfile(profileKey, profileRef.current)
      const daily = latest.daily?.dailyDate === todayAtStart ? latest.daily : undefined
      if (mode === 'daily' && daily?.ended) {
        applyState(daily)
        return
      }
      const dailyProfile = mode === 'daily' ? ensureDailyKey(profileKey, latest) : undefined
      if (dailyProfile) updateProfile(dailyProfile)
      const { state: next } = await apiFetch<PracticeResponse>('/api/lexiduel/practice/start', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          recentWords: recentPracticeResults(latest).slice(0, 50).map((result) => result.word),
          ...(dailyProfile ? {
            dailyKey: dailyProfile.dailyKey,
            resumeDate: daily?.dailyDate,
            resumeGuesses: daily?.guesses.map((row) => row.guess),
          } : {}),
        }),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!next.ended) start()
      applyState(next)
    } catch (error) {
      if (controller.signal.aborted) return
      trackActivity('load_failure', LEXIDUEL_GAME_ID)
      setLoadError(error instanceof ApiError ? error.message : 'Could not start a practice round. Choose a mode to retry.')
    } finally {
      if (!controller.signal.aborted) {
        startRequest.current = null
        setLoading(null)
      }
    }
  }, [applyState, end, profileKey, start, updateProfile])

  const requestTimeout = useCallback(async (sessionId: string) => {
    if (roundRequest.current || currentSessionId.current !== sessionId) return
    const controller = new AbortController()
    roundRequest.current = controller
    setTimeoutFailed(false)
    try {
      const { state: next } = await apiFetch<PracticeResponse>('/api/lexiduel/practice/timeout', {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      timeoutFailures.current = 0
      setGuessError(null)
      applyState(next)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.status === 404) {
        setSessionExpired(true)
        setGuessError(error.message)
      } else {
        nextTimeoutAttempt.current = Date.now() + 2000
        timeoutFailures.current += 1
        if (timeoutFailures.current >= 3) {
          setTimeoutFailed(true)
          setGuessError('Could not confirm the result. Retry to reveal the word.')
        }
      }
    } finally {
      if (roundRequest.current === controller) roundRequest.current = null
    }
  }, [applyState])

  useEffect(() => {
    if (state?.mode !== 'classic' || state.ended || sessionExpired) return
    const sessionId = state.sessionId
    const timer = window.setInterval(() => {
      const now = Date.now()
      const remaining = Math.max(0, deadline.current - now)
      setDisplayRemainingMs(remaining)
      if (remaining === 0 && !timeoutFailed && now >= nextTimeoutAttempt.current) void requestTimeout(sessionId)
    }, 100)
    return () => window.clearInterval(timer)
  }, [state, requestTimeout, sessionExpired, timeoutFailed])

  const submitGuess = useCallback(async (guess: string) => {
    if (!state || state.ended || roundRequest.current || currentSessionId.current !== state.sessionId
      || (state.mode === 'classic' && Date.now() >= deadline.current)) return
    const controller = new AbortController()
    roundRequest.current = controller
    setSubmitting(true)
    setGuessError(null)
    try {
      const { state: next } = await apiFetch<PracticeResponse>('/api/lexiduel/practice/guess', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.sessionId, guess }),
        signal: controller.signal,
      })
      if (!controller.signal.aborted) applyState(next)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ApiError) {
        if (error.status === 404 && state.mode === 'daily') {
          void startRound('daily')
          return
        }
        if (error.status === 404) setSessionExpired(true)
        const recoveredState = error.data?.state as LexiDuelPracticeState | undefined
        if (recoveredState?.sessionId === state.sessionId) {
          applyState(recoveredState)
          if (recoveredState.ended) return
        }
      }
      setGuessError(error instanceof ApiError ? error.message : 'Could not submit guess. Try again.')
      setErrorNonce((previous) => previous + 1)
    } finally {
      if (roundRequest.current === controller) {
        roundRequest.current = null
        setSubmitting(false)
      }
    }
  }, [applyState, startRound, state])

  const showModes = () => {
    roundRequest.current?.abort()
    roundRequest.current = null
    currentSessionId.current = null
    end(false)
    setState(null)
    setReceiptId(undefined)
    setToday(utcPuzzleDate())
  }

  if (state) {
    const modeLabel = MODES.find(({ id }) => id === state.mode)?.label ?? 'Practice'
    const classic = state.mode === 'classic'
    return (
      <LexiDuelBoard
        key={state.sessionId}
        wordLength={state.wordLength}
        maxGuesses={state.maxGuesses}
        guesses={state.guesses}
        status={state.status}
        solveTimeMs={classic ? state.solveTimeMs : null}
        remainingMs={classic && !state.ended ? displayRemainingMs : undefined}
        ended={state.ended}
        submitting={submitting}
        inputLocked={sessionExpired || (classic && displayRemainingMs === 0)}
        errorNotice={guessError}
        errorNonce={errorNonce}
        infoNotice={classic && !state.ended && !guessError && displayRemainingMs === 0 ? 'Confirming result…' : undefined}
        yourLabel="Practice"
        yourLetterScore={state.letterScore}
        modeLabel={classic ? modeLabel : modeLabel + ' · Untimed'}
        solutionWord={state.solutionWord}
        solutionDefinition={state.solutionDefinition}
        onSubmitGuess={(guess) => void submitGuess(guess)}
        footerRight={
          <div className="ld-practice__footer">
            {receipt}
            <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={showModes}>Modes</button>
            {timeoutFailed && (
              <button type="button" className="ac-btn ac-btn--secondary ac-btn--sm" onClick={() => void requestTimeout(state.sessionId)}>
                Retry result
              </button>
            )}
            {((state.ended && state.mode !== 'daily') || sessionExpired) && (
              <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void startRound(state.mode)}>
                {state.status === 'timeout' ? 'Try again' : 'New word'}
              </button>
            )}
          </div>
        }
      />
    )
  }

  const stats = summarizePractice(profile, today)
  const maxDistribution = Math.max(1, ...stats.distribution)
  const daily = profile.daily?.dailyDate === today ? profile.daily : undefined

  return (
    <div className="ld-root ld-practice">
      <div className="ld-practice__content">
        <header className="ld-practice__heading">
          <div>
            <h1>LexiDuel Practice</h1>
            <p>Find the five-letter word.</p>
          </div>
          <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={onExit}>Back</button>
        </header>
        {loadError && <p className="ld-practice__error" role="alert">{loadError}</p>}
        <div className="ld-practice__layout">
          <section className="ld-practice__modes" aria-label="Practice modes">
            {MODES.map((mode) => (
              <button
                type="button"
                key={mode.id}
                className="ld-practice__mode"
                disabled={loading !== null}
                onClick={() => void startRound(mode.id)}
              >
                <strong>{mode.label}</strong>
                <span>{mode.description}</span>
                <span className="ld-practice__mode-action">
                  {loading === mode.id ? 'Loading…' : mode.id === 'daily' && daily
                    ? (daily.ended ? 'View result' : 'Resume')
                    : 'Play'}
                </span>
              </button>
            ))}
            {onPlayWithFriend && (
              <button type="button" className="ac-btn ac-btn--secondary" onClick={onPlayWithFriend}>Challenge a friend</button>
            )}
          </section>
          <section className="ld-practice__stats" aria-labelledby="ld-practice-stats">
            <div className="ld-practice__stats-title">
              <h2 id="ld-practice-stats">Your stats</h2>
              <span>On this browser</span>
            </div>
            <dl className="ld-practice__numbers">
              <div><dt>Played</dt><dd>{stats.played}</dd></div>
              <div><dt>Solve rate</dt><dd>{stats.played ? Math.round(100 * stats.solved / stats.played) : 0}%</dd></div>
              <div><dt>Avg. guesses per solve</dt><dd>{stats.averageAttempts?.toFixed(1) ?? '—'}</dd></div>
              <div><dt>Daily streak</dt><dd>{stats.streak}</dd></div>
              <div><dt>Best streak</dt><dd>{stats.bestStreak}</dd></div>
              <div><dt>Best Classic time</dt><dd>{formatSolveSeconds(stats.bestClassicTimeMs)}</dd></div>
            </dl>
            <h3>Guesses to solve</h3>
            <ol className="ld-practice__distribution">
              {stats.distribution.map((total, index) => (
                <li key={index}>
                  <span aria-label={(index + 1) + ' guesses'}>{index + 1}</span>
                  <meter min={0} max={maxDistribution} value={total} aria-label={total + ' solved'} />
                  <span aria-hidden="true">{total}</span>
                </li>
              ))}
            </ol>
            <h3>Recent results</h3>
            {stats.recent.length === 0 ? <p>No completed puzzles yet.</p> : (
              <ul className="ld-practice__recent">
                {stats.recent.map((result, index) => (
                  <li key={result.finishedAt + '-' + index}>
                    <strong>{result.word}</strong>
                    <span>{MODES.find(({ id }) => id === result.mode)?.label}</span>
                    <span>{result.status === 'solved' ? 'Solved in ' + result.guesses : RESULT_LABELS[result.status]}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

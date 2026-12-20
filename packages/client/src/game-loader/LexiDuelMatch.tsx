import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_MAX_GUESSES,
  LEXIDUEL_WORD_LENGTH,
  type LexiDuelEndedPayload,
  type LexiDuelErrorPayload,
  type LexiDuelStatePayload,
  type MatchedPayload,
} from '@derasarium/shared'
import { LexiDuelBoard } from './LexiDuelBoard'
import { formatSolveSeconds } from './lexiduelFormat'

type LexiDuelMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: LexiDuelStatePayload | null
  ended: LexiDuelEndedPayload | null
  error: LexiDuelErrorPayload | null
  errorNonce: number
  locked?: boolean
  onSubmitGuess: (matchId: string, guess: string) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string) => void
}

export function LexiDuelMatch({
  match,
  state,
  ended,
  error,
  errorNonce,
  locked = false,
  onSubmitGuess,
  onForfeit,
  onSync,
}: LexiDuelMatchProps) {
  const { t } = useTranslation()
  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const [displayRemainingMs, setDisplayRemainingMs] = useState<number>(LEXIDUEL_DURATION_MS)
  const anchorRef = useRef<{ remainingMs: number; localTimeMs: number }>({
    remainingMs: LEXIDUEL_DURATION_MS,
    localTimeMs: Date.now(),
  })

  useEffect(() => {
    if (!state) {
      onSync(match.matchId)
    }
  }, [match.matchId, state, onSync])

  useEffect(() => {
    if (!state) return
    anchorRef.current = {
      remainingMs: state.remainingMs,
      localTimeMs: Date.now(),
    }
    setDisplayRemainingMs(state.remainingMs)
  }, [state])

  // Smooth client display clock anchored to authoritative server remainingMs
  useEffect(() => {
    if (!state || state.ended || ended || locked) return
    const id = window.setInterval(() => {
      const elapsed = Date.now() - anchorRef.current.localTimeMs
      setDisplayRemainingMs(Math.max(0, anchorRef.current.remainingMs - elapsed))
    }, 100)
    return () => window.clearInterval(id)
  }, [state, ended, locked])

  useEffect(() => {
    setConfirmForfeit(false)
  }, [match.matchId])

  useEffect(() => {
    if (!confirmForfeit) return
    const timer = window.setTimeout(() => setConfirmForfeit(false), 4_000)
    return () => window.clearTimeout(timer)
  }, [confirmForfeit])

  if (!state) {
    return (
      <div className="ld-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 360, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>LexiDuel</h2>
          <p className="ac-text-muted" style={{ margin: 0 }}>
            {t('lexiduel.syncingMatch', { defaultValue: 'Syncing seeded duel with server…' })}
          </p>
        </div>
      </div>
    )
  }

  const yourName = state.yourSeat === 'p1' ? state.p1Username : state.p2Username
  const oppName = state.yourSeat === 'p1' ? state.p2Username : state.p1Username

  const isEnded = Boolean(state.ended || ended || locked)

  let infoNotice: string | null = null
  if (ended?.solutionWord) {
    infoNotice =
      state.yourStatus === 'solved'
        ? t('lexiduel.revealSolvedWord', {
            word: ended.solutionWord,
            defaultValue: `Solved! Word: ${ended.solutionWord}`,
          })
        : t('lexiduel.revealWord', {
            word: ended.solutionWord,
            defaultValue: `Word: ${ended.solutionWord}`,
          })
  } else if (!isEnded) {
    if (state.yourStatus === 'solved') {
      infoNotice = t('lexiduel.waitingAfterSolve', {
        guesses: state.yourGuesses.length,
        time: formatSolveSeconds(state.yourSolveTimeMs),
        opponent: oppName,
        defaultValue: `Solved in ${state.yourGuesses.length} (${formatSolveSeconds(state.yourSolveTimeMs)}) — waiting for ${oppName}…`,
      })
    } else if (state.yourStatus === 'exhausted') {
      infoNotice = t('lexiduel.waitingAfterExhaust', {
        opponent: oppName,
        defaultValue: `All guesses used — waiting for ${oppName}…`,
      })
    }
  }

  return (
    <LexiDuelBoard
      wordLength={state.wordLength || LEXIDUEL_WORD_LENGTH}
      maxGuesses={state.maxGuesses || LEXIDUEL_MAX_GUESSES}
      guesses={state.yourGuesses}
      status={state.yourStatus}
      solveTimeMs={state.yourSolveTimeMs}
      remainingMs={displayRemainingMs}
      ended={isEnded}
      errorNotice={error?.message ?? null}
      errorNonce={errorNonce}
      infoNotice={infoNotice}
      yourLabel={`${yourName} (${t('lexiduel.youLabel', { defaultValue: 'You' })})`}
      opponent={{
        username: oppName,
        status: state.opponentStatus,
        rows: state.opponentRows,
        solveTimeMs: state.opponentSolveTimeMs,
      }}
      onSubmitGuess={(guess) => onSubmitGuess(match.matchId, guess)}
      footerRight={
        !isEnded ? (
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            style={
              confirmForfeit
                ? { borderColor: '#ef4444', color: '#fca5a5', background: 'rgba(239, 68, 68, 0.14)' }
                : undefined
            }
            onClick={() => {
              if (!confirmForfeit) {
                setConfirmForfeit(true)
                return
              }
              setConfirmForfeit(false)
              onForfeit(match.matchId)
            }}
          >
            {confirmForfeit
              ? t('lexiduel.confirmForfeit', { defaultValue: 'Confirm Forfeit?' })
              : t('lexiduel.forfeitBtn', { defaultValue: 'Forfeit' })}
          </button>
        ) : null
      }
    />
  )
}

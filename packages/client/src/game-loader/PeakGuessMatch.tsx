import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PEAKGUESS_ROUND_MS,
  type MatchedPayload,
  type PeakGuessEndedPayload,
  type PeakGuessErrorPayload,
  type PeakGuessStatePayload,
} from '@derasarium/shared'
import { PeakGuessBoard } from './PeakGuessBoard'

type PeakGuessMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: PeakGuessStatePayload | null
  ended: PeakGuessEndedPayload | null
  error: PeakGuessErrorPayload | null
  locked?: boolean
  onSubmitGuess: (matchId: string, roundIndex: number, guess: number) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string) => void
}

export function PeakGuessMatch({
  match,
  state,
  ended,
  error,
  locked = false,
  onSubmitGuess,
  onForfeit,
  onSync,
}: PeakGuessMatchProps) {
  const { t } = useTranslation()
  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const [displayRemainingMs, setDisplayRemainingMs] = useState(PEAKGUESS_ROUND_MS)
  const anchorRef = useRef<{ remainingMs: number; localTimeMs: number }>({
    remainingMs: PEAKGUESS_ROUND_MS,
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
      <div className="pg-root" style={{ justifyContent: 'center' }}>
        <div className="ac-panel" style={{ textAlign: 'center', maxWidth: 360, width: '100%' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>PeakGuess</h2>
          <p className="ac-text-muted" style={{ margin: 0 }}>
            {t('peakguess.syncingMatch', { defaultValue: 'Syncing summit duel with server…' })}
          </p>
        </div>
      </div>
    )
  }

  const isP1 = state.yourSeat === 'p1'
  const yourName = isP1 ? state.p1Username : state.p2Username
  const oppName = isP1 ? state.p2Username : state.p1Username

  const isEnded = Boolean(state.ended || ended || locked)
  const revealSource = state.lastReveal ?? ended?.rounds.at(-1) ?? null

  const reveal = revealSource
    ? {
        trueAnswer: revealSource.trueAnswer,
        you: isP1 ? revealSource.p1 : revealSource.p2,
        opponent: isP1 ? revealSource.p2 : revealSource.p1,
        opponentUsername: oppName,
      }
    : null

  return (
    <PeakGuessBoard
      roundIndex={state.roundIndex}
      totalRounds={state.totalRounds}
      phase={isEnded ? 'ended' : state.phase}
      remainingMs={displayRemainingMs}
      prompt={state.currentPrompt}
      yourLabel={`${yourName} (${t('peakguess.youLabel', { defaultValue: 'You' })})`}
      yourTotalScore={state.yourTotalScore}
      yourAltitudeMeters={state.yourAltitudeMeters}
      yourSubmitted={state.yourSubmitted}
      yourLockedGuess={state.yourLockedGuess}
      opponent={{
        username: oppName,
        totalScore: state.opponentTotalScore,
        altitudeMeters: state.opponentAltitudeMeters,
        submitted: state.opponentSubmitted,
      }}
      reveal={reveal}
      locked={isEnded}
      errorNotice={error?.message ?? null}
      onSubmitGuess={(guess) => onSubmitGuess(match.matchId, state.roundIndex, guess)}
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
              ? t('peakguess.confirmForfeit', { defaultValue: 'Confirm Forfeit?' })
              : t('peakguess.forfeitBtn', { defaultValue: 'Forfeit' })}
          </button>
        ) : null
      }
    />
  )
}

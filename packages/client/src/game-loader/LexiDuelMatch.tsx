import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  LexiDuelEndedPayload,
  LexiDuelErrorPayload,
  LexiDuelForfeitPayload,
  LexiDuelGuessPayload,
  LexiDuelStatePayload,
  MatchedPayload,
} from '@derasarium/shared'
import { LexiDuelBoard } from './LexiDuelBoard'
import { formatSolveSeconds } from './lexiduelFormat'

const RESYNC_MS = 1_500

type LexiDuelMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: LexiDuelStatePayload | null
  ended: LexiDuelEndedPayload | null
  error: LexiDuelErrorPayload | null
  errorNonce: number
  connected?: boolean
  locked?: boolean
  onSubmitGuess: (payload: LexiDuelGuessPayload) => void
  onForfeit: (payload: LexiDuelForfeitPayload) => void
  onSync: (matchId: string) => void
}

type PendingGuess = {
  payload: LexiDuelGuessPayload
  errorNonce: number
}

function getClock(state: LexiDuelStatePayload | null, elapsed = 0) {
  if (!state) return { startsInMs: 0, remainingMs: 0 }
  const untilStart = state.startsAtMs - state.serverTimeMs
  const startsInMs = Math.max(0, untilStart - elapsed)
  const remainingMs = Math.max(0, state.remainingMs - Math.max(0, elapsed - Math.max(0, untilStart)))
  return { startsInMs, remainingMs }
}

function getRoundNotice(state: LexiDuelStatePayload) {
  const count = state.yourGuesses.length
  const opponentCount = state.opponentRows.length

  if (state.yourStatus === 'solved') {
    return `Solved in ${count} · ${formatSolveSeconds(state.yourSolveTimeMs)}. Waiting for the opponent.`
  }
  if (state.yourStatus === 'exhausted') return 'All guesses used. Waiting for the opponent.'
  if (state.opponentStatus === 'solved') {
    const fasterTarget = opponentCount - 1
    if (count < fasterTarget) return `Opponent solved in ${opponentCount}. Solve in ${fasterTarget} or fewer to win.`
    if (count < opponentCount) return `Opponent solved in ${opponentCount}. Equal guesses go to the faster solve.`
    return `Opponent solved in ${opponentCount}. Fewer guesses win.`
  }
  if (state.opponentStatus === 'exhausted') return 'Opponent used all guesses. A solve wins. If neither solves, higher letter score wins.'
  return 'Solve in fewer guesses. If tied, faster solve wins. If neither solves, higher letter score wins.'
}

export function LexiDuelMatch(props: LexiDuelMatchProps) {
  const ended = props.ended?.matchId === props.match.matchId ? props.ended : null
  const state = ended?.finalState ?? (props.state?.matchId === props.match.matchId ? props.state : null)
  return <LexiDuelRound key={`${props.match.matchId}/${state?.roundId ?? ''}`} {...props} ended={ended} state={state} />
}

function LexiDuelRound({
  match,
  state,
  ended,
  error,
  errorNonce,
  connected = true,
  locked = false,
  onSubmitGuess,
  onForfeit,
  onSync,
}: LexiDuelMatchProps) {
  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const [forfeiting, setForfeiting] = useState(false)
  const [pending, setPending] = useState<PendingGuess | null>(null)
  const pendingRef = useRef<PendingGuess | null>(null)
  const retryRef = useRef<LexiDuelGuessPayload | null>(null)
  const [awaitingSync, setAwaitingSync] = useState(false)
  const [retryNotice, setRetryNotice] = useState(false)
  const latestState = useRef(state)
  const disconnectedState = useRef<LexiDuelStatePayload | null>(null)
  const [clock, setClock] = useState(() => getClock(state))
  const clockAnchor = useRef(performance.now())
  const isEnded = Boolean(state?.ended || ended || locked)
  const roundId = state?.roundId
  const needsSync = !state || awaitingSync || clock.remainingMs <= 0

  useLayoutEffect(() => {
    latestState.current = state
    if (!connected && !isEnded) {
      disconnectedState.current = state
      setAwaitingSync(true)
    } else if (state && state !== disconnectedState.current) {
      disconnectedState.current = null
      setAwaitingSync(false)
    }
  }, [connected, isEnded, state])

  useLayoutEffect(() => {
    clockAnchor.current = performance.now()
    setClock(getClock(state))
    if (!state || isEnded) return
    const timer = window.setInterval(() => {
      setClock(getClock(state, performance.now() - clockAnchor.current))
    }, 100)
    return () => window.clearInterval(timer)
  }, [state, isEnded])

  useEffect(() => {
    if (!connected || isEnded || !needsSync) return
    onSync(match.matchId)
    const timer = window.setInterval(() => onSync(match.matchId), RESYNC_MS)
    return () => window.clearInterval(timer)
  }, [connected, isEnded, match.matchId, needsSync, onSync])

  const clearPending = useCallback(() => {
    pendingRef.current = null
    setPending(null)
  }, [])

  useEffect(() => {
    if (!pending || !state) return
    if (isEnded || state.yourStatus !== 'playing' || state.yourGuesses.length > pending.payload.guessIndex) {
      retryRef.current = null
      clearPending()
      return
    }
    if (error?.matchId === match.matchId && errorNonce !== pending.errorNonce) {
      retryRef.current = null
      clearPending()
    }
  }, [clearPending, error, errorNonce, isEnded, match.matchId, pending, state])

  useEffect(() => {
    if (!pending || !connected || isEnded) return
    let syncBaseline: LexiDuelStatePayload | null = null
    let syncAttempts = 0
    const timer = window.setInterval(() => {
      if (pendingRef.current !== pending) return
      if ((syncBaseline && latestState.current !== syncBaseline) || syncAttempts >= 3) {
        retryRef.current = pending.payload
        clearPending()
        setRetryNotice(true)
        return
      }
      syncBaseline = latestState.current
      syncAttempts += 1
      onSync(match.matchId)
    }, RESYNC_MS)
    return () => window.clearInterval(timer)
  }, [clearPending, connected, isEnded, match.matchId, onSync, pending])

  useEffect(() => {
    if (!confirmForfeit) return
    const timer = window.setTimeout(() => setConfirmForfeit(false), 4_000)
    return () => window.clearTimeout(timer)
  }, [confirmForfeit])

  useEffect(() => {
    if (!forfeiting || !connected || isEnded) return
    const timer = window.setTimeout(() => {
      onSync(match.matchId)
      setForfeiting(false)
    }, RESYNC_MS)
    return () => window.clearTimeout(timer)
  }, [connected, forfeiting, isEnded, match.matchId, onSync])

  useEffect(() => {
    const retry = retryRef.current
    if (!state || !retry || state.yourGuesses.length <= retry.guessIndex) return
    retryRef.current = null
    setRetryNotice(false)
  }, [state])

  if (!state) {
    return (
      <div className="ld-root ld-root--sync">
        <div className="ld-sync" role="status">
          <h2>LexiDuel</h2>
          <p>{connected ? 'Syncing the duel…' : 'Reconnecting to the duel…'}</p>
        </div>
      </div>
    )
  }

  const yourName = state.yourSeat === 'p1' ? state.p1Username : state.p2Username
  const opponentName = state.yourSeat === 'p1' ? state.p2Username : state.p1Username
  const inputLocked = !connected || awaitingSync || forfeiting
  const canForfeit = !isEnded && state.yourStatus === 'playing' && !pending && !inputLocked
    && clock.startsInMs === 0 && clock.remainingMs > 0

  let infoNotice: string | null = null
  if (!isEnded) {
    if (!connected) infoNotice = 'Reconnecting. Your draft is saved.'
    else if (awaitingSync) infoNotice = 'Syncing your board…'
    else if (forfeiting) infoNotice = 'Confirming forfeit…'
    else if (clock.remainingMs <= 0) infoNotice = 'Time up. Waiting for the result…'
    else if (pending) infoNotice = 'Checking your guess…'
    else if (retryNotice) infoNotice = 'Guess unconfirmed. Press Enter to submit again.'
    else infoNotice = getRoundNotice(state)
  }

  return (
    <LexiDuelBoard
      wordLength={state.wordLength}
      maxGuesses={state.maxGuesses}
      guesses={state.yourGuesses}
      status={state.yourStatus}
      solveTimeMs={state.yourSolveTimeMs}
      yourLetterScore={state.yourLetterScore}
      remainingMs={clock.remainingMs}
      startsInMs={clock.startsInMs}
      ended={isEnded}
      submitting={Boolean(pending)}
      inputLocked={inputLocked}
      errorNotice={connected && !pending && error?.matchId === match.matchId ? error.message : null}
      errorNonce={errorNonce}
      infoNotice={infoNotice}
      yourLabel={yourName}
      solutionWord={ended?.solutionWord}
      opponent={{
        username: opponentName,
        status: state.opponentStatus,
        rows: state.opponentRows,
        solveTimeMs: state.opponentSolveTimeMs,
        letterScore: state.opponentLetterScore,
      }}
      onSubmitGuess={(guess) => {
        const now = getClock(state, performance.now() - clockAnchor.current)
        if (isEnded || inputLocked || pendingRef.current || state.yourStatus !== 'playing'
          || now.startsInMs > 0 || now.remainingMs <= 0 || !roundId) return
        const guessIndex = state.yourGuesses.length
        const retry = retryRef.current
        const payload = retry?.guess === guess && retry.guessIndex === guessIndex ? retry : {
          matchId: match.matchId,
          roundId,
          guess,
          guessIndex,
          submissionId: crypto.randomUUID(),
        }
        const request = { payload, errorNonce }
        pendingRef.current = request
        retryRef.current = null
        setRetryNotice(false)
        setConfirmForfeit(false)
        setPending(request)
        onSubmitGuess(payload)
      }}
      footerRight={canForfeit && (
        <button
          type="button"
          className={`ld-forfeit${confirmForfeit ? ' ld-forfeit--confirm' : ''}`}
          onClick={() => {
            if (!confirmForfeit) {
              setConfirmForfeit(true)
              return
            }
            setConfirmForfeit(false)
            setForfeiting(true)
            onForfeit({ matchId: match.matchId, roundId: state.roundId })
          }}
        >
          {confirmForfeit ? 'Confirm forfeit' : 'Forfeit'}
        </button>
      )}
    />
  )
}

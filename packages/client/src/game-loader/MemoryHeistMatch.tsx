import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  MEMORY_HEIST_ROUNDS,
  type MatchedPayload,
  type MemoryHeistAnswerChoice,
  type MemoryHeistEndedPayload,
  type MemoryHeistErrorPayload,
  type MemoryHeistSeat,
  type MemoryHeistStatePayload,
} from '@derasarium/shared'
import { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'
import { HeistCaseReview, HeistStage, type HeistView } from './HeistStage'
import { useHeistArtwork } from './HeistArtwork'
import { heistSeconds } from '../lib/heistProgress'

type MemoryHeistMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: MemoryHeistStatePayload | null
  ended: MemoryHeistEndedPayload | null
  error: MemoryHeistErrorPayload | null
  locked?: boolean
  tournament?: boolean
  onSubmitAnswer: (matchId: string, roundIndex: number, answer: MemoryHeistAnswerChoice) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string, received?: string) => void
}


export function MemoryHeistMatchReport({ ended, seat, tournament = false }: { ended: MemoryHeistEndedPayload; seat: MemoryHeistSeat; tournament?: boolean }) {
  const you = ended[seat]
  const opponent = ended[seat === 'p1' ? 'p2' : 'p1']
  const winner = ended.winnerSeat ? ended[ended.winnerSeat] : null
  const loser = winner === you ? opponent : you
  const explanation = ended.reason !== 'completed' ? (
    ended.reason === 'forfeit' ? `${loser.username} forfeited the heist.` : `${loser.username} disconnected.`
  ) : !winner ? 'Draw. Both players tied on correct clues and time on correct answers.'
    : winner.correctCount !== loser.correctCount ? `${winner.username} won with more correct clues (${winner.correctCount} to ${loser.correctCount}).`
    : `${winner.username} won the accuracy tie with faster correct answers (${heistSeconds(winner.correctAnswerMs)} to ${heistSeconds(loser.correctAnswerMs)}).`
  return (
    <div data-testid="memory-heist-match-summary" className="heist-match-report">
      <HeistCaseReview rounds={ended.rounds} players={[
        { name: 'You', correct: you.correctCount, correctMs: you.correctAnswerMs },
        { name: opponent.username, correct: opponent.correctCount, correctMs: opponent.correctAnswerMs },
      ]} total={you.totalRounds} seat={seat} explanation={explanation} regulationRounds={tournament ? MEMORY_HEIST_ROUNDS : you.totalRounds} />
    </div>
  )
}

export function MemoryHeistMatch(props: MemoryHeistMatchProps) {
  return <LiveHeist key={props.match.matchId} {...props} />
}

function LiveHeist({
  match, state, ended, error, locked = false, tournament = false, onSubmitAnswer, onForfeit, onSync,
}: MemoryHeistMatchProps) {
  const [engine] = useState(() => {
    const renderer = new MemoryHeistEngine(1)
    renderer.pvpMode = true
    renderer.cleanStage = true
    renderer.showRevealPins = false
    return renderer
  })
  const { artwork, retry } = useHeistArtwork(engine)
  const [remaining, setRemaining] = useState(0)
  const pending = useRef<number | null>(null)
  const [confirm, setConfirm] = useState(false)
  const round = state?.roundIndex
  const phase = state?.phase

  useEffect(() => {
    if (state) return
    // The initial frame and rebind state are pushed. Requesting the same large
    // frame on mount can queue duplicates ahead of the clock-start message.
    const recovery = window.setTimeout(() => onSync(match.matchId), 20_000)
    return () => window.clearTimeout(recovery)
  }, [state, match.matchId, onSync])

  useLayoutEffect(() => {
    if (!state) return
    const anchor = performance.now()
    engine.applyPvpState(state)
    const update = () => setRemaining(state.deliveryId ? state.remainingMs : Math.max(0, state.remainingMs - (performance.now() - anchor)))
    setRemaining(state.remainingMs)
    const timer = window.setInterval(update, 80)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [state, engine])

  useLayoutEffect(() => {
    engine.reticleX = 0.5
    engine.reticleY = 0.5
  }, [round, engine])

  useEffect(() => {
    if (error || phase !== 'question') pending.current = null
  }, [error, phase])

  useEffect(() => {
    if (!confirm) return
    const timer = window.setTimeout(() => setConfirm(false), 4000)
    return () => clearTimeout(timer)
  }, [confirm])

  if (ended && state) return (
    <div className="heist-shell heist-result">
      <MemoryHeistMatchReport ended={ended} seat={state.yourSeat} tournament={tournament} />
    </div>
  )
  if (!state) return <p className="heist-wait" role="status">Syncing the match briefing…</p>
  const isP1 = state.yourSeat === 'p1'
  const duration = state.phase === 'observe' ? state.observeDurationMs
    : state.phase === 'question' ? state.questionDurationMs
    : state.revealDurationMs
  const view: HeistView = {
    phase: state.phase === 'ended' ? 'reveal' : state.phase,
    round: state.roundIndex + 1,
    total: state.totalRounds,
    difficulty: state.difficulty,
    remaining: state.ended ? 0 : remaining,
    duration,
    sceneVariant: state.sceneVariant,
    image: state.observationImage,
    deliveryId: state.deliveryId,
    frameKey: state.frameKey,
    onFrameReady: id => onSync(match.matchId, id),
    photoFrame: state.photoFrame,
    question: state.question,
    reveal: state.lastReveal,
    seat: state.yourSeat,
    players: [
      { name: isP1 ? state.p1Username : state.p2Username, correct: state.yourCorrectCount, correctMs: state.yourCorrectAnswerMs },
      { name: isP1 ? state.p2Username : state.p1Username, correct: state.opponentCorrectCount, correctMs: state.opponentCorrectAnswerMs },
    ],
    submitted: state.yourSubmitted || locked || state.ended,
    opponentSubmitted: state.opponentSubmitted,
    bonusRound: tournament && state.roundIndex >= MEMORY_HEIST_ROUNDS,
  }
  return (
    <HeistStage engine={engine} view={view} artwork={artwork} retry={retry} label="Versus"
      submit={answer => {
        if (view.submitted || view.phase !== 'question' || remaining <= 0 || pending.current === state.roundIndex) return
        pending.current = state.roundIndex
        onSubmitAnswer(match.matchId, state.roundIndex, answer)
      }}
      notice={error && <p role="alert">{error.message}</p>}
      actions={!locked && !state.ended && (
        <button className="heist-button" type="button" onClick={() => {
          if (confirm) {
            setConfirm(false)
            onForfeit(match.matchId)
          } else setConfirm(true)
        }}>{confirm ? 'Confirm forfeit' : 'Forfeit'}</button>
      )}
    />
  )
}

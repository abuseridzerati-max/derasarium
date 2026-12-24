import {SnakeDuel,Report as SnakeReport} from './SnakeStage'
import {duelRecord} from './snakeSession'
import type {Blitz2048Module} from '@derasarium/games/2048-blitz'
import {lazy,Suspense} from 'react'
import './blitz-arena.css'
import './blitz.css'
import type {StackTowerModule} from '@derasarium/games/stack-tower'
import {TowerDuelReport} from './TowerReport'
import {LiveReport} from './PenaltyReport'
import { playPrismResult } from '@derasarium/games/prism-drop/audio'
import type { PrismDropModule } from '@derasarium/games/prism-drop'
import { completedMatch } from '../lib/playerProgress'
import { useProgressReceipt } from '../components/ProgressActivity'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatFriendMatchRulesSummary,
  getDefaultFriendMatchRules,
  isCertifiedGame,
  LEXIDUEL_GAME_ID,
  MEMORY_HEIST_GAME_ID,
  PEAKGUESS_GAME_ID,
  PENALTY_CLASH_GAME_ID,
  TURN_BASED_PVP_GAME_IDS,
  type GameModule,
  type GameModuleFactory,
  type GameOverPayload,
  type LexiDuelEndedPayload,
  type MatchedPayload,
  type MatchResolvedPayload,
  type MemoryHeistEndedPayload,
  type PeakGuessEndedPayload,
  type PlayerResult,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { canNativeShare, copyTextToClipboard } from '../lib/clipboard'
import { useMatchSocket, type MatchSocketMode, type QueueEndedNotice, type RematchState } from '../matchmaking/useMatchSocket'
import {
  EXIT_CONFIRM_TIMEOUT_MS,
  nextExitGuardStep,
  requiresExitConfirmation,
} from '../matchmaking/exitGuardState'
import {
  formatRematchSeconds,
  getNextSeatLabelKey,
  shouldHoldFinalReveal,
} from '../matchmaking/rematchState'
import { selectResolvedBanner } from '../matchmaking/matchRouteState'
import {
  QUEUE_TIMEOUT_MS,
  createQueueTimeoutState,
  formatElapsedClock,
  freeAlternatives,
  reduceQueueTimeoutState,
  type QueueTimeoutState,
} from '../matchmaking/lobbyState'
import { apiFetch } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { LinkIcon } from '../components/icons'
import { AuthorityCompetition } from './AuthorityCompetition'
import { formatSolveSeconds } from './lexiduelFormat'
import { FINAL_REVEAL_HOLD_MS, FinalRevealBanner } from './FinalRevealBanner'
import { LexiDuelMatch } from './LexiDuelMatch'
import { formatTotalSeconds } from './peakguessFormat'
import { MemoryHeistMatch } from './MemoryHeistMatch'
import { PeakGuessMatch } from './PeakGuessMatch'
import { PenaltyClashMatch } from './PenaltyClashMatch'
import { TurnBasedPvpMatch } from './TurnBasedPvpMatch'
import { RatingBadge, RatingDeltaBadge } from '../components/RatingBadge'

const TURN_BASED_PVP_GAMES = new Set<string>(TURN_BASED_PVP_GAME_IDS)

type MatchLoaderProps = {
  createModule: GameModuleFactory
  gameTitle: string
  gameId: string
  onExit: () => void
  matchMode?: MatchSocketMode
  onMatched?: (match: MatchedPayload) => void
  onQueueEnded?: (event: QueueEndedNotice) => void
  onMatchResolved?: () => void
  onFindNewOpponent?: () => void
  onPlayPractice?: () => void
  onSwitchLobby?: (targetGameId: string, targetGameTitle: string) => void
  onCreateInviteLink?: (targetGameId: string, targetGameTitle: string) => void
}

// A separate host from GameLoader (practice mode) rather than a mode branch
// inside it — practice's mount() stays untouched (client-generated seed is
// still correct there: solo, nothing to cheat against). This host owns the
// find-opponent lifecycle end to end: queued -> countdown -> mounts the
// GameModule with the server-issued seed -> awaiting-opponent -> resolved.
// matchResolved is handled from any phase past 'countdown', not just
// 'awaiting-opponent' — a forfeit timeout or a mid-match opponent disconnect
// can resolve the match out from under a still-playing player (see
// PROGRESS.md's forfeit-timeout and disconnect-resolution sections). There
// is no separate "ended" terminal state anymore — a disconnect used to void
// the match with no result; it now resolves via matchResolved like anything
// else (see PROGRESS.md's session log for why voiding was a free escape from
// a losing position).
type Phase =
  | { kind: 'queued' }
  | { kind: 'countdown'; match: MatchedPayload; count: number }
  | { kind: 'playing'; match: MatchedPayload }
  | { kind: 'revealing'; match: MatchedPayload; resolution: MatchResolvedPayload }
  | { kind: 'awaiting-opponent'; match: MatchedPayload; yourScore: number }
  | { kind: 'resolved'; resolution: MatchResolvedPayload }
  | { kind: 'connection-error'; message: string; replaced: boolean }

const BlitzDuelReport=lazy(()=>import('./BlitzReplay').then(m=>({default:m.BlitzDuelReport})))
const COUNTDOWN_START = 3
const COUNTDOWN_STEP_MS = 800

function isTerminal(phase: Phase): boolean {
  return phase.kind === 'resolved' || phase.kind === 'connection-error'
}

export default function MatchLoader(props: MatchLoaderProps) {
  if (props.matchMode?.kind === 'competition') {
    if (isCertifiedGame(props.gameId)) {
      return <AuthorityCompetition gameId={props.gameId} templateId={props.matchMode.templateId} template={props.matchMode.template} onExit={props.onExit} onComplete={props.onMatchResolved} />
    }
    return (
      <main role="alert" className="ac-fullscreen-center" style={{ textAlign: 'center' }}>
        <div><h1>Competition gameplay unavailable</h1><p>This game is not certified for TEST GEL competitions.</p><button type="button" className="ac-btn ac-btn--primary" onClick={props.onExit}>Back to competitions</button></div>
      </main>
    )
  }
  return <LegacyMatchLoader {...props} />
}

function LegacyMatchLoader({
  createModule,
  gameTitle,
  gameId,
  onExit,
  matchMode = { kind: 'queue' },
  onMatched,
  onQueueEnded,
  onMatchResolved,
  onFindNewOpponent,
  onPlayPractice,
  onSwitchLobby,
  onCreateInviteLink,
}: MatchLoaderProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const {
    connectionState,
    match,
    resolution,
    error,
    queueEnded,
    waitingLabel,
    guestLinkCode,
    guestLinkMeta,
    queueEntries,
    rematchState,
    rematchStartedInfo,
    competitionWaiting,
    turnMatchState,
    turnMatchEnded,
    turnMatchError,
    lexiduelState,
    lexiduelEnded,
    lexiduelError,
    lexiduelErrorNonce,
    peakguessState,
    peakguessEnded,
    peakguessError,
    penaltyState,
    penaltyEnded,
    penaltyError,
    memoryHeistState,
    memoryHeistEnded,
    memoryHeistError,
    cancelCompetition,
    prismFrame, sendPrism,sendTower,sendBlitz,sendSnake,
    submitScore,
    sendTurnMove,
    resignTurnMatch,
    syncTurnMatch,
    sendLexiDuelGuess,
    forfeitLexiDuel,
    syncLexiDuel,
    sendPeakGuess,
    forfeitPeakGuess,
    syncPeakGuess,
    sendPenaltyStance,
    sendPenaltyShoot,
    sendPenaltyDive,
    skipPenaltyReplay,
    forfeitPenaltyClash,
    syncPenaltyClash,
    sendMemoryHeistAnswer,
    forfeitMemoryHeist,
    syncMemoryHeist,
    reportVisibilityHidden,
    offerRematch,
    acceptRematch,
    declineRematch,
    cancelRematch,
    extendQueue,
    disconnect,
  } = useMatchSocket(gameId, matchMode)
  const [phase, setPhase] = useState<Phase>({ kind: 'queued' })
  const [confirmExit, setConfirmExit] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [autoCopyStatus, setAutoCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [queueTimeout, setQueueTimeout] = useState<QueueTimeoutState>(() => createQueueTimeoutState(Date.now()))
  const autoCopiedCodeRef = useRef<string | null>(null)
  const linkInputRef = useRef<HTMLInputElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const moduleRef = useRef<GameModule | null>(null)

  // Auto-copy the shareable invite link as soon as the server issues guestLinkCode.
  useEffect(() => {
    if (matchMode.kind !== 'createGuest' || !guestLinkCode) return
    if (autoCopiedCodeRef.current === guestLinkCode) return
    autoCopiedCodeRef.current = guestLinkCode
    const url = `${window.location.origin}/invite/${guestLinkCode}`
    void copyTextToClipboard(url, linkInputRef.current)
      .then((ok) => {
        setAutoCopyStatus(ok ? 'copied' : 'failed')
        setCopied(ok ? 'copied' : 'idle')
      })
      .catch(() => {
        setAutoCopyStatus('failed')
      })
  }, [matchMode.kind, guestLinkCode])

  // Track 25-second open-queue timeout without leaving the server queue.
  useEffect(() => {
    if (matchMode.kind !== 'queue') return
    if (phase.kind !== 'queued') {
      setQueueTimeout((prev) => reduceQueueTimeoutState(prev, { type: 'matched' }, QUEUE_TIMEOUT_MS))
      return
    }
    const id = window.setInterval(() => {
      setQueueTimeout((prev) => reduceQueueTimeoutState(prev, { type: 'tick', nowMs: Date.now() }, QUEUE_TIMEOUT_MS))
    }, 500)
    return () => window.clearInterval(id)
  }, [matchMode.kind, phase.kind])

  function destroyModule() {
    moduleRef.current?.destroy()
    moduleRef.current = null
  }

  // Evidence-only, for the whole component lifetime (queued through
  // resolved) — not gated to 'playing', so it keeps reporting after a run
  // has ended while still waiting on the opponent. See PROGRESS.md's
  // freeze-frame Known Gaps entry: this is one signal among several
  // client-side-only ones, not an enforcement mechanism on its own. A ref
  // (not a `match`-dependent effect) so the listener attaches once and
  // always reads the current matchId, rather than re-subscribing on every
  // match change.
  const matchIdRef = useRef<string | null>(null)
  useEffect(() => {
    matchIdRef.current = match?.matchId ?? null
  }, [match])

  useEffect(() => {
    function handleVisibilityChange() {
      if (!document.hidden) return
      const matchId = matchIdRef.current
      if (matchId) reportVisibilityHidden(matchId)
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [reportVisibilityHidden])

  // A restored attempt can already have an accepted score on the server.
  const lastNotifiedMatchIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (!match) return
    const newMatch = lastNotifiedMatchIdRef.current !== match.matchId
    if (newMatch) {
      lastNotifiedMatchIdRef.current = match.matchId
      onMatched?.(match)
    }
    const submittedScore = match.submittedScore
    if (!newMatch && submittedScore === undefined) return

    setPhase((prev) => {
      const canStart = newMatch && (prev.kind === 'queued' || prev.kind === 'resolved' || prev.kind === 'revealing')
      const canRestore = (prev.kind === 'countdown' || prev.kind === 'playing' || prev.kind === 'awaiting-opponent') &&
        prev.match.matchId === match.matchId
      if (submittedScore !== undefined && (canStart || canRestore)) {
        if (prev.kind === 'awaiting-opponent' && prev.yourScore === submittedScore) return prev
        destroyModule()
        return { kind: 'awaiting-opponent', match, yourScore: submittedScore }
      }
      return canStart ? { kind: 'countdown', match, count: COUNTDOWN_START } : prev
    })
  }, [match, onMatched])

  useEffect(() => {
    if (!queueEnded || !onQueueEnded) return
    onQueueEnded(queueEnded)
  }, [queueEnded, onQueueEnded])

  useEffect(() => {
    if((gameId !== 'prism-drop'&&gameId!=='stack-tower'&&gameId!=='2048-blitz'&&gameId!=='neon-snake') || !prismFrame) return
    if(phase.kind === 'countdown' && phase.match.matchId === prismFrame.sessionId) {
      const count = prismFrame.startAt === null ? 3 : Math.max(0, Math.ceil((prismFrame.startAt-prismFrame.serverTime)/1000))
      if(count !== phase.count) setPhase({...phase,count})
    }
    if(gameId!=='neon-snake' && phase.kind === 'playing' && phase.match.matchId === prismFrame.sessionId) {
      if(gameId==='2048-blitz'){
        const blitz=moduleRef.current as Blitz2048Module|null
        blitz?.receiveDuel(prismFrame)
      }else if(gameId==='stack-tower'){
        const tower=moduleRef.current as StackTowerModule|null
        tower?.receiveDuel(prismFrame)
      }else{
        const mod = moduleRef.current as PrismDropModule | null
        mod?.receiveDuel(prismFrame,prismFrame.state==='ACTIVE')
      }
    }
  }, [gameId,phase,prismFrame])

  // countdown -> playing. Mounts the GameModule with the server-issued seed
  // once the count reaches zero — server generates, server sends, client
  // never proposes.
  useEffect(() => {
    if (phase.kind !== 'countdown') return
    if (match?.matchId === phase.match.matchId && match.submittedScore !== undefined) return

    if (phase.count <= 0) {
      const matchInfo = phase.match
      if(gameId==='neon-snake'){setPhase({kind:'playing', match:matchInfo});return}
      if (
        TURN_BASED_PVP_GAMES.has(gameId) ||
        gameId === LEXIDUEL_GAME_ID ||
        gameId === PEAKGUESS_GAME_ID ||
        gameId === PENALTY_CLASH_GAME_ID ||
        gameId === MEMORY_HEIST_GAME_ID
      ) {
        setPhase({ kind: 'playing', match: matchInfo })
        return
      }
      const container = containerRef.current
      if (!container) return
      try {
        const mod = createModule()
        moduleRef.current = mod
        if(gameId==='2048-blitz'){
          const blitz=mod as Blitz2048Module
          blitz.init(container,'match',null,matchInfo.seed)
          blitz.connectDuel(sendBlitz)
          blitz.start()
          setPhase({kind:'playing',match:matchInfo})
          return
        }
        if(gameId==='stack-tower'){
          const tower=mod as StackTowerModule
          tower.init(container,'match',null,matchInfo.seed)
          tower.connectDuel(sendTower)
          tower.start()
          setPhase({kind:'playing',match:matchInfo})
          return
        }
        if (gameId === 'prism-drop') {
          const prism = mod as PrismDropModule
          prism.init(container,'match',null,matchInfo.seed)
          prism.connectDuel(sendPrism)
          prism.start()
          setPhase({kind:'playing',match:matchInfo})
          return
        }
        mod.addEventListener('gameOver', ((e: Event) => {
          const payload = (e as CustomEvent<GameOverPayload>).detail
          submitScore({
            matchId: matchInfo.matchId,
            score: payload.score,
            reason: payload.reason,
          })
          setPhase((prev) =>
            prev.kind === 'playing' ? { kind: 'awaiting-opponent', match: prev.match, yourScore: payload.score } : prev,
          )
        }) as EventListener)
        mod.init(container, 'match', null, matchInfo.seed)
        mod.start()
      } catch (error) {
        trackActivity('load_failure', gameId)
        throw error
      }
      setPhase({ kind: 'playing', match: matchInfo })
      return
    }

    if (gameId === 'prism-drop'||gameId==='stack-tower'||gameId==='2048-blitz'||gameId==='neon-snake') return
    const timeoutId = setTimeout(() => {
      setPhase((prev) => (prev.kind === 'countdown' ? { ...prev, count: prev.count - 1 } : prev))
    }, COUNTDOWN_STEP_MS)
    return () => clearTimeout(timeoutId)
  }, [phase, match, createModule, submitScore, gameId, sendPrism,sendTower,sendBlitz])

  const { refreshUser } = useAuth()

  useEffect(() => {
    if (gameId === 'prism-drop' && resolution && resolution.outcome !== 'void') {
      return playPrismResult(resolution.outcome)
    }
  }, [gameId, resolution])
  const finalSnake=gameId==='neon-snake'&&resolution&&resolution.outcome!=='void'&&prismFrame?.sessionId===resolution.matchId&&prismFrame.gameOver&&prismFrame.snakeRival?.finished?duelRecord(prismFrame,resolution.outcome):undefined
  const finalBlitz=gameId==='2048-blitz'&&resolution&&resolution.outcome!=='void'&&resolution.you.status==='completed'&&resolution.opponent.status==='completed'&&prismFrame?.sessionId===resolution.matchId&&prismFrame.blitz?.over&&prismFrame.blitzRival?.finished?prismFrame:null
  const progressReceipt = useProgressReceipt(gameId,
    matchMode.kind !== 'competition' && resolution && completedMatch(resolution) ? resolution.matchId : undefined, gameId === 'prism-drop' && resolution?.outcome === 'win',
    penaltyEnded&&penaltyState&&penaltyEnded.matchId===resolution?.matchId&&penaltyState.matchId===resolution.matchId?{history:penaltyEnded.history,seat:penaltyState.yourSeat,won:resolution.outcome==='win',full:penaltyState.regulationKicks===5&&!['forfeit','disconnect'].includes(penaltyEnded.reason),id:resolution.matchId}:undefined,
    resolution&&gameId==='stack-tower'&&prismFrame?.sessionId===resolution.matchId&&prismFrame.stack?{id:resolution.matchId,mode:'Duel',stats:prismFrame.stack,won:resolution.outcome==='win'}:undefined,
    finalBlitz?.blitz&&resolution&&finalBlitz.blitzHistory&&finalBlitz.blitzSeed!==undefined?{id:resolution.matchId,state:finalBlitz.blitz,mode:'Duel',won:resolution.outcome==='win',tape:{seed:finalBlitz.blitzSeed,events:finalBlitz.blitzHistory,elapsed:finalBlitz.blitz.elapsed,duration:finalBlitz.blitzDurationMs??120000}}:undefined,finalSnake)

  // Can arrive from any non-terminal phase — see the Phase type's comment.
  useEffect(() => {
    if (!resolution) return
    onMatchResolved?.()
    void refreshUser()
    if(gameId==='2048-blitz'&&(resolution.outcome==='win'||resolution.outcome==='loss')){
      const blitz=moduleRef.current as Blitz2048Module|null
      blitz?.result(resolution.outcome==='win')
    }
    setPhase((prev) => {
      if (isTerminal(prev) || prev.kind === 'revealing') return prev
      if(gameId==='2048-blitz'&&moduleRef.current){
        const board=moduleRef.current
        moduleRef.current=null
        // Keep the outcome cue alive while the results panel replaces the board.
        window.setTimeout(()=>board.destroy(),650)
      }else destroyModule()
      if (
        prev.kind === 'playing' &&
        shouldHoldFinalReveal({
          prevPhaseKind: prev.kind,
          gameId,
          resolution,
        })
      ) {
        return { kind: 'revealing', match: prev.match, resolution }
      }
      return { kind: 'resolved', resolution }
    })
  }, [resolution, refreshUser, onMatchResolved, gameId])

  const revealingResolution = phase.kind === 'revealing' ? phase.resolution : null

  useEffect(() => {
    if (!revealingResolution) return
    const timerId = window.setTimeout(() => {
      setPhase((prev) =>
        prev.kind === 'revealing' ? { kind: 'resolved', resolution: prev.resolution } : prev,
      )
    }, FINAL_REVEAL_HOLD_MS)
    return () => window.clearTimeout(timerId)
  }, [revealingResolution])

  // Transport retries and match restoration leave the current game mounted.
  useEffect(() => {
    if (!error && connectionState !== 'closed' && connectionState !== 'replaced') return
    setPhase((prev) => {
      if (isTerminal(prev) || prev.kind === 'revealing') return prev
      destroyModule()
      return {
        kind: 'connection-error',
        message: error ?? 'The match connection closed.',
        replaced: connectionState === 'replaced',
      }
    })
  }, [error, connectionState])

  useEffect(() => {
    const prevTitle = document.title
    if (phase.kind === 'queued') {
      document.title = `Derasarium — Matchmaking: ${gameTitle}`
    } else {
      document.title = `Derasarium — Match: ${gameTitle}`
    }
    return () => {
      document.title = prevTitle
    }
  }, [phase.kind, gameTitle])

  useEffect(() => {
    return () => destroyModule()
  }, [])

  const handleLeave = useCallback(() => {
    setConfirmExit(false)
    disconnect()
    onExit()
  }, [disconnect, onExit])

  // Direct lookup already established an active match. Reconnect packets
  // omit the stake, including while the socket is restoring the board.
  const restoringMatch = matchMode.kind === 'match' && phase.kind === 'queued'
  useEffect(()=>{
    if(gameId==='2048-blitz'&&phase.kind==='countdown')void import('@derasarium/games/2048-blitz').then(m=>m.preloadBlitz()).catch(()=>{})
    if(gameId==='stack-tower'&&phase.kind==='countdown')void import('@derasarium/games/stack-tower').then(m=>m.preloadTower()).catch(()=>{})
  },[gameId,phase.kind])
  const activeMatch = phase.kind === 'playing' || phase.kind === 'countdown' || phase.kind === 'awaiting-opponent'
    ? phase.match : null
  const matchConnection = activeMatch ? connectionState : null
  const recoveringConnection = matchConnection === 'reconnecting' || matchConnection === 'restoring'
  const wasRecoveringConnection = useRef(false)
  const [showRecovered, setShowRecovered] = useState(false)

  useEffect(() => {
    const recovered = matchConnection === 'matched' && wasRecoveringConnection.current
    wasRecoveringConnection.current = recoveringConnection
    setShowRecovered(recovered)
    if (!recovered) return
    const timer = window.setTimeout(() => setShowRecovered(false), 3000)
    return () => window.clearTimeout(timer)
  }, [matchConnection, recoveringConnection])

  const connectionNotice = matchConnection === 'reconnecting'
    ? 'Connection interrupted. Reconnecting…'
    : matchConnection === 'restoring'
      ? 'Restoring your match…'
      : matchConnection === 'matched' && showRecovered ? 'Match connection restored.' : null
  const fallbackStake = matchMode.kind === 'match' || matchMode.kind === 'queue' || matchMode.kind === 'createGuest'
    ? matchMode.stake
    : matchMode.kind === 'joinGuest' ? matchMode.expectedStake : 0
  const needsExitConfirm = requiresExitConfirmation({
    isActive: restoringMatch || activeMatch !== null,
    stakeMinor: activeMatch?.stake ?? fallbackStake ?? 0,
  })

  useEffect(() => {
    if (!confirmExit) return
    if (!needsExitConfirm) {
      setConfirmExit(false)
      return
    }
    const timer = window.setTimeout(() => setConfirmExit(false), EXIT_CONFIRM_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [confirmExit, needsExitConfirm])

  const handleExitClick = useCallback(() => {
    const step = nextExitGuardStep({ armed: confirmExit, requiresConfirm: needsExitConfirm })
    if (step === 'arm') {
      setConfirmExit(true)
      return
    }
    handleLeave()
  }, [confirmExit, needsExitConfirm, handleLeave])

  const modeLabel =
    matchMode.kind === 'queue'
      ? (gameId === 'prism-drop' && phase.kind !== 'queued' ? 'Free duel' : 'Find Opponent')
      : matchMode.kind === 'match'
      ? 'Live Match'
      : matchMode.kind === 'resume'
      ? 'Reconnect'
      : matchMode.kind === 'createGuest'
      ? 'Instant Guest Link'
      : matchMode.kind === 'joinGuest'
      ? 'Guest Match'
      : 'Friend Match'

  // Keyboard shortcut listener for instant Rematch actions (single authoritative Escape handler for casual matches)
  useEffect(() => {
    if (phase.kind !== 'resolved') return
    const canRematch = phase.resolution.canRematch

    function handleKeyDown(e: KeyboardEvent) {
      if (e.repeat) return
      if (e.code === 'Space' || e.code === 'KeyR' || e.code === 'Enter') {
        if (e.target instanceof HTMLElement && e.target.closest('button, a, input, textarea, select, summary')) {
          return
        }
        e.preventDefault()
        if (rematchState.kind === 'offered') {
          acceptRematch()
        } else if (
          (rematchState.kind === 'idle' && canRematch) ||
          (rematchState.kind === 'canceled' && rematchState.canOfferAgain && canRematch)
        ) {
          offerRematch()
        } else if (
          (rematchState.kind === 'unavailable' ||
            rematchState.kind === 'declined' ||
            rematchState.kind === 'expired' ||
            (rematchState.kind === 'canceled' && !rematchState.canOfferAgain) ||
            !canRematch) &&
          onFindNewOpponent
        ) {
          onFindNewOpponent()
        }
      } else if (e.code === 'Escape') {
        e.preventDefault()
        if (rematchState.kind === 'offered') {
          declineRematch()
        } else if (rematchState.kind === 'waiting') {
          cancelRematch()
        } else {
          handleLeave()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [phase, rematchState, offerRematch, acceptRematch, declineRematch, cancelRematch, onFindNewOpponent, handleLeave])

  return (
    <div className="ac-game-shell">
      <div className="ac-game-shell__header">
        <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {gameTitle} · {modeLabel}
        </span>
        <button
          type="button"
          className={`ac-btn ac-game-shell__exit-btn ${confirmExit ? 'ac-btn--danger-confirm' : 'ac-btn--ghost'}`}
          onClick={handleExitClick}
          style={{ padding: 'var(--space-1) var(--space-4)', flexShrink: 0 }}
        >
          {confirmExit
            ? t('game.confirmExit', { defaultValue: 'Confirm Exit?' })
            : t('game.exit', { defaultValue: 'Exit' })}
        </button>
      </div>

      <div role="status" aria-atomic="true">
        {connectionNotice && (
          <p style={{
            margin: 0,
            padding: 'var(--space-2) max(var(--space-5), var(--safe-right)) var(--space-2) max(var(--space-5), var(--safe-left))',
            borderBottom: '1px solid var(--color-border)',
            background: 'var(--color-surface)',
            color: recoveringConnection ? 'var(--color-warning)' : 'var(--color-primary)',
            fontSize: 'var(--font-size-sm)',
            textAlign: 'center',
          }}>
            {connectionNotice}
          </p>
        )}
      </div>

      <div className="ac-game-shell__stage">
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
        {gameId==='neon-snake'&&phase.kind==='playing'&&prismFrame?.sessionId===phase.match.matchId&&<SnakeDuel key={phase.match.matchId} frame={prismFrame} send={sendSnake}/>}
        {gameId==='prism-drop' && phase.kind==='playing' && prismFrame?.gameOver && (
          <div role="status" className="pd-wait">Your stack reached the top · Watching {phase.match.opponentUsername} finish</div>
        )}

        {(phase.kind === 'playing' || phase.kind === 'revealing') && TURN_BASED_PVP_GAMES.has(gameId) && (
          <TurnBasedPvpMatch
            match={phase.match}
            state={turnMatchState}
            ended={turnMatchEnded}
            error={turnMatchError}
            locked={phase.kind === 'revealing'}
            onSendMove={sendTurnMove}
            onResign={resignTurnMatch}
            onSync={syncTurnMatch}
          />
        )}

        {(phase.kind === 'playing' || phase.kind === 'revealing') && gameId === LEXIDUEL_GAME_ID && (
          <LexiDuelMatch
            match={phase.match}
            state={lexiduelState}
            ended={lexiduelEnded}
            error={lexiduelError}
            errorNonce={lexiduelErrorNonce}
            locked={phase.kind === 'revealing'}
            onSubmitGuess={sendLexiDuelGuess}
            onForfeit={forfeitLexiDuel}
            onSync={syncLexiDuel}
          />
        )}

        {(phase.kind === 'playing' || phase.kind === 'revealing') && gameId === PEAKGUESS_GAME_ID && (
          <PeakGuessMatch
            match={phase.match}
            state={peakguessState}
            ended={peakguessEnded}
            error={peakguessError}
            locked={phase.kind === 'revealing'}
            onSubmitGuess={sendPeakGuess}
            onForfeit={forfeitPeakGuess}
            onSync={syncPeakGuess}
          />
        )}

        {(phase.kind === 'playing' || phase.kind === 'revealing') && gameId === PENALTY_CLASH_GAME_ID && (
          <PenaltyClashMatch
            match={phase.match}
            state={penaltyState}
            ended={penaltyEnded}
            error={penaltyError}
            locked={phase.kind === 'revealing'}
            onStance={sendPenaltyStance}
            onShoot={sendPenaltyShoot}
            onDive={sendPenaltyDive}
            onSkipReplay={skipPenaltyReplay}
            onForfeit={forfeitPenaltyClash}
            onSync={syncPenaltyClash}
          />
        )}

        {(phase.kind === 'playing' || phase.kind === 'revealing') && gameId === MEMORY_HEIST_GAME_ID && (
          <MemoryHeistMatch
            match={phase.match}
            state={memoryHeistState}
            ended={memoryHeistEnded}
            error={memoryHeistError}
            locked={phase.kind === 'revealing'}
            onSubmitAnswer={sendMemoryHeistAnswer}
            onForfeit={forfeitMemoryHeist}
            onSync={syncMemoryHeist}
          />
        )}

        {phase.kind === 'revealing' && (
          <FinalRevealBanner
            durationMs={FINAL_REVEAL_HOLD_MS}
            onContinue={() =>
              setPhase((prev) =>
                prev.kind === 'revealing' ? { kind: 'resolved', resolution: prev.resolution } : prev,
              )
            }
          />
        )}

        {phase.kind === 'queued' && (
          <Overlay>
            <div className="ac-panel ac-modal-panel" style={{ textAlign: 'center', width: '100%', maxWidth: 440, padding: 'var(--space-6)', maxHeight: '90dvh', overflowY: 'auto' }}>
              {matchMode.kind === 'competition' ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 'var(--space-2)' }}>
                    <span
                      style={{
                        background: 'rgba(16, 185, 129, 0.15)',
                        border: '1px solid #10b981',
                        color: '#10b981',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-full)',
                        fontSize: '12px',
                        fontWeight: 'bold',
                        letterSpacing: '1px',
                      }}
                    >
                      TEST / SANDBOX COMPETITION
                    </span>
                  </div>

                  <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-xl)' }}>
                    {gameTitle} — {matchMode.template?.title ?? 'Standard Duel'}
                  </h2>

                  <div
                    style={{
                      background: 'var(--color-surface-raised)',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 'var(--space-3)',
                      margin: 'var(--space-4) 0',
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 'var(--space-2)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>Entry Fee</div>
                      <div style={{ fontWeight: 'bold' }}>
                        {matchMode.template?.entryFeeMinor === 0
                          ? 'FREE'
                          : `TEST ₾${((matchMode.template?.entryFeeMinor ?? 500) / 100).toFixed(2)}`}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>Prize</div>
                      <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                        TEST ₾{(((matchMode.template?.prizes?.[0]?.amountMinor ?? 900)) / 100).toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div style={{ margin: 'var(--space-4) 0', textAlign: 'center' }}>
                    <div style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'bold', marginBottom: 'var(--space-1)' }}>
                      Players: {competitionWaiting ? `${competitionWaiting.currentParticipants} / ${competitionWaiting.participantCapacity}` : '1 / 2'}
                    </div>
                    <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
                      {waitingLabel ?? 'Waiting for competitor…'}
                    </p>
                    <p style={{ margin: 'var(--space-2) 0 0', fontSize: '12px', color: 'var(--color-text-muted)' }}>
                      Your entry amount is reserved while you wait.
                    </p>
                  </div>

                  {(!competitionWaiting || !competitionWaiting.isLocked) && (
                    <button
                      type="button"
                      className="ac-btn ac-btn--ghost"
                      onClick={() => {
                        cancelCompetition()
                        handleLeave()
                      }}
                    >
                      CANCEL ENTRY
                    </button>
                  )}
                </>
              ) : matchMode.kind === 'createGuest' ? (
                <>
                  <h2 style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--font-size-xl)' }}>
                    {t('friendMatch.waitingTitle', { defaultValue: 'Friend Match Invite' })}
                  </h2>
                  <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)' }}>
                    {t('friendMatch.waitingSub', { defaultValue: 'Share this private link with a friend to play with your chosen rules:' })}
                  </p>
                  {(() => {
                    const activeStake = guestLinkMeta?.stake ?? matchMode.stake ?? 0
                    const activeRules = guestLinkMeta?.rules ?? matchMode.rules ?? getDefaultFriendMatchRules(gameId)
                    const badges = formatFriendMatchRulesSummary(gameId, activeRules)
                    return (
                      <div style={{ marginBottom: 'var(--space-4)' }} data-testid="friend-waiting-meta">
                        <div className="ac-friend-rule-summary" style={{ justifyContent: 'center', marginBottom: 'var(--space-2)' }}>
                          {badges.map((badge) => (
                            <span key={badge} className="ac-friend-rule-chip">
                              {badge}
                            </span>
                          ))}
                        </div>
                        <div className="ac-invite-stake-box" style={{ marginBottom: 0 }}>
                          {activeStake > 0 ? (
                            <>
                              <div className="ac-invite-stake-box__main">
                                Stake: {activeStake.toLocaleString()} COINS
                              </div>
                              <div className="ac-invite-stake-box__sub">
                                Winner takes {(activeStake * 2).toLocaleString()} COINS · 0% fee
                              </div>
                            </>
                          ) : (
                            <div className="ac-invite-stake-box__main is-free">
                              Free Play (0 COINS)
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })()}
                  {guestLinkCode ? (
                    <>
                      {autoCopyStatus === 'copied' && (
                        <div className="ac-invite-copy-banner" role="status" data-testid="invite-auto-copied-banner">
                          ✓ {t('queueTimeout.inviteAutoCopied', { defaultValue: 'Invite link copied to clipboard — send it to a friend to start instantly.' })}
                        </div>
                      )}
                      {autoCopyStatus === 'failed' && (
                        <div className="ac-invite-copy-banner is-warn" role="status">
                          {t('queueTimeout.inviteCopyFallback', { defaultValue: 'Tap Copy link below to share with your friend.' })}
                        </div>
                      )}
                      <GuestLinkShare
                        url={`${window.location.origin}/invite/${guestLinkCode}`}
                        copied={copied}
                        inputRef={linkInputRef}
                        reconnecting={connectionState === 'reconnecting'}
                        onCopy={async () => {
                          const url = `${window.location.origin}/invite/${guestLinkCode}`
                          const ok = await copyTextToClipboard(url, linkInputRef.current)
                          setCopied(ok ? 'copied' : 'failed')
                          setAutoCopyStatus(ok ? 'copied' : 'failed')
                          window.setTimeout(() => setCopied('idle'), 2500)
                        }}
                        onShare={async () => {
                          const url = `${window.location.origin}/invite/${guestLinkCode}`
                          if (canNativeShare()) {
                            try {
                              await navigator.share({ title: `Play ${gameTitle} on Derasarium`, url })
                              return
                            } catch (err) {
                              if (err instanceof DOMException && err.name === 'AbortError') return
                            }
                          }
                          const ok = await copyTextToClipboard(url, linkInputRef.current)
                          setCopied(ok ? 'copied' : 'failed')
                          setAutoCopyStatus(ok ? 'copied' : 'failed')
                          window.setTimeout(() => setCopied('idle'), 2500)
                        }}
                      />
                    </>
                  ) : (
                    <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)', fontSize: 'var(--font-size-sm)' }}>
                      {connectionState === 'reconnecting' ? 'Reconnecting…' : 'Generating invite link…'}
                    </p>
                  )}
                  <button type="button" className="ac-btn ac-btn--ghost" onClick={handleLeave}>
                    Cancel
                  </button>
                </>
              ) : matchMode.kind === 'queue' && connectionState === 'queued' && queueTimeout.status === 'timed-out' ? (
                <div className="ac-queue-timeout" data-testid="queue-timeout-panel">
                  <div className="ac-queue-timeout__head">
                    <h2 style={{ margin: 0, fontSize: 'var(--font-size-lg)' }}>
                      {t('queueTimeout.title', { defaultValue: 'Still searching — no opponent matched yet' })}
                    </h2>
                    <span className="ac-queue-clock" style={{ marginBottom: 0 }}>
                      {formatElapsedClock(queueTimeout.elapsedMs)}
                    </span>
                  </div>
                  <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)', lineHeight: 1.5 }}>
                    {t('queueTimeout.subtitle', {
                      game: gameTitle,
                      defaultValue: `You are still in the ${gameTitle} queue. Switch to an active lobby, invite a friend instantly, or keep waiting.`,
                    })}
                  </p>

                  {(() => {
                    const populated = freeAlternatives(queueEntries, gameId, user?.id)
                    return (
                      <div className="ac-queue-timeout__lobbies">
                        <span className="ac-queue-timeout__lobbies-title">
                          {t('queueTimeout.activeLobbiesHeading', { defaultValue: 'Active lobbies right now' })}
                        </span>
                        {populated.length > 0 ? (
                          populated.map((alt) => (
                            <div key={alt.gameId} className="ac-queue-timeout__lobby-row">
                              <div className="ac-queue-timeout__lobby-info">
                                <strong style={{ fontSize: 'var(--font-size-sm)' }}>{alt.title}</strong>
                                <span className="ac-waiting-pill">
                                  <span className="ac-waiting-pill__dot" aria-hidden="true" />
                                  <span>{t('lobby.waitingShort', { count: alt.waitingCount, defaultValue: `${alt.waitingCount} waiting` })}</span>
                                </span>
                              </div>
                              {onSwitchLobby && (
                                <button
                                  type="button"
                                  className="ac-btn ac-btn--secondary ac-btn--sm"
                                  data-testid={`switch-lobby-${alt.gameId}`}
                                  onClick={() => {
                                    destroyModule()
                                    disconnect()
                                    onSwitchLobby(alt.gameId, alt.title)
                                  }}
                                >
                                  {t('queueTimeout.switchLobby', { defaultValue: 'Switch to active lobby' })}
                                </button>
                              )}
                            </div>
                          ))
                        ) : (
                          <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)', lineHeight: 1.45 }}>
                            {t('queueTimeout.noActiveLobbies', {
                              defaultValue: 'No other public lobbies have players waiting right now. Share a private link for an instant match.',
                            })}
                          </p>
                        )}
                      </div>
                    )
                  })()}

                  <div className="ac-queue-timeout__actions">
                    {onCreateInviteLink && (
                      <button
                        type="button"
                        className="ac-btn ac-btn--primary"
                        data-testid="queue-timeout-invite-btn"
                        onClick={() => {
                          destroyModule()
                          disconnect()
                          onCreateInviteLink(gameId, gameTitle)
                        }}
                        style={{ width: '100%', justifyContent: 'center', fontWeight: 'bold' }}
                      >
                        <LinkIcon size={15} />
                        <span>{t('queueTimeout.createInviteLink', { defaultValue: 'Create Friend Invite Link' })}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="ac-btn ac-btn--secondary"
                      data-testid="queue-timeout-keep-waiting-btn"
                      onClick={() => {
                        extendQueue()
                        setQueueTimeout((prev) =>
                          reduceQueueTimeoutState(prev, { type: 'keepWaiting', nowMs: Date.now() }, QUEUE_TIMEOUT_MS),
                        )
                      }}
                      style={{ width: '100%', justifyContent: 'center' }}
                      title={t('queueTimeout.keepWaitingHint', { defaultValue: 'Resets timer without losing your queue position' })}
                    >
                      {t('queueTimeout.keepWaiting', { defaultValue: 'Keep Waiting' })}
                    </button>

                    <button type="button" className="ac-btn ac-btn--ghost" onClick={handleLeave} style={{ width: '100%' }}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {matchMode.kind === 'queue' && (
                    <div className="ac-queue-clock" data-testid="queue-elapsed-clock">
                      <span className="ac-waiting-pill__dot" aria-hidden="true" />
                      <span>{formatElapsedClock(queueTimeout.elapsedMs)}</span>
                    </div>
                  )}
                  <h2 style={{ margin: '0 0 var(--space-2)' }}>
                    {matchMode.kind === 'queue'
                      ? connectionState === 'queued' ? 'Finding an opponent…' : connectionState === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'
                      : matchMode.kind === 'resume' || restoringMatch
                      ? 'Restoring match...'
                      : matchMode.kind === 'joinGuest'
                      ? 'Joining guest match...'
                      : 'Friend invite'}
                  </h2>
                  <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)' }}>
                    {matchMode.kind === 'queue'
                      ? gameTitle + ' · Free public 1v1'
                      : waitingLabel ?? (matchMode.kind === 'resume' || restoringMatch
                        ? 'Reconnecting to your active match…'
                        : matchMode.kind === 'joinGuest'
                        ? 'Connecting to host…'
                        : 'Setting up your match…')}
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    {matchMode.kind === 'queue' && onCreateInviteLink && (
                      <button
                        type="button"
                        className="ac-btn ac-btn--secondary"
                        onClick={() => {
                          destroyModule()
                          disconnect()
                          onCreateInviteLink(gameId, gameTitle)
                        }}
                        style={{ width: '100%', justifyContent: 'center' }}
                      >
                        <LinkIcon size={14} />
                        <span>{t('queueTimeout.createInviteLink', { defaultValue: 'Create Friend Invite Link' })}</span>
                      </button>
                    )}
                    <button type="button" className="ac-btn ac-btn--ghost" onClick={handleExitClick}>
                      {confirmExit ? t('game.confirmExit', { defaultValue: 'Confirm Exit?' }) : 'Cancel'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </Overlay>
        )}

        {phase.kind === 'countdown' && (
          <Overlay>
            <div className="ac-panel" style={{ textAlign: 'center', minWidth: 280 }}>
              {matchMode.kind === 'competition' ? (
                <>
                  <div
                    style={{
                      display: 'inline-block',
                      background: '#10b981',
                      color: '#000',
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-full)',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      letterSpacing: '1px',
                      marginBottom: 'var(--space-2)',
                    }}
                  >
                    OPPONENT FOUND
                  </div>
                  <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-lg)' }}>
                    {gameTitle} — {matchMode.template?.title ?? 'Standard Duel'}
                  </h2>
                  <div style={{ fontSize: 'var(--font-size-sm)', color: '#10b981', fontWeight: 'bold', marginBottom: 'var(--space-2)' }}>
                    Prize: TEST ₾{(((matchMode.template?.prizes?.[0]?.amountMinor ?? 900)) / 100).toFixed(2)}
                  </div>
                  <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-xs)' }}>
                    Opponent: {phase.match.opponentUsername}
                  </p>
                </>
              ) : (
                <>
                  {rematchStartedInfo?.matchId === phase.match.matchId && rematchStartedInfo.sidesSwapped && (
                    <div
                      className="ac-rematch-chips ac-rematch-chips--centered"
                      style={{ marginBottom: 'var(--space-3)' }}
                      data-testid="rematch-sides-swapped"
                    >
                      <span className="ac-rematch-chip ac-rematch-chip--emerald">
                        {t('rematch.sidesSwappedBanner', { defaultValue: 'Rematch · Sides Swapped' })}
                      </span>
                      {(() => {
                        const seatKey = getNextSeatLabelKey(gameId, rematchStartedInfo.yourSeat)
                        if (!seatKey) return null
                        return (
                          <span className="ac-rematch-chip">
                            {t('rematch.nextSideLabel', {
                              side: t(seatKey),
                              defaultValue: `Next: ${t(seatKey)}`,
                            })}
                          </span>
                        )
                      })()}
                    </div>
                  )}
                  <p className="ac-text-muted" style={{ margin: '0 0 var(--space-2)' }}>
                    Opponent found: {phase.match.opponentUsername}
                  </p>
                </>
              )}
              {!recoveringConnection && (
                <>
                  {matchMode.kind !== 'competition' && (
                    <p style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>{gameId==='neon-snake'?prismFrame?.startAt?'Same seed · '+(prismFrame.snakeDurationMs??120000)/1000+'s · Highest score wins':'Waiting for both players':gameId==='2048-blitz'?prismFrame?.startAt?'Same start · '+(prismFrame.blitzDurationMs??120000)/1000+'s · Highest score wins':'Waiting for both players':gameId==='stack-tower' ? prismFrame?.startAt ? 'Same sequence · Drop within 20s' : 'Waiting for both players' : gameId==='prism-drop' ? prismFrame?.startAt ? 'Same sequence · Two minutes' : 'Waiting for both players' : 'Match starting in'}</p>
                  )}
                  <div style={{ fontSize: 'var(--font-size-4xl)', fontWeight: 'var(--font-weight-bold)' }}>
                    {phase.count > 0 ? phase.count : 'GO!'}
                  </div>
                </>
              )}
            </div>
          </Overlay>
        )}

        {phase.kind === 'awaiting-opponent' && (
          <Overlay>
            <div className="ac-panel" style={{ textAlign: 'center', minWidth: 280 }}>
              <h2 style={{ margin: '0 0 var(--space-2)' }}>Your score: {phase.yourScore}</h2>
              <p className="ac-text-muted" style={{ margin: 0 }}>
                Waiting for {phase.match.opponentUsername} to finish...
              </p>
            </div>
          </Overlay>
        )}

        {phase.kind === 'resolved' && (
          <ResolvedPanel
            resolution={phase.resolution}
            progressReceipt={progressReceipt}
            gameReport={finalSnake&&finalSnake.id===phase.resolution.matchId?<SnakeReport r={finalSnake}/>:finalBlitz?.sessionId===phase.resolution.matchId?<Suspense fallback={<span>Loading results…</span>}><BlitzDuelReport frame={finalBlitz}/></Suspense>:gameId==='stack-tower'&&phase.resolution.outcome!=='void'&&
              phase.resolution.you.status==='completed'&&phase.resolution.opponent.status==='completed'&&
              prismFrame?.sessionId===phase.resolution.matchId&&prismFrame.gameOver&&prismFrame.stackRival?.finished?<TowerDuelReport frame={prismFrame}/>:penaltyEnded&&penaltyState&&penaltyEnded.matchId===phase.resolution.matchId?<LiveReport ended={penaltyEnded} seat={penaltyState.yourSeat}/>:null}
            rematchState={rematchState}
            matchMode={matchMode}
            gameId={gameId}
            gameTitle={gameTitle}
            lexiduelEnded={gameId === LEXIDUEL_GAME_ID ? lexiduelEnded : null}
            peakguessEnded={gameId === PEAKGUESS_GAME_ID ? peakguessEnded : null}
            memoryHeistEnded={gameId === MEMORY_HEIST_GAME_ID ? memoryHeistEnded : null}
            memoryHeistSeat={memoryHeistState?.yourSeat}
            onOfferRematch={offerRematch}
            onAcceptRematch={acceptRematch}
            onDeclineRematch={declineRematch}
            onCancelRematch={cancelRematch}
            onFindNewOpponent={onFindNewOpponent}
            onPlayPractice={onPlayPractice}
            onLeave={handleLeave}
          />
        )}

        {phase.kind === 'connection-error' && (
          <Overlay>
            <div className="ac-panel" style={{ textAlign: 'center', minWidth: 280 }}>
              <div role="alert">
                <h2 style={{ margin: '0 0 var(--space-2)' }}>
                  {phase.replaced ? 'Match opened in another tab or window' : 'Connection lost'}
                </h2>
                <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)' }}>{phase.message}</p>
              </div>
              <button type="button" className="ac-btn ac-btn--primary" onClick={handleLeave}>
                Back to Home
              </button>
            </div>
          </Overlay>
        )}
      </div>
    </div>
  )
}

function GuestLinkShare({
  url,
  copied,
  inputRef,
  reconnecting,
  onCopy,
  onShare,
}: {
  url: string
  copied: 'idle' | 'copied' | 'failed'
  inputRef: RefObject<HTMLInputElement | null>
  reconnecting: boolean
  onCopy: () => void
  onShare: () => void
}) {
  const copyLabel = copied === 'copied' ? '✓ Copied' : copied === 'failed' ? 'Select & copy' : 'Copy link'

  return (
    <div style={{ marginBottom: 'var(--space-5)' }}>
      <div
        style={{
          display: 'flex',
          gap: 'var(--space-2)',
          background: 'var(--color-surface-raised, #1e293b)',
          padding: 'var(--space-2) var(--space-3)',
          borderRadius: 'var(--radius-sm)',
          border: copied === 'failed' ? '1px solid #f87171' : '1px solid var(--color-border)',
          alignItems: 'center',
          marginBottom: 'var(--space-3)',
        }}
      >
        <input
          ref={inputRef}
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.currentTarget.select()}
          aria-label="Invite link"
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            color: 'var(--color-text)',
            fontSize: 'var(--font-size-xs)',
            fontFamily: 'var(--font-mono)',
            outline: 'none',
          }}
        />
        <button
          type="button"
          className="ac-btn ac-btn--primary"
          style={{ padding: 'var(--space-1) var(--space-3)', fontSize: 'var(--font-size-xs)', fontWeight: 'bold', whiteSpace: 'nowrap' }}
          onClick={() => void onCopy()}
        >
          {copyLabel}
        </button>
      </div>
      {canNativeShare() && (
        <button
          type="button"
          className="ac-btn ac-btn--secondary"
          style={{ width: '100%', marginBottom: 'var(--space-3)', justifyContent: 'center' }}
          onClick={() => void onShare()}
        >
          Share invite
        </button>
      )}
      <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', margin: 0 }}>
        {reconnecting
          ? 'Reconnecting — your invite link stays the same.'
          : copied === 'failed'
            ? 'Automatic copy was blocked. Tap the link to select it, then copy.'
            : 'Anyone with this link can join. Keep this tab open until they connect.'}
      </p>
    </div>
  )
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'max(var(--space-4), var(--safe-top)) max(var(--space-4), var(--safe-right)) max(var(--space-4), var(--safe-bottom)) max(var(--space-4), var(--safe-left))',
        background: 'color-mix(in srgb, var(--color-bg) 75%, transparent)',
        boxSizing: 'border-box',
      }}
    >
      {children}
    </div>
  )
}

function ResolvedPanel({
  progressReceipt,gameReport,
  resolution,
  rematchState,
  matchMode,
  gameId,
  gameTitle,
  lexiduelEnded,
  peakguessEnded,
  memoryHeistEnded,
  memoryHeistSeat,
  onOfferRematch,
  onAcceptRematch,
  onDeclineRematch,
  onCancelRematch,
  onFindNewOpponent,
  onPlayPractice,
  onLeave,
}: {
  gameReport:ReactNode
  progressReceipt: ReactNode
  resolution: MatchResolvedPayload
  rematchState: RematchState
  matchMode?: MatchSocketMode
  gameId: string
  gameTitle?: string
  lexiduelEnded?: LexiDuelEndedPayload | null
  peakguessEnded?: PeakGuessEndedPayload | null
  memoryHeistEnded?: MemoryHeistEndedPayload | null
  memoryHeistSeat?: 'p1' | 'p2'
  onOfferRematch: () => void
  onAcceptRematch: () => void
  onDeclineRematch: () => void
  onCancelRematch: () => void
  onFindNewOpponent?: () => void
  onPlayPractice?: () => void
  onLeave: () => void
}) {
  const { you, opponent, outcome } = resolution
  const { t } = useTranslation()
  const { user, refreshUser } = useAuth()
  const [showRematchConfirm, setShowRematchConfirm] = useState(false)
  const [faucetLoading, setFaucetLoading] = useState(false)

  const isCompetition = matchMode?.kind === 'competition'

  useEffect(() => {
    if (!isCompetition && !showRematchConfirm) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (showRematchConfirm) {
          setShowRematchConfirm(false)
        } else if (isCompetition) {
          onLeave()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isCompetition, showRematchConfirm, onLeave])

  const template = isCompetition ? matchMode.template : undefined
  const entryFeeMinor = template?.entryFeeMinor ?? 500
  const prizeMinor = template?.prizes?.[0]?.amountMinor ?? 900
  const isFree = entryFeeMinor === 0

  let message = ''
  let outcomeBadge = { label: 'RESULT', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.15)', border: '#94a3b8' }

  if (isCompetition) {
    if (outcome === 'win') {
      outcomeBadge = { label: 'VICTORY', color: '#10b981', bg: 'rgba(16, 185, 129, 0.15)', border: '#10b981' }
      message = 'Casual match result; scores do not determine TEST GEL prizes.'
    } else if (outcome === 'loss') {
      outcomeBadge = { label: 'DEFEAT', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444' }
      message = 'Casual match result; scores do not determine TEST GEL prizes.'
    } else if (outcome === 'draw') {
      outcomeBadge = { label: 'DRAW', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)', border: '#f59e0b' }
      message = 'Both verified scores were equal.'
    } else {
      outcomeBadge = { label: 'RESULT INVALID', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.15)', border: '#94a3b8' }
      message = 'The submitted game result could not be verified.'
    }

    if (you.status === 'forfeited') {
      outcomeBadge = { label: 'MATCH FORFEITED', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444' }
      message = 'You forfeited — no result submitted in time.'
    } else if (opponent.status === 'forfeited') {
      outcomeBadge = { label: 'OPPONENT FORFEITED', color: '#10b981', bg: 'rgba(16, 185, 129, 0.15)', border: '#10b981' }
      message = `${opponent.username} forfeited the match.`
    }
  } else {
    const banner = selectResolvedBanner(resolution, t)
    message = banner.message
    outcomeBadge = banner.badge
  }

  const handleRematchClick = () => {
    if (isCompetition) {
      setShowRematchConfirm(true)
    } else {
      onOfferRematch()
    }
  }

  return (
    <Overlay>
      <div
        className="ac-panel ac-modal-panel"
        style={{
          textAlign: 'center',
          width: '100%',
          maxWidth: 460,
          padding: 'var(--space-6)',
          boxShadow: 'var(--shadow-elevate-hover)',
          border: `1px solid ${outcomeBadge.border}`,
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'var(--space-1)',
            background: outcomeBadge.bg,
            color: outcomeBadge.color,
            border: `1px solid ${outcomeBadge.border}`,
            padding: 'var(--space-1) var(--space-3)',
            borderRadius: 'var(--radius-full)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 'bold',
            marginBottom: 'var(--space-3)',
            letterSpacing: '1.5px',
          }}
        >
          {outcomeBadge.label}
        </div>
        {progressReceipt}

        {gameTitle && (
          <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', marginBottom: 'var(--space-1)', textTransform: 'uppercase', letterSpacing: '1px' }}>
            {gameTitle}
          </div>
        )}

        <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-2xl)' }}>
          {isCompetition ? outcomeBadge.label : 'Match Complete'}
        </h2>
        <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
          {message}
        </p>

        {isCompetition && (
          <div
            style={{
              background: 'var(--color-surface-raised)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-3)',
              marginBottom: 'var(--space-4)',
            }}
          >
            {outcome === 'win' && (
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 2 }}>
                  Competition Prize
                </div>
                <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'bold', color: '#10b981' }}>
                  TEST ₾{(prizeMinor / 100).toFixed(2)}
                </div>
              </div>
            )}
            {outcome === 'loss' && (
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 2 }}>
                  Prize
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 'bold', color: 'var(--color-text-muted)' }}>
                  —
                </div>
              </div>
            )}
            {outcome === 'draw' && (
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 2 }}>
                  Entry Refunded
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 'bold', color: '#fbbf24' }}>
                  {isFree ? 'FREE' : `TEST ₾${(entryFeeMinor / 100).toFixed(2)}`}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: 2 }}>
                  No competition fee charged.
                </div>
              </div>
            )}
          </div>
        )}

        {lexiduelEnded ? (
          <div style={{ marginBottom: 'var(--space-5)' }}>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', marginBottom: 4 }}>
              {t('lexiduel.targetWordLabel', { defaultValue: 'Hidden Word' })}
            </div>
            <div className="ld-solution-pill" data-testid="lexiduel-match-solution">
              {Array.from(lexiduelEnded.solutionWord).map((ch, idx) => (
                <span key={idx} className="ld-solution-char">
                  {ch}
                </span>
              ))}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-4)',
                marginTop: 'var(--space-3)',
              }}
            >
              {(() => {
                const yourSeat = lexiduelEnded.finalState.yourSeat
                const maxGuesses = lexiduelEnded.finalState.maxGuesses || 6
                const yourSummary = yourSeat === 'p1' ? lexiduelEnded.p1 : lexiduelEnded.p2
                const oppSummary = yourSeat === 'p1' ? lexiduelEnded.p2 : lexiduelEnded.p1
                return (
                  <>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>You</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-md)', color: outcome === 'win' ? '#22d3ee' : undefined }}>
                        {yourSummary.solved
                          ? `${yourSummary.guessesUsed}/${maxGuesses} · ${formatSolveSeconds(yourSummary.solveTimeMs)}`
                          : `Score ${yourSummary.letterScore}`}
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px' }}>
                        {yourSummary.solved ? 'Solved' : `${yourSummary.guessesUsed}/${maxGuesses} guesses`}
                      </div>
                    </div>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>{oppSummary.username}</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-md)', color: outcome === 'loss' ? '#22d3ee' : undefined }}>
                        {oppSummary.solved
                          ? `${oppSummary.guessesUsed}/${maxGuesses} · ${formatSolveSeconds(oppSummary.solveTimeMs)}`
                          : `Score ${oppSummary.letterScore}`}
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px' }}>
                        {oppSummary.solved ? 'Solved' : `${oppSummary.guessesUsed}/${maxGuesses} guesses`}
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </div>
        ) : peakguessEnded ? (
          <div style={{ marginBottom: 'var(--space-5)' }} data-testid="peakguess-match-summary">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-4)',
              }}
            >
              {(() => {
                const yourSeat = peakguessEnded.finalState.yourSeat
                const yourSummary = yourSeat === 'p1' ? peakguessEnded.p1 : peakguessEnded.p2
                const oppSummary = yourSeat === 'p1' ? peakguessEnded.p2 : peakguessEnded.p1
                return (
                  <>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>You</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-xl)', fontFamily: 'var(--font-mono)', color: outcome === 'win' ? '#34d399' : undefined }}>
                        {yourSummary.totalScore.toLocaleString()} pts
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
                        ▲ {yourSummary.altitudeMeters.toLocaleString()}m · {formatTotalSeconds(yourSummary.totalResponseMs)}
                      </div>
                    </div>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>{oppSummary.username}</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-xl)', fontFamily: 'var(--font-mono)', color: outcome === 'loss' ? '#34d399' : undefined }}>
                        {oppSummary.totalScore.toLocaleString()} pts
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
                        ▲ {oppSummary.altitudeMeters.toLocaleString()}m · {formatTotalSeconds(oppSummary.totalResponseMs)}
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </div>
        ) : memoryHeistEnded ? (
          <div style={{ marginBottom: 'var(--space-5)' }} data-testid="memory-heist-match-summary">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-4)',
              }}
            >
              {(() => {
                const yourSeat = memoryHeistSeat ?? 'p1'
                const yourSummary = yourSeat === 'p1' ? memoryHeistEnded.p1 : memoryHeistEnded.p2
                const oppSummary = yourSeat === 'p1' ? memoryHeistEnded.p2 : memoryHeistEnded.p1
                return (
                  <>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>You</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-xl)', fontFamily: 'var(--font-mono)', color: outcome === 'win' ? '#34d399' : undefined }}>
                        {yourSummary.correctCount}/{yourSummary.totalRounds}
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
                        {(yourSummary.correctAnswerMs / 1000).toFixed(2)}s · {yourSummary.totalScore.toLocaleString()} pts
                      </div>
                    </div>
                    <div>
                      <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>{oppSummary.username}</div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-xl)', fontFamily: 'var(--font-mono)', color: outcome === 'loss' ? '#34d399' : undefined }}>
                        {oppSummary.correctCount}/{oppSummary.totalRounds}
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
                        {(oppSummary.correctAnswerMs / 1000).toFixed(2)}s · {oppSummary.totalScore.toLocaleString()} pts
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </div>
        ) : gameReport ? gameReport : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 'var(--space-4)',
              background: 'var(--color-surface-raised)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-4)',
              marginBottom: 'var(--space-5)',
            }}
          >
            <ScoreColumn label="You" result={you} isWinner={outcome === 'win'} />
            <ScoreColumn label={opponent.username} result={opponent} isWinner={outcome === 'loss'} />
          </div>
        )}

        {resolution.ratingChange && (
          <div className="ac-rating-match-strip" data-testid="post-match-rating-change">
            <div className="ac-rating-match-strip__top">
              <span className="ac-rating-match-strip__label">
                {t('ratings.ratingChange', { defaultValue: 'Rating Update' })}
              </span>
              <RatingBadge
                rating={resolution.ratingChange.after}
                tier={resolution.ratingChange.tier}
                provisional={resolution.ratingChange.provisional}
                showTier
                compact
              />
            </div>
            <div className="ac-rating-match-strip__top">
              <span className="ac-rating-match-strip__nums">
                <span className="ac-rating-match-strip__before">{resolution.ratingChange.before}</span>
                <span aria-hidden="true">→</span>
                <span>{resolution.ratingChange.after}</span>
              </span>
              <RatingDeltaBadge delta={resolution.ratingChange.delta} />
            </div>
            {resolution.ratingChange.tierChanged && (
              <p className="ac-rating-match-strip__note" style={{ color: '#34d399' }}>
                {resolution.ratingChange.delta > 0
                  ? t('ratings.tierPromoted', {
                      tier: t(`ratings.tiers.${resolution.ratingChange.tier}`, { defaultValue: resolution.ratingChange.tier }),
                      defaultValue: `Promoted to ${resolution.ratingChange.tier}`,
                    })
                  : t('ratings.tierUpdated', {
                      tier: t(`ratings.tiers.${resolution.ratingChange.tier}`, { defaultValue: resolution.ratingChange.tier }),
                      defaultValue: `Now ${resolution.ratingChange.tier}`,
                    })}
              </p>
            )}
            {resolution.ratingChange.provisional && (
              <p className="ac-rating-match-strip__note">
                {t('ratings.provisionalNote', {
                  defaultValue: 'Provisional rating — play 10 rated matches to lock in your rank.',
                })}
              </p>
            )}
          </div>
        )}

        <RematchControls
          gameId={gameId}
          canRematch={resolution.canRematch}
          rematchState={rematchState}
          onOfferRematch={handleRematchClick}
          onAcceptRematch={onAcceptRematch}
          onDeclineRematch={onDeclineRematch}
          onCancelRematch={onCancelRematch}
          onFindNewOpponent={onFindNewOpponent}
          onPlayPractice={onPlayPractice}
        />

        <div style={{ marginTop: 'var(--space-4)' }}>
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={onLeave}
            style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
          >
            {isCompetition ? 'Back to Competitions' : 'Back to Home'}
            <span style={{ opacity: 0.5, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)' }}>
              [Esc]
            </span>
          </button>
        </div>

        {/* Rematch Confirmation Modal */}
        {showRematchConfirm && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Rematch Confirmation"
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 100,
            }}
            onClick={() => setShowRematchConfirm(false)}
          >
            <div
              className="ac-panel"
              style={{
                maxWidth: 400,
                width: '90%',
                padding: 'var(--space-6)',
                textAlign: 'center',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-lg, 12px)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--font-size-xl)' }}>
                REMATCH
              </h3>
              <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
                This creates a new competition entry.
              </p>

              <div
                style={{
                  background: 'var(--color-surface-raised)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 'var(--space-3)',
                  margin: 'var(--space-3) 0',
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 'var(--space-2)',
                }}
              >
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>Entry Fee</div>
                  <div style={{ fontWeight: 'bold' }}>
                    {isFree ? 'FREE' : `TEST ₾${(entryFeeMinor / 100).toFixed(2)}`}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>Prize</div>
                  <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                    TEST ₾{(prizeMinor / 100).toFixed(2)}
                  </div>
                </div>
              </div>

              <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', margin: 'var(--space-3) 0' }}>
                A new entry amount will be reserved.
              </p>

              {user && (user.balances.sandboxGelMinor ?? 0) < entryFeeMinor && !isFree && (
                <div style={{ margin: 'var(--space-3) 0' }}>
                  <p style={{ color: '#f87171', fontSize: '12px', margin: '0 0 var(--space-2)' }}>
                    You do not have enough Sandbox Test GEL to enter another competition.
                  </p>
                  <button
                    type="button"
                    className="ac-btn ac-btn--secondary"
                    disabled={faucetLoading}
                    onClick={async () => {
                      setFaucetLoading(true)
                      try {
                        await apiFetch('/api/competitions/sandbox-faucet', {
                          method: 'POST',
                          body: JSON.stringify({ amountMinor: 10000 }),
                        })
                        await refreshUser()
                      } finally {
                        setFaucetLoading(false)
                      }
                    }}
                    style={{ fontSize: '12px', padding: '4px 10px' }}
                  >
                    {faucetLoading ? 'Adding…' : '[ ADD TEST FUNDS ]'}
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', gap: 'var(--space-3)', marginTop: 'var(--space-4)' }}>
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost"
                  onClick={() => setShowRematchConfirm(false)}
                  style={{ flex: 1 }}
                >
                  CANCEL
                </button>
                <button
                  type="button"
                  className="ac-btn ac-btn--primary"
                  disabled={!isFree && ((user?.balances.sandboxGelMinor ?? 0) < entryFeeMinor)}
                  onClick={() => {
                    setShowRematchConfirm(false)
                    onOfferRematch()
                  }}
                  style={{ flex: 2, fontWeight: 'bold' }}
                >
                  ENTER REMATCH
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Overlay>
  )
}

function RematchMetaChips({
  gameId,
  yourNextSeat,
  stake,
  centered = false,
}: {
  gameId: string
  yourNextSeat?: 'p1' | 'p2'
  stake?: number
  centered?: boolean
}) {
  const { t } = useTranslation()
  const seatKey = getNextSeatLabelKey(gameId, yourNextSeat)
  const hasStakeInfo = typeof stake === 'number'
  if (!seatKey && !hasStakeInfo) return null

  return (
    <div className={`ac-rematch-chips${centered ? ' ac-rematch-chips--centered' : ''}`}>
      {seatKey && (
        <span className="ac-rematch-chip">
          {t('rematch.nextSideLabel', { side: t(seatKey) })}
        </span>
      )}
      {hasStakeInfo && (
        <span className={`ac-rematch-chip${stake > 0 ? ' ac-rematch-chip--coins' : ''}`}>
          {stake > 0 ? t('rematch.wagerChip', { stake }) : t('rematch.freePlayChip')}
        </span>
      )}
    </div>
  )
}

function RematchControls({
  gameId,
  canRematch,
  rematchState,
  onOfferRematch,
  onAcceptRematch,
  onDeclineRematch,
  onCancelRematch,
  onFindNewOpponent,
  onPlayPractice,
}: {
  gameId: string
  canRematch: boolean
  rematchState: RematchState
  onOfferRematch: () => void
  onAcceptRematch: () => void
  onDeclineRematch: () => void
  onCancelRematch: () => void
  onFindNewOpponent?: () => void
  onPlayPractice?: () => void
}) {
  const { t } = useTranslation()
  const inviteAnotherLabel = t('friendMatch.inviteAnotherFriend', { defaultValue: 'Invite Another Friend' })
  const practiceLabel = t('gameHub.practiceMatchCta', { defaultValue: 'Practice Match' })
  const [nowMs, setNowMs] = useState(() => Date.now())

  const isTimed = rematchState.kind === 'offered' || rematchState.kind === 'waiting'
  useEffect(() => {
    if (!isTimed) return
    setNowMs(Date.now())
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, 150)
    return () => window.clearInterval(id)
  }, [isTimed, rematchState.kind])

  if (rematchState.kind === 'offered') {
    const remainingMs = Math.max(0, rematchState.expiresAtMs - nowMs)
    const seconds = formatRematchSeconds(remainingMs)
    const ratio = rematchState.ttlMs > 0 ? Math.max(0, Math.min(1, remainingMs / rematchState.ttlMs)) : 0
    const isUrgent = seconds <= 5

    return (
      <div className="ac-rematch-card ac-rematch-card--offered" role="region" aria-live="polite" data-testid="rematch-offered-card">
        <div className="ac-rematch-head">
          <h3 className="ac-rematch-title">{t('rematch.challengeTitle')}</h3>
          <span
            className={`ac-rematch-timer${isUrgent ? ' ac-rematch-timer--urgent' : ''}`}
            data-testid="rematch-countdown"
          >
            {t('rematch.secondsLeft', { seconds })}
          </span>
        </div>
        <p className="ac-rematch-subtitle">
          {t('rematch.challengeSubtitle', { username: rematchState.fromUsername })}
        </p>
        <RematchMetaChips gameId={gameId} yourNextSeat={rematchState.yourNextSeat} stake={rematchState.stake} />
        <div className="ac-rematch-track" aria-hidden="true">
          <div
            className={`ac-rematch-bar${isUrgent ? ' ac-rematch-bar--urgent' : ''}`}
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
        <div className="ac-rematch-actions">
          <button
            type="button"
            className="ac-btn ac-btn--primary"
            disabled={remainingMs === 0}
            onClick={onAcceptRematch}
            data-testid="rematch-accept-btn"
            style={{ boxShadow: 'var(--glow-primary)', fontWeight: 'bold' }}
          >
            {t('rematch.acceptBtn')}
            <span style={{ opacity: 0.75, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)' }}>[R]</span>
          </button>
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={onDeclineRematch}
            data-testid="rematch-decline-btn"
          >
            {t('rematch.declineBtn')}
            <span style={{ opacity: 0.6, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)' }}>[Esc]</span>
          </button>
        </div>
      </div>
    )
  }

  if (rematchState.kind === 'waiting') {
    const remainingMs = Math.max(0, rematchState.expiresAtMs - nowMs)
    const seconds = formatRematchSeconds(remainingMs)
    const ratio = rematchState.ttlMs > 0 ? Math.max(0, Math.min(1, remainingMs / rematchState.ttlMs)) : 0
    const isUrgent = seconds <= 5

    return (
      <div className="ac-rematch-card ac-rematch-card--waiting" role="status" aria-live="polite" data-testid="rematch-waiting-card">
        <div className="ac-rematch-head">
          <div className="ac-rematch-title-wrap">
            <span className="ac-rematch-pulse" aria-hidden="true" />
            <h3 className="ac-rematch-title">{t('rematch.waitingTitle')}</h3>
          </div>
          <span
            className={`ac-rematch-timer${isUrgent ? ' ac-rematch-timer--urgent' : ''}`}
            data-testid="rematch-countdown"
          >
            {t('rematch.secondsLeft', { seconds })}
          </span>
        </div>
        <p className="ac-rematch-subtitle">
          {rematchState.toUsername
            ? t('rematch.waitingSubtitle', { username: rematchState.toUsername })
            : t('rematch.waitingGeneric')}
        </p>
        <RematchMetaChips gameId={gameId} yourNextSeat={rematchState.yourNextSeat} stake={rematchState.stake} />
        <div className="ac-rematch-track" aria-hidden="true">
          <div
            className={`ac-rematch-bar${isUrgent ? ' ac-rematch-bar--urgent' : ''}`}
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
        <div className="ac-rematch-stack">
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            disabled={remainingMs === 0}
            onClick={onCancelRematch}
            data-testid="rematch-cancel-btn"
            style={{ width: '100%' }}
          >
            {t('rematch.cancelBtn')}
            <span style={{ opacity: 0.6, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)' }}>[Esc]</span>
          </button>
          {onFindNewOpponent && (
            <button
              type="button"
              className="ac-btn ac-btn--secondary"
              onClick={onFindNewOpponent}
              style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
            >
              {inviteAnotherLabel}
            </button>
          )}
        </div>
      </div>
    )
  }

  if (rematchState.kind === 'declined') {
    return (
      <div className="ac-rematch-stack" data-testid="rematch-declined-state">
        <div className="ac-rematch-notice ac-rematch-notice--danger" role="status">
          {t('rematch.declinedNotice')}
        </div>
        {onFindNewOpponent && (
          <button
            type="button"
            className="ac-btn ac-btn--primary"
            onClick={onFindNewOpponent}
            style={{ width: '100%', fontWeight: 'bold', boxShadow: 'var(--glow-primary)' }}
          >
            {inviteAnotherLabel}
          </button>
        )}
        {onPlayPractice && (
          <button
            type="button"
            className="ac-btn ac-btn--secondary"
            onClick={onPlayPractice}
            style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
          >
            {practiceLabel}
          </button>
        )}
      </div>
    )
  }

  if (rematchState.kind === 'expired') {
    return (
      <div className="ac-rematch-stack" data-testid="rematch-expired-state">
        <div className="ac-rematch-notice ac-rematch-notice--warning" role="status">
          {t('rematch.expiredNotice')}
        </div>
        {onFindNewOpponent && (
          <button
            type="button"
            className="ac-btn ac-btn--primary"
            onClick={onFindNewOpponent}
            style={{ width: '100%', fontWeight: 'bold', boxShadow: 'var(--glow-primary)' }}
          >
            {inviteAnotherLabel}
          </button>
        )}
        {onPlayPractice && (
          <button
            type="button"
            className="ac-btn ac-btn--secondary"
            onClick={onPlayPractice}
            style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
          >
            {practiceLabel}
          </button>
        )}
      </div>
    )
  }

  if (rematchState.kind === 'canceled') {
    const noticeText = rematchState.selfCanceled
      ? t('rematch.selfCanceledNotice')
      : t('rematch.opponentCanceledNotice')
    return (
      <div className="ac-rematch-stack" data-testid="rematch-canceled-state">
        <div className="ac-rematch-notice" role="status">
          {noticeText}
        </div>
        {rematchState.canOfferAgain && canRematch ? (
          <>
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              onClick={onOfferRematch}
              data-testid="rematch-offer-btn"
              style={{
                width: '100%',
                padding: 'var(--space-3) var(--space-5)',
                fontSize: 'var(--font-size-md)',
                fontWeight: 'bold',
                boxShadow: 'var(--glow-primary)',
              }}
            >
              {t('rematch.offerBtn')}
              <span style={{ opacity: 0.75, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)', fontWeight: 'normal' }}>
                [R]
              </span>
            </button>
            <RematchMetaChips
              gameId={gameId}
              yourNextSeat={rematchState.yourNextSeat}
              stake={rematchState.stake}
              centered
            />
            {onFindNewOpponent && (
              <button
                type="button"
                className="ac-btn ac-btn--secondary"
                onClick={onFindNewOpponent}
                style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
              >
                {inviteAnotherLabel}
              </button>
            )}
          </>
        ) : (
          <>
            {onFindNewOpponent && (
              <button
                type="button"
                className="ac-btn ac-btn--primary"
                onClick={onFindNewOpponent}
                style={{ width: '100%', fontWeight: 'bold', boxShadow: 'var(--glow-primary)' }}
              >
                {inviteAnotherLabel}
              </button>
            )}
            {onPlayPractice && (
              <button
                type="button"
                className="ac-btn ac-btn--secondary"
                onClick={onPlayPractice}
                style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
              >
                {practiceLabel}
              </button>
            )}
          </>
        )}
      </div>
    )
  }

  if (rematchState.kind === 'unavailable' || !canRematch) {
    const code = rematchState.kind === 'unavailable' ? rematchState.code : undefined
    const noticeClass =
      code === 'INSUFFICIENT_COINS' || code === 'DECLINED' || code === 'BUSY'
        ? 'ac-rematch-notice ac-rematch-notice--danger'
        : code === 'WINDOW_CLOSED' || code === 'EXPIRED'
          ? 'ac-rematch-notice ac-rematch-notice--warning'
          : 'ac-rematch-notice'
    let noticeText: string
    if (rematchState.kind === 'unavailable') {
      if (code === 'WINDOW_CLOSED') {
        noticeText = t('rematch.windowExpiredNotice')
      } else if (code === 'OPPONENT_LEFT') {
        noticeText = t('rematch.opponentDisconnectedNotice')
      } else if (code === 'NOT_ELIGIBLE') {
        noticeText = t('rematch.voidCancelledNotice')
      } else if (code === 'INSUFFICIENT_COINS') {
        noticeText = rematchState.reason.toLowerCase().startsWith('opponent')
          ? t('rematch.insufficientOpponent')
          : t('rematch.insufficientSelf')
      } else {
        noticeText = rematchState.reason || t('rematch.windowExpiredNotice')
      }
    } else {
      noticeText = t('rematch.opponentDisconnectedNotice')
    }

    return (
      <div className="ac-rematch-stack" data-testid="rematch-unavailable-state">
        <div className={noticeClass} role="status">
          {noticeText}
        </div>
        {onFindNewOpponent && (
          <button
            type="button"
            className="ac-btn ac-btn--primary"
            onClick={onFindNewOpponent}
            style={{ width: '100%', fontWeight: 'bold', boxShadow: 'var(--glow-primary)' }}
          >
            {inviteAnotherLabel}
          </button>
        )}
        {onPlayPractice && (
          <button
            type="button"
            className="ac-btn ac-btn--secondary"
            onClick={onPlayPractice}
            style={{ width: '100%', fontSize: 'var(--font-size-sm)' }}
          >
            {practiceLabel}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="ac-rematch-stack" data-testid="rematch-idle-state">
      <button
        type="button"
        className="ac-btn ac-btn--primary"
        onClick={onOfferRematch}
        data-testid="rematch-offer-btn"
        style={{
          width: '100%',
          padding: 'var(--space-3) var(--space-5)',
          fontSize: 'var(--font-size-md)',
          fontWeight: 'bold',
          boxShadow: 'var(--glow-primary)',
        }}
      >
        {t('rematch.offerBtn')}
        <span style={{ opacity: 0.75, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)', fontWeight: 'normal' }}>
          [R]
        </span>
      </button>

      <RematchMetaChips
        gameId={gameId}
        yourNextSeat={rematchState.yourNextSeat}
        stake={rematchState.stake}
        centered
      />

      {onFindNewOpponent && (
        <button
          type="button"
          className="ac-btn ac-btn--secondary"
          onClick={onFindNewOpponent}
          style={{ width: '100%', fontSize: 'var(--font-size-sm)', fontWeight: 'bold' }}
        >
          {inviteAnotherLabel}
        </button>
      )}
    </div>
  )
}

function ScoreColumn({ label, result, isWinner }: { label: string; result: PlayerResult; isWinner?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div
        className="ac-text-muted"
        style={{
          fontSize: 'var(--font-size-xs)',
          marginBottom: 'var(--space-1)',
          textTransform: 'uppercase',
          letterSpacing: '1px',
          fontWeight: isWinner ? 'bold' : 'normal',
          color: isWinner ? 'var(--color-secondary)' : 'var(--color-text-muted)',
        }}
      >
        {label} {isWinner && '👑'}
      </div>
      <div
        style={{
          fontSize: 'var(--font-size-4xl)',
          fontWeight: 'var(--font-weight-bold)',
          fontFamily: 'var(--font-mono)',
          color: isWinner ? 'var(--color-secondary)' : 'var(--color-text)',
        }}
      >
        {result.status === 'completed' ? result.score : '—'}
      </div>
      {result.status === 'forfeited' && (
        <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-danger)' }}>
          forfeited
        </div>
      )}
      {result.status === 'opponent_disconnected' && (
        <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-warning)' }}>
          opponent left
        </div>
      )}
    </div>
  )
}

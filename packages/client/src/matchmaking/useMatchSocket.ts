import { LEXIDUEL_PROTOCOL as lexiVersion, CONNECT_4_AUTHORITY_VERSION as connectVersion, BLITZ_CHESS_AUTHORITY_VERSION as chessVersion, CHECKERS_AUTHORITY_VERSION as checkersVersion } from '@derasarium/shared'
import { heistVersion } from '../lib/heistTransport'
import { SUDOKU_DUEL_VERSION, BLITZ_DUEL_VERSION, SNAKE_DUEL_VERSION, type SnakeDirection, type BlitzDir,STACK_DUEL_VERSION, PRISM_DUEL_VERSION, type AuthoritySnapshot } from '@derasarium/shared'
import type { PrismDropInput } from '@derasarium/games/prism-drop/engine'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ClientToServerEvents,
  CompetitionTemplate,
  FriendMatchRules,
  GuestLinkCreatedPayload,
  LexiDuelGuessPayload,
  LexiDuelForfeitPayload,
  LexiDuelEndedPayload,
  LexiDuelErrorPayload,
  LexiDuelStatePayload,
  LobbyCountsPayload,
  MatchedPayload,
  MatchResolvedPayload,
  MemoryHeistAnswerChoice,
  MemoryHeistEndedPayload,
  MemoryHeistErrorPayload,
  MemoryHeistStatePayload,
  SpotTapPayload,
  SpotReadyPayload,
  SpotForfeitPayload,
  SpotEndedPayload,
  SpotErrorPayload,
  SpotStatePayload,
  PenaltyClashEndedPayload,
  PenaltyClashErrorPayload,
  PenaltyClashStatePayload,
  QueueStateEntry,
  QueueStateUpdatePayload,
  RematchMeta,
  RematchStartedPayload,
  ServerToClientEvents,
  SubmitScorePayload,
  TurnMatchEndedPayload,
  TurnMatchErrorPayload,
  TurnMatchStatePayload,
} from '@derasarium/shared'
import { io, type Socket } from 'socket.io-client'
import { API_URL } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { getGuestProof } from '../lib/guestId'
import {
  reduceRematchState,
  REMATCH_OFFER_TTL_MS,
  type RematchReducerEvent,
  type RematchState,
} from './rematchState'

export type { RematchState }

export type MatchmakingConnectionState =
  | 'connecting' | 'queued' | 'matched' | 'reconnecting' | 'restoring' | 'closed' | 'replaced'

export type CompetitionWaitingState = {
  instanceId: string
  templateId: string
  seatIndex: number
  currentParticipants: number
  participantCapacity: number
  isLocked: boolean
}

export type MatchSocketMode =
  | { kind: 'queue'; stake?: number; currency?: 'COINS' }
  | { kind: 'match'; matchId: string; stake: number; initialTurnState?: TurnMatchStatePayload | null }
  | { kind: 'competition'; templateId: string; template?: CompetitionTemplate }
  | { kind: 'sendInvite'; friendUserId: string }
  | { kind: 'acceptInvite'; inviteId: string }
  | { kind: 'createGuest'; stake?: number; rules?: FriendMatchRules }
  | { kind: 'joinGuest'; code: string; expectedStake?: number; rules?: FriendMatchRules }
  | { kind: 'resume' }

export type QueueEndedNotice = { type: 'restoreMatch'; matchId: string } | {
  type: 'queueExpired' | 'queueCancelled' | 'queueError'
  message?: string
}

export type RematchStartedInfo = Pick<
  RematchStartedPayload,
  'previousMatchId' | 'matchId' | 'yourSeat' | 'sidesSwapped'
>

export type UseMatchSocketResult = {
  prismFrame: AuthoritySnapshot | null
  sendSudoku: (frame: AuthoritySnapshot, cell: number, digit: number) => void
  sendBlitz:(frame:AuthoritySnapshot,dir:BlitzDir)=>number
  sendSnake:(frame:AuthoritySnapshot,dir:SnakeDirection)=>number
  sendTower:(frame:AuthoritySnapshot,tick:number)=>number
  sendPrism: (input: PrismDropInput) => void
  connectionState: MatchmakingConnectionState
  match: MatchedPayload | null
  resolution: MatchResolvedPayload | null
  error: string | null
  queueEnded: QueueEndedNotice | null
  waitingLabel: string | null
  guestLinkCode: string | null
  guestLinkMeta: { stake: number; rules: FriendMatchRules } | null
  lobbyCounts: Record<string, number>
  queueEntries: QueueStateEntry[]
  rematchState: RematchState
  rematchStartedInfo: RematchStartedInfo | null
  competitionWaiting: CompetitionWaitingState | null
  turnMatchState: TurnMatchStatePayload | null
  turnMatchEnded: TurnMatchEndedPayload | null
  turnMatchError: TurnMatchErrorPayload | null
  lexiduelState: LexiDuelStatePayload | null
  lexiduelEnded: LexiDuelEndedPayload | null
  lexiduelError: LexiDuelErrorPayload | null
  lexiduelErrorNonce: number
  spotState: SpotStatePayload | null
  spotEnded: SpotEndedPayload | null
  spotError: SpotErrorPayload | null
  penaltyState: PenaltyClashStatePayload | null
  penaltyEnded: PenaltyClashEndedPayload | null
  penaltyError: PenaltyClashErrorPayload | null
  memoryHeistState: MemoryHeistStatePayload | null
  memoryHeistEnded: MemoryHeistEndedPayload | null
  memoryHeistError: MemoryHeistErrorPayload | null
  cancelCompetition: () => void
  submitScore: (payload: SubmitScorePayload) => void
  sendTurnMove: (matchId: string, move: Record<string, unknown>) => void
  resignTurnMatch: (matchId: string) => void
  syncTurnMatch: (matchId: string) => void
  sendLexiDuelGuess: (payload: LexiDuelGuessPayload) => void
  forfeitLexiDuel: (payload: LexiDuelForfeitPayload) => void
  syncLexiDuel: (matchId: string) => void
  spotErrorNonce: number
  readySpot: (payload: SpotReadyPayload) => void
  sendSpot: (payload: SpotTapPayload) => void
  forfeitSpot: (payload: SpotForfeitPayload) => void
  syncSpot: (matchId: string) => void
  sendPenaltyStance: (matchId: string, kickIndex: number, keeperX: number) => void
  sendPenaltyShoot: (matchId: string, kickIndex: number, aimX: number, aimY: number, action: 'charge'|'release'|'strike') => void
  sendPenaltyDive: (matchId: string, kickIndex: number, diveX: number, diveY: number) => void
  skipPenaltyReplay: (matchId: string, kickIndex: number) => void
  forfeitPenaltyClash: (matchId: string) => void
  syncPenaltyClash: (matchId: string) => void
  sendMemoryHeistAnswer: (matchId: string, roundIndex: number, answer: MemoryHeistAnswerChoice) => void
  forfeitMemoryHeist: (matchId: string) => void
  syncMemoryHeist: (matchId: string, received?: string) => void
  // Evidence-only, fire-and-forget — see PROGRESS.md's freeze-frame Known
  // Gaps entry. No-ops if there's no active match yet (nothing to report
  // against).
  reportVisibilityHidden: (matchId: string) => void
  offerRematch: () => void
  acceptRematch: () => void
  declineRematch: () => void
  cancelRematch: () => void
  requestRematch: () => void
  extendQueue: () => void
  disconnect: () => void
}

// Owns exactly one socket connection for one matchmaking attempt — queue,
// outbound friend invite, accept-invite, or guest link. Connect on mount, act, disconnect
// on unmount. Same lifecycle as before; mode only changes the first emit.
export function useMatchSocket(gameId: string, mode: MatchSocketMode = { kind: 'queue' }): UseMatchSocketResult {
  const { t } = useTranslation()
  const tRef = useRef(t)
  tRef.current = t
  const [prismFrame,setPrismFrame] = useState<AuthoritySnapshot|null>(null)
  const prismLatest = useRef<AuthoritySnapshot|null>(null)
  const prismSeq = useRef(0)
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null)
  const intentionalDisconnectRef = useRef(false)
  const currentMatchIdRef = useRef<string | null>(mode.kind === 'match' ? mode.matchId : null)
  const resolutionMatchIdRef = useRef<string | null>(null)
  const hasOfferedForCurrentMatchRef = useRef(false)
  const rematchMetaRef = useRef<RematchMeta | null>(null)
  const rematchStateRef = useRef<RematchState>({ kind: 'idle' })
  const hasMatchRef = useRef(false)
  const activityAttempt = useRef<'queue' | 'invite' | null>(null)
  const readyAckedMatchIdRef = useRef<string | null>(null)
  const [connectionState, setConnectionState] = useState<MatchmakingConnectionState>('connecting')
  const [match, setMatch] = useState<MatchedPayload | null>(null)
  const [resolution, setResolution] = useState<MatchResolvedPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [queueEnded, setQueueEnded] = useState<QueueEndedNotice | null>(null)
  const [waitingLabel, setWaitingLabel] = useState<string | null>(null)
  const [guestLinkCode, setGuestLinkCode] = useState<string | null>(null)
  const [guestLinkMeta, setGuestLinkMeta] = useState<{ stake: number; rules: FriendMatchRules } | null>(() =>
    mode.kind === 'createGuest' && mode.rules
      ? { stake: mode.stake ?? 0, rules: mode.rules }
      : null,
  )
  const [lobbyCounts, setLobbyCounts] = useState<Record<string, number>>({})
  const [queueEntries, setQueueEntries] = useState<QueueStateEntry[]>([])
  const [rematchState, setRematchState] = useState<RematchState>({ kind: 'idle' })
  const [rematchStartedInfo, setRematchStartedInfo] = useState<RematchStartedInfo | null>(null)
  const [competitionWaiting, setCompetitionWaiting] = useState<CompetitionWaitingState | null>(null)
  const [turnMatchState, setTurnMatchState] = useState<TurnMatchStatePayload | null>(() =>
    mode.kind === 'match' ? (mode.initialTurnState ?? null) : null,
  )
  const [turnMatchEnded, setTurnMatchEnded] = useState<TurnMatchEndedPayload | null>(null)
  const [turnMatchError, setTurnMatchError] = useState<TurnMatchErrorPayload | null>(null)
  const [lexiduelState, setLexiduelState] = useState<LexiDuelStatePayload | null>(null)
  const [lexiduelEnded, setLexiduelEnded] = useState<LexiDuelEndedPayload | null>(null)
  const [lexiduelError, setLexiduelError] = useState<LexiDuelErrorPayload | null>(null)
  const [lexiduelErrorNonce, setLexiduelErrorNonce] = useState(0)
  const [spotErrorNonce,setSpotErrorNonce] = useState(0)
  const [spotState, setSpotState] = useState<SpotStatePayload | null>(null)
  const [spotEnded, setSpotEnded] = useState<SpotEndedPayload | null>(null)
  const [spotError, setSpotError] = useState<SpotErrorPayload | null>(null)
  const [penaltyState, setPenaltyState] = useState<PenaltyClashStatePayload | null>(null)
  const [penaltyEnded, setPenaltyEnded] = useState<PenaltyClashEndedPayload | null>(null)
  const [penaltyError, setPenaltyError] = useState<PenaltyClashErrorPayload | null>(null)
  const [memoryHeistState, setMemoryHeistState] = useState<MemoryHeistStatePayload | null>(null)
  const [memoryHeistEnded, setMemoryHeistEnded] = useState<MemoryHeistEndedPayload | null>(null)
  const [memoryHeistError, setMemoryHeistError] = useState<MemoryHeistErrorPayload | null>(null)

  const dispatchRematch = useCallback((event: RematchReducerEvent) => {
    setRematchState((prev) => {
      const next = reduceRematchState(prev, event, {
        nowMs: Date.now(),
        currentMatchId: resolutionMatchIdRef.current ?? currentMatchIdRef.current,
        hasOffered: hasOfferedForCurrentMatchRef.current,
        meta: rematchMetaRef.current,
        cancelledLabel: tRef.current('game.matchCancelledTitle', { defaultValue: 'Match Cancelled' }),
      })
      rematchStateRef.current = next
      return next
    })
  }, [])

  useEffect(() => {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, {
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4_000,
      autoConnect: false,
    })
    socketRef.current = socket
    intentionalDisconnectRef.current = false
    let matchBound = false
    let restoringMatchId: string | null = null

    function closeConnection(message: string, state: 'closed' | 'replaced' = 'closed') {
      intentionalDisconnectRef.current = true
      socket.disconnect()
      setError(message)
      setConnectionState(state)
    }

    function emitModeAction() {
      if (!activityAttempt.current) {
        if (mode.kind === 'queue' && (mode.stake ?? 0) === 0) {
          activityAttempt.current = 'queue'
          trackActivity('queue_start', gameId)
        } else if (mode.kind === 'sendInvite' || mode.kind === 'acceptInvite' ||
                   mode.kind === 'createGuest' || mode.kind === 'joinGuest') {
          activityAttempt.current = 'invite'
          trackActivity('invite_start', gameId)
        }
      }
      if (mode.kind === 'queue') {
        setWaitingLabel('Looking for an opponent…')
        socket.emit('joinQueue', { gameId, currency: mode.currency, stake: mode.stake })
      } else if (mode.kind === 'match') {
        setWaitingLabel('Joining match…')
        socket.emit('match:join', { matchId: mode.matchId })
      } else if (mode.kind === 'competition') {
        setWaitingLabel('Registering competition entry…')
        socket.emit('competition:join', { templateId: mode.templateId })
      } else if (mode.kind === 'sendInvite') {
        setWaitingLabel('Sending invite…')
        socket.emit('inviteFriend', { friendUserId: mode.friendUserId, gameId })
      } else if (mode.kind === 'acceptInvite') {
        setWaitingLabel('Joining match…')
        socket.emit('respondInvite', { inviteId: mode.inviteId, accept: true })
      } else if (mode.kind === 'createGuest') {
        setWaitingLabel('Creating shareable friend invite link…')
        socket.emit('createGuestLink', {
          gameId,
          currency: 'COINS',
          stake: mode.stake ?? 0,
          ...(mode.rules ? { rules: mode.rules } : {}),
        })
      } else if (mode.kind === 'joinGuest') {
        setWaitingLabel('Joining friend match…')
        socket.emit('joinGuestLink', {
          code: mode.code,
          ...(typeof mode.expectedStake === 'number' ? { expectedStake: mode.expectedStake } : {}),
        })
      } else {
        // The server checks authenticated sockets for an active match before
        // this callback runs and emits the authoritative matched payload when
        // one exists. Do not join a fresh queue while restoring that match.
        setWaitingLabel('Restoring your active match…')
      }
    }

    function applyMatched(payload: MatchedPayload, preserveRematchInfo: boolean) {
      const sameMatch = hasMatchRef.current && currentMatchIdRef.current === payload.matchId
      matchBound = true
      restoringMatchId = null
      setError(null)
      setConnectionState('matched')
      setWaitingLabel(null)
      // The server replays live state on rebind. Keep the existing board and
      // metadata visible until that state arrives, including a submitted score.
      if (sameMatch) {
        const submittedScore = payload.submittedScore
        if (submittedScore !== undefined) {
          setMatch((previous) => previous && previous.submittedScore !== submittedScore
            ? { ...previous, submittedScore }
            : previous)
        }
        return
      }

      // A retry keeps the original controller ID even though the transport
      // receives a new ID. A new match starts with the current controller.
      socket.auth = { ...(socket.auth as Record<string, unknown>), resumeControllerId: socket.id }
      hasMatchRef.current = true
      currentMatchIdRef.current = payload.matchId
      resolutionMatchIdRef.current = null
      hasOfferedForCurrentMatchRef.current = false
      rematchMetaRef.current = null
      teardownInviteListeners()
      if (mode.kind === 'queue' && readyAckedMatchIdRef.current !== payload.matchId) {
        readyAckedMatchIdRef.current = payload.matchId
        socket.emit('match:ready', { matchId: payload.matchId })
      }
      setGuestLinkCode(null)
      dispatchRematch({ type: 'matched' })
      if (!preserveRematchInfo) {
        setRematchStartedInfo(null)
      }
      setResolution(null)
      setTurnMatchState(null)
      setTurnMatchEnded(null)
      setTurnMatchError(null)
      setLexiduelState(null)
      setLexiduelEnded(null)
      setLexiduelError(null)
      setSpotState(null)
      setSpotEnded(null)
      setSpotError(null)
      setPenaltyState(null)
      setPenaltyEnded(null)
      setPenaltyError(null)
      setMemoryHeistState(null)
      setMemoryHeistEnded(null)
      setMemoryHeistError(null)
      setMatch(payload)
    }

    socket.on('connect', () => {
      if (intentionalDisconnectRef.current) return
      setError(null)
      if (matchBound || resolutionMatchIdRef.current) {
        setConnectionState('matched')
        return
      }
      if (hasMatchRef.current && currentMatchIdRef.current) {
        // Joining by ID also restores players who already submitted a score
        // and are waiting for the other player to finish.
        restoringMatchId = currentMatchIdRef.current
        setConnectionState('restoring')
        setWaitingLabel('Restoring your match…')
        socket.emit('match:join', { matchId: restoringMatchId })
        return
      }
      setConnectionState('queued')
      emitModeAction()
    })

    socket.on('competition:joined', (payload) => {
      setCompetitionWaiting({
        instanceId: payload.instanceId,
        templateId: payload.templateId,
        seatIndex: payload.seatIndex,
        currentParticipants: payload.currentParticipants,
        participantCapacity: payload.participantCapacity,
        isLocked: payload.currentParticipants >= payload.participantCapacity,
      })
      if (payload.currentParticipants < payload.participantCapacity) {
        setWaitingLabel('Waiting for competitor…')
      } else {
        setWaitingLabel('Competition full! Starting match…')
      }
    })

    const onGuestLinkCreated = (payload: GuestLinkCreatedPayload) => {
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      setGuestLinkCode(payload.code)
      setGuestLinkMeta({ stake: payload.stake ?? 0, rules: payload.rules })
      setWaitingLabel('Waiting for your friend to join via link…')
    }

    const onGuestLinkPending = (payload: { message: string }) => {
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      setWaitingLabel(payload.message)
    }

    const onInviteSent = (payload: { inviteId: string; toUsername: string }) => {
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      if (payload.toUsername === 'Guest Link') {
        setGuestLinkCode(payload.inviteId)
        setWaitingLabel('Waiting for opponent to join via link…')
      } else {
        setWaitingLabel(`Waiting for ${payload.toUsername} to accept…`)
      }
    }

    const onInviteRejected = (payload: { reason?: string }) => {
      // Ignore any late invite expiration/rejection once a match has started.
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      setError(payload.reason || 'Invite was declined.')
      setConnectionState('closed')
    }

    const onInviteError = (payload: { message: string }) => {
      // Ignore any late invite error once a match has started.
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      setError(payload.message)
      setConnectionState('closed')
    }

    function teardownInviteListeners() {
      socket.off('guestLinkCreated', onGuestLinkCreated)
      socket.off('guestLinkPending', onGuestLinkPending)
      socket.off('inviteSent', onInviteSent)
      socket.off('inviteRejected', onInviteRejected)
      socket.off('inviteError', onInviteError)
    }

    socket.on('competition:matched', (payload) => {
      matchBound = true
      hasMatchRef.current = true
      currentMatchIdRef.current = payload.matchId
      resolutionMatchIdRef.current = null
      hasOfferedForCurrentMatchRef.current = false
      rematchMetaRef.current = null
      teardownInviteListeners()
      setError(null)
      setGuestLinkCode(null)
      setConnectionState('matched')
      setWaitingLabel(null)
      dispatchRematch({ type: 'matched' })
      setRematchStartedInfo(null)
      setResolution(null)
      setMatch({
        matchId: payload.matchId,
        gameId: payload.gameId,
        seed: payload.seed,
        opponentUsername: payload.opponentUsername,
      })
    })

    socket.on('competition:cancelled', () => {
      setWaitingLabel('Competition entry cancelled. Your reserved test funds have been returned.')
      setConnectionState('closed')
    })

    socket.on('competition:error', (payload) => {
      let friendlyMsg = payload.message || 'Competition error.'
      if (payload.code === 'INSUFFICIENT_FUNDS') {
        friendlyMsg = 'Insufficient Sandbox Test GEL. Please add test funds to enter.'
      } else if (payload.code === 'GUEST_NOT_ALLOWED') {
        friendlyMsg = 'Guest users cannot enter paid sandbox competitions. Please log in.'
      } else if (payload.code === 'TEMPLATE_DISABLED') {
        friendlyMsg = 'This competition is currently unavailable.'
      } else if (payload.code === 'ALREADY_REGISTERED') {
        friendlyMsg = 'You are already registered in this competition.'
      } else if (payload.code === 'GAME_NOT_ELIGIBLE') {
        friendlyMsg = 'This game is not eligible for paid sandbox competitions.'
      }
      setError(friendlyMsg)
      setConnectionState('closed')
    })

    socket.on('guestLinkCreated', onGuestLinkCreated)
    socket.on('guestLinkPending', onGuestLinkPending)
    socket.on('inviteSent', onInviteSent)
    socket.on('inviteRejected', onInviteRejected)
    socket.on('inviteError', onInviteError)

    socket.on('prism:frame',frame => {
      if(frame.sessionId!==currentMatchIdRef.current||socket!==socketRef.current)return
      const prev = prismLatest.current
      if(prev && prev.sessionId === frame.sessionId && prev.seq >= frame.seq)return
      prismLatest.current = frame
      setPrismFrame(frame)
      if (frame.state === 'READY' && frame.startAt === null) {
        const isSnake = frame.snakeDurationMs !== undefined
        const transport = isSnake || frame.sudokuDuel ? socket : socket.volatile
        transport.emit('prism:input',{
          sessionId:frame.sessionId,instanceId:frame.sessionId,matchId:frame.sessionId,gameId:frame.sudokuDuel?'competitive-sudoku':isSnake?'neon-snake':frame.blitz?'2048-blitz':frame.stack?'stack-tower':'prism-drop',
          version:frame.sudokuDuel?SUDOKU_DUEL_VERSION:isSnake?SNAKE_DUEL_VERSION:frame.blitz?BLITZ_DUEL_VERSION:frame.stack?STACK_DUEL_VERSION:PRISM_DUEL_VERSION,nonce:'',epoch:frame.epoch,seq:++prismSeq.current,snapshot:frame.seq,
        })
      }
    })
    socket.on('matched', (payload) => {
      if (intentionalDisconnectRef.current || socketRef.current !== socket) return
      if (currentMatchIdRef.current && !resolutionMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      // Server reconnects can restore an existing match of another game or
      // stake. Resolve those through MatchPage before loading any board.
      if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current &&
          (payload.gameId !== gameId || payload.stake !== 0 || payload.currency !== 'COINS')) {
        intentionalDisconnectRef.current = true
        setQueueEnded({ type: 'restoreMatch', matchId: payload.matchId })
        socket.disconnect()
        return
      }
      // Fresh matches carry currency; rebind and replay messages omit it.
      if (!hasMatchRef.current && payload.gameId === gameId && payload.currency === 'COINS') {
        if (activityAttempt.current === 'queue') trackActivity('queue_match', gameId)
        if (activityAttempt.current === 'invite') trackActivity('invite_match', gameId)
      }
      applyMatched(payload, false)
    })

    socket.on('rematch:started', (payload) => {
      setRematchStartedInfo({
        previousMatchId: payload.previousMatchId,
        matchId: payload.matchId,
        yourSeat: payload.yourSeat,
        sidesSwapped: payload.sidesSwapped,
      })
      if (currentMatchIdRef.current !== payload.matchId) {
        applyMatched(
          {
            matchId: payload.matchId,
            gameId: payload.gameId,
            seed: payload.seed,
            opponentUsername: payload.opponentUsername,
          },
          true,
        )
      }
    })

    socket.on('turn_match:state', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setTurnMatchError(null)
      setTurnMatchState(payload)
    })

    socket.on('turn_match:ended', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setTurnMatchEnded(payload)
      setTurnMatchState(payload.finalState)
    })

    socket.on('turn_match:error', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setTurnMatchError(payload)
    })

    socket.on('lexiduel:state', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setLexiduelError(null)
      setLexiduelState(payload)
    })

    socket.on('lexiduel:ended', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setLexiduelEnded(payload)
      setLexiduelState(payload.finalState)
    })

    socket.on('lexiduel:error', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setLexiduelError(payload)
      setLexiduelErrorNonce((n) => n + 1)
    })

    socket.on('spot:state', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setSpotError(null)
      setSpotState(payload)
    })

    socket.on('spot:ended', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setSpotEnded(payload)
      setSpotState(payload.finalState)
    })

    socket.on('spot:error', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setSpotErrorNonce(n => n + 1)
      setSpotError(payload)
    })

    socket.on('penalty:state', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setPenaltyError(null)
      setPenaltyState(payload)
    })

    socket.on('penalty:ended', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setPenaltyEnded(payload)
    })

    socket.on('penalty:error', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setPenaltyError(payload)
    })

    socket.on('memory_heist:state', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setMemoryHeistError(null)
      setMemoryHeistState(previous => {
        const next = payload
        if (!next.frameStarted) return next
        if (!previous || previous.matchId !== next.matchId || previous.roundIndex !== next.roundIndex ||
            previous.sceneVariant !== next.sceneVariant) return previous
        return { ...next, observationImage: previous.observationImage }
      })
    })

    socket.on('memory_heist:ended', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setMemoryHeistEnded(payload)
    })

    socket.on('memory_heist:error', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      setMemoryHeistError(payload)
    })

    socket.on('matchResolved', (payload) => {
      if (currentMatchIdRef.current && payload.matchId !== currentMatchIdRef.current) return
      restoringMatchId = null
      delete (socket.auth as Record<string, unknown>).resumeControllerId
      currentMatchIdRef.current = payload.matchId
      resolutionMatchIdRef.current = payload.matchId
      hasOfferedForCurrentMatchRef.current = false
      rematchMetaRef.current = payload.rematchMeta ?? null
      const unavailableReason =
        payload.outcome === 'void'
          ? tRef.current('game.matchCancelledTitle', { defaultValue: 'Match Cancelled' })
          : tRef.current('rematch.opponentDisconnectedNotice', { defaultValue: 'Opponent left.' })
      dispatchRematch({ type: 'matchResolved', payload, unavailableReason })
      setResolution(payload)
    })

    // Listen exclusively to canonical rematch:* events so legacy aliases never double-fire.
    socket.on('rematch:waiting', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId !== resolutionMatchIdRef.current) return
      hasOfferedForCurrentMatchRef.current = true
      dispatchRematch({ type: 'rematch:waiting', payload })
    })

    socket.on('rematch:offered', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId !== resolutionMatchIdRef.current) return
      dispatchRematch({ type: 'rematch:offered', payload })
    })

    socket.on('rematch:declined', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId !== resolutionMatchIdRef.current) return
      dispatchRematch({ type: 'rematch:declined', payload })
    })

    socket.on('rematch:expired', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId !== resolutionMatchIdRef.current) return
      dispatchRematch({ type: 'rematch:expired', payload })
    })

    socket.on('rematch:canceled', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId !== resolutionMatchIdRef.current) return
      dispatchRematch({ type: 'rematch:canceled', payload })
    })

    socket.on('rematch:unavailable', (payload) => {
      if (resolutionMatchIdRef.current && payload.matchId && payload.matchId !== resolutionMatchIdRef.current) return
      dispatchRematch({ type: 'rematch:unavailable', payload })
    })

    socket.on('queueError', (payload) => {
      if (resolutionMatchIdRef.current) {
        dispatchRematch({
          type: 'rematch:unavailable',
          payload: { matchId: resolutionMatchIdRef.current, reason: payload.message },
        })
        return
      }
      if (!hasMatchRef.current && mode.kind === 'queue') {
        intentionalDisconnectRef.current = true
        setQueueEnded({ type: 'queueError', message: payload.message })
        socket.disconnect()
        return
      }
      setError(payload.message)
    })

    socket.on('queueExpired', (payload) => {
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      intentionalDisconnectRef.current = true
      setQueueEnded({ type: 'queueExpired', message: payload.message })
      socket.disconnect()
    })

    socket.on('queueCancelled', () => {
      if (hasMatchRef.current || resolutionMatchIdRef.current) return
      intentionalDisconnectRef.current = true
      setQueueEnded({ type: 'queueCancelled' })
      socket.disconnect()
    })

    socket.on('lobby:counts', (payload: LobbyCountsPayload) => {
      if (payload && typeof payload.counts === 'object' && payload.counts !== null) {
        setLobbyCounts(payload.counts)
      }
    })

    socket.on('queueStateUpdate', (payload: QueueStateUpdatePayload) => {
      const entries = Array.isArray(payload?.entries) ? payload.entries : []
      setQueueEntries(entries)
      if (payload?.counts && typeof payload.counts === 'object') {
        setLobbyCounts(payload.counts)
      } else {
        const derived: Record<string, number> = {}
        for (const entry of entries) {
          derived[entry.gameId] = (derived[entry.gameId] ?? 0) + 1
        }
        setLobbyCounts(derived)
      }
    })

    socket.on('match:error', (payload) => {
      if (resolutionMatchIdRef.current) return
      if (restoringMatchId && payload.matchId === restoringMatchId) {
        closeConnection('Your match could not be restored.')
      } else if (!hasMatchRef.current && mode.kind === 'match' && payload.matchId === mode.matchId) {
        closeConnection(payload.message || 'Match not found.')
      }
    })

    socket.on('match:replaced', (payload) => {
      if (resolutionMatchIdRef.current || payload.matchId !== currentMatchIdRef.current) return
      closeConnection('Continue playing in the other tab or window.', 'replaced')
    })

    socket.on('connect_error', (err) => {
      if (intentionalDisconnectRef.current) return
      // A failed search must not silently reconnect and enter a queue behind the error screen.
      if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current) {
        intentionalDisconnectRef.current = true
        socket.disconnect()
        setQueueEnded({ type: 'queueError', message: 'Could not connect to matchmaking. Please try again.' })
        return
      }
      if (socket.active) {
        setConnectionState('reconnecting')
        setWaitingLabel('Connection interrupted, reconnecting…')
        return
      }
      closeConnection(err.message || 'Could not connect to matchmaking.')
    })

    socket.on('disconnect', (reason) => {
      matchBound = false
      restoringMatchId = null
      if (intentionalDisconnectRef.current || reason === 'io client disconnect') {
        setConnectionState('closed')
        return
      }
      if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current) {
        setQueueEntries([])
        if (reason === 'io server disconnect') {
          setQueueEnded({ type: 'queueError', message: 'Search disconnected. Please try again.' })
          return
        }
      }
      if (reason === 'io server disconnect') {
        closeConnection('The server closed the match connection.')
        return
      }
      setConnectionState('reconnecting')
      setWaitingLabel('Connection interrupted, reconnecting…')
    })

    socket.io.on('reconnect_failed', () => {
      if (intentionalDisconnectRef.current) return
      closeConnection('Could not reconnect to matchmaking.')
    })

    // Reconnect can emit `matched` immediately during the server connection
    // callback. Attach every listener before opening the transport so that
    // authoritative resume payload cannot be missed.
    void getGuestProof()
      .then((guestTicket) => {
        if (socketRef.current !== socket || intentionalDisconnectRef.current) return
        socket.auth = { ...(socket.auth as Record<string, unknown>), guestTicket, readyAck: true, chessVersion, checkersVersion, connectVersion, heistVersion, lexiVersion }
        socket.connect()
      })
      .catch(() => {
        if (socketRef.current !== socket || intentionalDisconnectRef.current) return
        setError('Could not establish a guest connection. Please retry.')
        setConnectionState('closed')
      })

    return () => {
      intentionalDisconnectRef.current = true
      teardownInviteListeners()
      if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current) {
        socket.emit('cancelQueue')
      }
      if (mode.kind === 'createGuest' && !hasMatchRef.current) {
        socket.emit('cancelGuestLink')
      }
      socket.disconnect()
      socketRef.current = null
    }
    // Mode/gameId are fixed for the lifetime of one MatchLoader instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sendBlitz=useCallback((frame:AuthoritySnapshot,blitzDir:BlitzDir)=>{
    const socket=socketRef.current
    if(!socket?.connected||!frame.blitz||frame.sessionId!==currentMatchIdRef.current||frame.epoch!==prismLatest.current?.epoch)return 0
    const seq=++prismSeq.current
    socket.emit('prism:input',{sessionId:frame.sessionId,instanceId:frame.sessionId,matchId:frame.sessionId,gameId:'2048-blitz',version:BLITZ_DUEL_VERSION,nonce:'',epoch:frame.epoch,seq,snapshot:frame.seq,blitzDir})
    return seq
  },[])
  const sendSudoku = useCallback((frame: AuthoritySnapshot, sudokuCell: number, sudokuDigit: number) => {
    const socket = socketRef.current
    if (!socket?.connected || !frame.sudoku || frame.state !== 'ACTIVE' ||
        frame.sessionId !== currentMatchIdRef.current || frame.epoch !== prismLatest.current?.epoch) return
    socket.emit('prism:input', {
      sessionId: frame.sessionId, instanceId: frame.sessionId, matchId: frame.sessionId, gameId: 'competitive-sudoku',
      version: SUDOKU_DUEL_VERSION, nonce: '', epoch: frame.epoch, seq: ++prismSeq.current,
      snapshot: frame.seq, sudokuCell, sudokuDigit,
    })
  }, [])
  const sendSnake = useCallback((frame: AuthoritySnapshot, snakeDir: SnakeDirection) => {
    const socket = socketRef.current
    if (!socket?.connected || frame.snakeDurationMs === undefined || frame.state !== 'ACTIVE' ||
        frame.sessionId !== currentMatchIdRef.current || frame.epoch !== prismLatest.current?.epoch) return 0
    const seq = ++prismSeq.current
    socket.emit('prism:input', {
      sessionId: frame.sessionId, instanceId: frame.sessionId, matchId: frame.sessionId, gameId: 'neon-snake',
      version: SNAKE_DUEL_VERSION, nonce: '', epoch: frame.epoch, seq, snapshot: frame.seq, snakeDir,
    })
    return seq
  }, [])
  const sendTower=useCallback((frame:AuthoritySnapshot,tick:number)=>{
    const socket=socketRef.current
    if(!socket?.connected||!frame.stack||frame.sessionId!==currentMatchIdRef.current||frame.epoch!==prismLatest.current?.epoch)return 0
    const seq=++prismSeq.current
    socket.emit('prism:input',{sessionId:frame.sessionId,instanceId:frame.sessionId,matchId:frame.sessionId,gameId:'stack-tower',version:STACK_DUEL_VERSION,nonce:'',epoch:frame.epoch,seq,snapshot:frame.seq,drop:true,stackLevel:frame.stack.active.level,stackTick:tick})
    return seq
  },[])
  const sendPrism = useCallback((input: PrismDropInput) => {
    const socket=socketRef.current, frame=prismLatest.current
    if(!socket?.connected || frame?.state!=='ACTIVE') return
    socket.emit('prism:input',{
      ...input,sessionId:frame.sessionId,instanceId:frame.sessionId,matchId:frame.sessionId,
      gameId:'prism-drop',version:PRISM_DUEL_VERSION,nonce:'',epoch:frame.epoch,seq:++prismSeq.current,snapshot:frame.seq,
    })
  },[])
  const submitScore = useCallback((payload: SubmitScorePayload) => {
    socketRef.current?.emit('submitScore', payload)
  }, [])

  const sendTurnMove = useCallback((matchId: string, move: Record<string, unknown>) => {
    socketRef.current?.emit('turn_match:move', { matchId, move })
  }, [])

  const resignTurnMatch = useCallback((matchId: string) => {
    socketRef.current?.emit('turn_match:resign', { matchId })
  }, [])

  const syncTurnMatch = useCallback((matchId: string) => {
    socketRef.current?.emit('turn_match:sync', { matchId })
  }, [])

  const sendLexiDuelGuess = useCallback((payload: LexiDuelGuessPayload) => {
    socketRef.current?.emit('lexiduel:guess', payload)
  }, [])

  const forfeitLexiDuel = useCallback((payload: LexiDuelForfeitPayload) => {
    socketRef.current?.emit('lexiduel:forfeit', payload)
  }, [])

  const syncLexiDuel = useCallback((matchId: string) => {
    socketRef.current?.emit('lexiduel:sync', { matchId })
  }, [])

  const sendSpot = useCallback((payload: SpotTapPayload) => {
    socketRef.current?.emit('spot:tap', payload)
  }, [])
  const readySpot = useCallback((payload: SpotReadyPayload) => {
    socketRef.current?.emit('spot:ready', payload)
  }, [])
  const forfeitSpot = useCallback((payload: SpotForfeitPayload) => {
    socketRef.current?.emit('spot:forfeit', payload)
  }, [])
  const syncSpot = useCallback((matchId: string) => {
    socketRef.current?.emit('spot:sync', { matchId })
  }, [])

  const sendPenaltyStance = useCallback((matchId: string, kickIndex: number, keeperX: number) => {
    socketRef.current?.emit('penalty:stance', { matchId, kickIndex, keeperX })
  }, [])

  const sendPenaltyShoot = useCallback((matchId: string, kickIndex: number, aimX: number, aimY: number, action: 'charge'|'release'|'strike') => {
    socketRef.current?.emit('penalty:shoot', { matchId, kickIndex, aimX, aimY, action, power: 0, timingOffset: 0 })
  }, [])

  const sendPenaltyDive = useCallback((matchId: string, kickIndex: number, diveX: number, diveY: number) => {
    socketRef.current?.emit('penalty:dive', { matchId, kickIndex, diveX, diveY })
  }, [])

  const skipPenaltyReplay = useCallback((matchId: string, kickIndex: number) => {
    socketRef.current?.emit('penalty:skip_replay', { matchId, kickIndex })
  }, [])

  const forfeitPenaltyClash = useCallback((matchId: string) => {
    socketRef.current?.emit('penalty:forfeit', { matchId })
  }, [])

  const syncPenaltyClash = useCallback((matchId: string) => {
    socketRef.current?.emit('penalty:sync', { matchId })
  }, [])

  const sendMemoryHeistAnswer = useCallback(
    (matchId: string, roundIndex: number, answer: MemoryHeistAnswerChoice) => {
      socketRef.current?.emit('memory_heist:answer', { matchId, roundIndex, answer })
    },
    [],
  )

  const forfeitMemoryHeist = useCallback((matchId: string) => {
    socketRef.current?.emit('memory_heist:forfeit', { matchId })
  }, [])

  const syncMemoryHeist = useCallback((matchId: string, received?: string) => {
    socketRef.current?.emit('memory_heist:sync', { matchId, received })
  }, [])

  const reportVisibilityHidden = useCallback((matchId: string) => {
    socketRef.current?.emit('visibilityHidden', { matchId })
  }, [])

  const acceptRematch = useCallback(() => {
    const matchId = resolutionMatchIdRef.current
    if (!matchId) return
    const current = rematchStateRef.current
    const offerId = current.kind === 'offered' ? current.offerId : undefined
    socketRef.current?.emit('rematch:accept', { matchId, offerId })
  }, [])

  const offerRematch = useCallback(() => {
    const matchId = resolutionMatchIdRef.current
    if (!matchId) return
    if (rematchStateRef.current.kind === 'offered') {
      acceptRematch()
      return
    }
    if (hasOfferedForCurrentMatchRef.current) return
    hasOfferedForCurrentMatchRef.current = true
    dispatchRematch({ type: 'local:waiting', matchId, ttlMs: REMATCH_OFFER_TTL_MS })
    socketRef.current?.emit('rematch:offer', { matchId })
  }, [acceptRematch, dispatchRematch])

  const declineRematch = useCallback(() => {
    const matchId = resolutionMatchIdRef.current
    if (!matchId) return
    const current = rematchStateRef.current
    const offerId = current.kind === 'offered' ? current.offerId : undefined
    socketRef.current?.emit('rematch:decline', { matchId, offerId })
    dispatchRematch({
      type: 'local:declined',
      matchId,
      reason: tRef.current('rematch.declinedNotice', { defaultValue: 'Rematch declined.' }),
    })
  }, [dispatchRematch])

  const cancelRematch = useCallback(() => {
    const matchId = resolutionMatchIdRef.current
    if (!matchId) return
    const current = rematchStateRef.current
    if (current.kind !== 'waiting') return
    socketRef.current?.emit('rematch:cancel', { matchId, offerId: current.offerId })
    dispatchRematch({
      type: 'local:canceled',
      matchId,
      reason: tRef.current('rematch.selfCanceledNotice', { defaultValue: 'Rematch offer canceled.' }),
    })
  }, [dispatchRematch])

  const cancelCompetition = useCallback(() => {
    if (competitionWaiting?.instanceId) {
      socketRef.current?.emit('competition:cancel', { instanceId: competitionWaiting.instanceId })
    }
  }, [competitionWaiting?.instanceId])

  const extendQueue = useCallback(() => {
    if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current) {
      socketRef.current?.emit('extendQueue')
    }
  }, [mode.kind])

  const disconnect = useCallback(() => {
    intentionalDisconnectRef.current = true
    const socket = socketRef.current
    if (!socket) return
    if (mode.kind === 'queue' && !hasMatchRef.current && !resolutionMatchIdRef.current) {
      socket.emit('cancelQueue')
    }
    if (mode.kind === 'createGuest' && !hasMatchRef.current) {
      socket.emit('cancelGuestLink')
    }
    if (competitionWaiting?.instanceId && !competitionWaiting.isLocked) {
      socket.emit('competition:cancel', { instanceId: competitionWaiting.instanceId })
    }
    const matchId = resolutionMatchIdRef.current
    const currentRematch = rematchStateRef.current
    if (matchId && currentRematch.kind === 'offered') {
      socket.emit('rematch:decline', { matchId, offerId: currentRematch.offerId })
    } else if (matchId && currentRematch.kind === 'waiting') {
      socket.emit('rematch:cancel', { matchId, offerId: currentRematch.offerId })
    }
    socket.disconnect()
  }, [mode.kind, competitionWaiting?.instanceId, competitionWaiting?.isLocked])

  return {
    connectionState,
    match,
    resolution,
    error,
    queueEnded,
    waitingLabel,
    guestLinkCode,
    guestLinkMeta,
    lobbyCounts,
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
    spotState,
    spotEnded,
    spotError,
    penaltyState,
    penaltyEnded,
    penaltyError,
    memoryHeistState,
    memoryHeistEnded,
    memoryHeistError,
    cancelCompetition,
    prismFrame, sendPrism,sendTower,sendBlitz,sendSnake,sendSudoku,
    submitScore,
    sendTurnMove,
    resignTurnMatch,
    syncTurnMatch,
    sendLexiDuelGuess,
    forfeitLexiDuel,
    syncLexiDuel,
    spotErrorNonce,
    readySpot,
    sendSpot,
    forfeitSpot,
    syncSpot,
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
    requestRematch: offerRematch,
    extendQueue,
    disconnect,
  }
}

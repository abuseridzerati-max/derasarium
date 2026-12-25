import { ConnectReport } from './ConnectReview'
import { CheckersReport } from './CheckersReview'
import { ChessReport } from './ChessReview'
import { LEXIDUEL_PROTOCOL as lexiVersion, CONNECT_4_AUTHORITY_VERSION as connectVersion, BLITZ_CHESS_AUTHORITY_VERSION as chessVersion, CHECKERS_AUTHORITY_VERSION as checkersVersion } from '@derasarium/shared'
import { heistVersion } from '../lib/heistTransport'
import {SnakeDuel} from './SnakeStage'
import {blitzChannel} from './blitzChannel'
import type {BlitzArena} from '@derasarium/games/2048-blitz/arena'
import './blitz-arena.css'
import './blitz.css'
import {LiveReport} from './PenaltyReport'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { io, type Socket } from 'socket.io-client'
import { PrismDropEngine } from '@derasarium/games/prism-drop/engine'
import { PrismDropAudio } from '@derasarium/games/prism-drop/audio'
import { mountPrismControls, resizePrismCanvas } from '@derasarium/games/prism-drop/controls-ui'
import { PrismDropControls } from '@derasarium/games/prism-drop/input'
import { StackTowerEngine } from '@derasarium/games/stack-tower/engine'
import { Blitz2048Engine } from '@derasarium/games/2048-blitz/engine'
import { NeonSnakeEngine } from '@derasarium/games/neon-snake/engine'
import { BrickBreakerEngine } from '@derasarium/games/brick-breaker/engine'
import { BlitzChessEngine } from '@derasarium/games/blitz-chess/engine'
import { clientPointToSquare } from '@derasarium/games/blitz-chess/constants'
import { Connect4Engine } from '@derasarium/games/connect-4/engine'
import { clientPointToColumn, COLS as C4_COLS } from '@derasarium/games/connect-4/constants'
import { CheckersEngine } from '@derasarium/games/checkers/engine'
import { clientPointToCheckersIndex } from '@derasarium/games/checkers/constants'
import type {
  AuthorityBinding,
  AuthoritySnapshot,
  ClientToServerEvents,
  CompetitionMatchedPayload,
  CompetitionTemplate,
  LexiDuelGuessPayload,
  LexiDuelForfeitPayload,
  LexiDuelEndedPayload,
  LexiDuelErrorPayload,
  LexiDuelStatePayload,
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
  ServerToClientEvents,
  TurnMatchEndedPayload,
  TurnMatchErrorPayload,
  TurnMatchStatePayload,
} from '@derasarium/shared'
import { useTranslation } from 'react-i18next'
import { API_URL, apiFetch, ApiError } from '../lib/api'
import {
  competitionErrorKey,
  isCriticalCompetitionStatus,
  moneyLabel,
  resolveCompetitionErrorReason,
  type PlayerCompetition,
} from '../lib/competitionPresentation'
import { EXIT_CONFIRM_TIMEOUT_MS, nextExitGuardStep } from '../matchmaking/exitGuardState'
import { CompetitionPlayerSlots, CompetitionTerms, CompetitionRules, CompetitionResult, CompetitionBracket } from '../components/CompetitionUI'
import '../components/competition.css'
import { useAuth } from '../auth/AuthContext'
import { registerCompetitionFullscreenOverlay } from '../support/supportEvents'
import { AuthorityPresentation } from './authorityPresentation'
import { FINAL_REVEAL_HOLD_MS, FinalRevealBanner } from './FinalRevealBanner'
import { LexiDuelReport } from './LexiDuelReport'
import { LexiDuelMatch } from './LexiDuelMatch'
import { MemoryHeistMatch, MemoryHeistMatchReport } from './MemoryHeistMatch'
import { SpotReport } from './SpotReport'
import { SpotMatch } from './SpotMatch'
import { PenaltyClashMatch } from './PenaltyClashMatch'
import { TurnBasedPvpMatch } from './TurnBasedPvpMatch'

export const DISMISSED_COMPETITION_KEY = 'derasarium_dismissed_competition'

/** Competition renderer: never calls engine.update and never submits a final score. */
export type CompetitionLobbyState = { instance:PlayerCompetition|null; status:string; canCancel:boolean; cancel:()=>void; retry:()=>void }
export function AuthorityCompetition({ gameId = 'prism-drop', templateId, template, inviteCode, onExit, onComplete, renderLobby, onCancelled, onBoardMatched }: { gameId?: string; templateId: string; template?: CompetitionTemplate; inviteCode?: string; onExit: () => void; onComplete?:()=>void; renderLobby?:(state:CompetitionLobbyState)=>ReactNode; onCancelled?:()=>void; onBoardMatched?:(instanceId:string)=>void }) {
  const { t, i18n } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const connection = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null)
  const binding = useRef<AuthorityBinding | null>(null)
  const waitingInstance = useRef<string | null>(null)
  const activeInstanceIdRef = useRef<string | null>(null)
  const exitedRef = useRef(false)
  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const controls = useRef({ left:false,right:false,up:false,down:false,fire:false })
  const keyControls = useRef({ left:false,right:false,up:false,down:false,fire:false })
  const activePointers = useRef(new Map<number, 'left'|'right'|'up'|'down'|'fire'>())
  const movePulses = useRef({ moveUp:false,moveDown:false,moveLeft:false,moveRight:false })
  const [snakeFrame,setSnakeFrame]=useState<AuthoritySnapshot>()
  const blitzDock=useRef<HTMLDivElement>(null)
  const prismDock = useRef<HTMLDivElement>(null)
  const pendingChessMove = useRef<{ moveFrom?: string; moveTo?: string; resign?: boolean }>({})
  const chessRendererRef = useRef<BlitzChessEngine | null>(null)
  const pendingC4Move = useRef<{ dropCol?: number; resign?: boolean }>({})
  const c4RendererRef = useRef<Connect4Engine | null>(null)
  const pendingChkMove = useRef<{ from?: number; to?: number; resign?: boolean }>({})
  const chkRendererRef = useRef<CheckersEngine | null>(null)
  const dropPulse = useRef(false)
  const [status,setStatus] = useState('connecting')
  const [countdown,setCountdown] = useState(0)
  const [instance,setInstance] = useState<PlayerCompetition|null>(null)
  const [hasSession,setHasSession] = useState(false)
  const [enteredPlay,setEnteredPlay] = useState(false)
  const refreshInstance=useRef<(()=>void)|null>(null)
  const [active,setActive] = useState(false)
  const [terminal,setTerminal] = useState(false)
  const [latencyVoid, setLatencyVoid] = useState(false)
  const [canCancel,setCanCancel] = useState(false)
  const [pvpMatch, setPvpMatch] = useState<CompetitionMatchedPayload | null>(null)
  const [pvpState, setPvpState] = useState<TurnMatchStatePayload | null>(null)
  const [pvpEnded, setPvpEnded] = useState<TurnMatchEndedPayload | null>(null)
  const [boardHistory, setBoardHistory] = useState<TurnMatchEndedPayload[]>([])
  const [pvpError, setPvpError] = useState<TurnMatchErrorPayload | null>(null)
  const [lexiHistory, setLexiHistory] = useState<LexiDuelEndedPayload[]>([])
  const [socketConnected, setSocketConnected] = useState(false)
  const [lexiState, setLexiState] = useState<LexiDuelStatePayload | null>(null)
  const [lexiEnded, setLexiEnded] = useState<LexiDuelEndedPayload | null>(null)
  const [lexiError, setLexiError] = useState<LexiDuelErrorPayload | null>(null)
  const [lexiErrorNonce, setLexiErrorNonce] = useState(0)
  const [spotHistory, setSpotHistory] = useState<SpotEndedPayload[]>([])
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
  const pvpActiveRef = useRef(false)
  const pvpMatchIdRef = useRef<string | null>(null)
  const [pendingReveal, setPendingReveal] = useState<'round-complete' | 'terminal' | null>(null)
  const pendingRevealRef = useRef<'round-complete' | 'terminal' | null>(null)
  const revealTimerRef = useRef<number | null>(null)
  const flushRevealRef = useRef<(() => void) | null>(null)
  const [diagnostics,setDiagnostics] = useState('')
  const diagnosticEnabled=(import.meta.env.DEV||window.location.hostname==='staging.derasarium.com')&&new URLSearchParams(window.location.search).has('authorityDiagnostics')
  const diagnosticRequested=useRef(false)
  const firePulse=useRef(false)
  const { refreshUser, user } = useAuth()
  const userId = useRef(user?.id);userId.current=user?.id
  const refresh = useRef(refreshUser); refresh.current=refreshUser
  const boardMatched = useRef(onBoardMatched)
  boardMatched.current = onBoardMatched
  const finish=useRef(onComplete);finish.current=onComplete
  const cancelled=useRef(onCancelled);cancelled.current=onCancelled
  const inviteCodeRef=useRef(inviteCode);inviteCodeRef.current=inviteCode
  const currencyRef=useRef<CompetitionTemplate['currency'] | undefined>(template?.currency)
  currencyRef.current=instance?.currency??template?.currency
  const triggerSend = useRef<(()=>void)|null>(null)
  const gameTitle = gameId === 'penalty-clash' ? 'Penalty Clash' : gameId === 'stack-tower' ? 'Stack Tower' : gameId === '2048-blitz' ? '2048 Blitz' : gameId === 'neon-snake' ? 'Neon Snake' : gameId === 'memory-heist' ? 'Memory Heist' : gameId === 'brick-breaker' ? 'Brick Breaker' : gameId === 'blitz-chess' ? 'Blitz Chess' : gameId === 'connect-4' ? 'Connect 4' : gameId === 'checkers' ? 'Checkers' : gameId === 'lexiduel' ? 'LexiDuel Classic' : gameId === 'spot-the-difference' ? 'Spot the Difference' : 'Prism Drop'
  const syncBlasterControls = () => {
    let pLeft = false, pRight = false, pUp = false, pDown = false, pFire = false
    for (const c of activePointers.current.values()) {
      if (c === 'left') pLeft = true
      else if (c === 'right') pRight = true
      else if (c === 'up') pUp = true
      else if (c === 'down') pDown = true
      else if (c === 'fire') pFire = true
    }
    controls.current.left = keyControls.current.left || pLeft
    controls.current.right = keyControls.current.right || pRight
    controls.current.up = keyControls.current.up || pUp
    controls.current.down = keyControls.current.down || pDown
    controls.current.fire = keyControls.current.fire || pFire
  }
  useEffect(()=>{
    const renderer = gameId === 'stack-tower'
        ? new StackTowerEngine(1)
        : gameId === '2048-blitz'
          ? new Blitz2048Engine(1)
          : gameId === 'neon-snake'
            ? new NeonSnakeEngine(1)
            : gameId === 'brick-breaker'
                ? new BrickBreakerEngine(1)
                : gameId === 'blitz-chess'
                  ? new BlitzChessEngine(1)
                  : gameId === 'connect-4'
                    ? new Connect4Engine(1)
                    : gameId === 'checkers'
                      ? new CheckersEngine(1)
                      : new PrismDropEngine(1)
    chessRendererRef.current = renderer instanceof BlitzChessEngine ? renderer : null
    c4RendererRef.current = renderer instanceof Connect4Engine ? renderer : null
    chkRendererRef.current = renderer instanceof CheckersEngine ? renderer : null
    renderer.resize(1280, 720)
    const prismRenderer = gameId === 'prism-drop' && renderer instanceof PrismDropEngine ? renderer : null
    const prismControls = new PrismDropControls()
    const prismAudio = prismRenderer ? new PrismDropAudio() : null
    const prismUi = prismRenderer && prismDock.current && canvas.current ? mountPrismControls({
      host: prismDock.current,
      canvas: canvas.current,
      controls: prismControls,
      onSettings: settings => {
        prismAudio?.configure(settings)
        prismRenderer.setPresentation({
          reducedMotion: settings.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        })
      },
      onGesture: () => prismAudio?.unlock(),
    }) : null
    let prismPlaying = false
    let lastPrismSend = -Infinity
    let lastPrismSoftDrop = false
    let lastPrismDiagnosticStep = -1
    const setPrismPlaying = (playing: boolean) => {
      if (!prismUi || prismPlaying === playing) return
      prismPlaying = playing
      prismUi.setEnabled(playing)
      if (playing && !document.hidden) prismAudio?.start()
      else prismAudio?.pause()
    }
    const syncCanvasBacking = () => {
      const el = canvas.current
      if (!el) return
      if (prismRenderer) {
        resizePrismCanvas(el)
        return
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.round(1280 * dpr)
      const targetH = Math.round(720 * dpr)
      if (el.width !== targetW || el.height !== targetH) {
        el.width = targetW
        el.height = targetH
      }
    }
    syncCanvasBacking()
    const prismCanvasObserver = prismRenderer && canvas.current && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(entries => {
        if (entries.some(({ contentRect }) => contentRect.width > 0 && contentRect.height > 0)) syncCanvasBacking()
      }) : null
    if (canvas.current) prismCanvasObserver?.observe(canvas.current)
    window.addEventListener('resize', syncCanvasBacking)
    const storageKey=`authority:${templateId}`
    // A result may arrive while this page is offline, even as the next round starts.
    const pendingLexiReports = new Set<string>()
    const pendingSpotReports = new Set<string>()
    let towerFrame:AuthoritySnapshot|null=null
    let instanceId:string|null=sessionStorage.getItem(storageKey), seq=0, snapshot:AuthoritySnapshot|null=null, complete=false, pendingRecovery=false
    activeInstanceIdRef.current=instanceId
    exitedRef.current=false
    let presentation=new AuthorityPresentation(), animation=0, diagnosticStarted=0, lastStatus=''
    let reading:AbortController|null=null, ticketRequest:AbortController|null=null, disposed=false, completionReported=false, currentStatus:string|undefined, authFailure:string|undefined
    const reportComplete=()=>{if(!completionReported){completionReported=true;finish.current?.()}}
    const readInstance=async()=>{
      if(!instanceId||reading||exitedRef.current)return
      const controller=new AbortController();reading=controller
      const timeout=window.setTimeout(()=>controller.abort(),6000)
      try {
        const result=await apiFetch<{instance:PlayerCompetition}>(`/api/competitions/instances/${encodeURIComponent(instanceId)}`,{signal:controller.signal})
        if(disposed||exitedRef.current)return
        currentStatus=result.instance.status
        activeInstanceIdRef.current=result.instance.id
        setInstance(result.instance)
        setCanCancel(!binding.current&&!pvpActiveRef.current&&result.instance.status==='PENDING_ENTRANTS'&&result.instance.participants.some(p=>p.userId===userId.current))
        if(['SETTLED','CANCELLED','VOIDED'].includes(result.instance.status)||result.instance.tournament?.playerState==='ELIMINATED') {
          if(pendingRevealRef.current){
            sessionStorage.removeItem(storageKey);setCanCancel(false);reportComplete()
          } else {
            complete=true;pvpActiveRef.current=false;pvpMatchIdRef.current=null;setPvpMatch(null);setTerminal(true);setActive(false);setCanCancel(false);sessionStorage.removeItem(storageKey);neutral();reportComplete()
          }
        } else if(!binding.current&&!pvpActiveRef.current&&result.instance.status==='PENDING_ENTRANTS'){
          if(result.instance.currentParticipants>=result.instance.participantCapacity){
            pendingRecovery=true;setEnteredPlay(true);say('starting')
          } else say('waiting')
        } else if(!binding.current&&!pvpActiveRef.current&&['LOCKED','ACTIVE'].includes(result.instance.status)){
          pendingRecovery=true
          setEnteredPlay(true)
          if(socket.connected)socket.emit('authority:resume',{instanceId})
          say(result.instance.tournament&&result.instance.status==='ACTIVE'&&result.instance.tournament.playerState==='WAITING'?'knockout.nextRound':'starting')
        } else if(!binding.current&&!pvpActiveRef.current&&result.instance.tournament){pendingRecovery=true;setEnteredPlay(true);say('knockout.nextRound')}
      } catch { if(!disposed&&!exitedRef.current&&!complete&&!binding.current&&!pvpActiveRef.current)say('waitingRetry') }
      finally {window.clearTimeout(timeout);reading=null}
    }
    refreshInstance.current=()=>{if(!socket.connected)socket.connect();else void readInstance()}
    const controlEvidence={samples:0,minX:1280,maxX:0,minY:720,maxY:0,maxScore:0,maxBullets:0,directions:[] as string[],activeMs:0,terminalState:''}
    const say=(text:string)=>{if(text!==lastStatus){lastStatus=text;setStatus(text)}}
    waitingInstance.current=instanceId
    const socket:Socket<ServerToClientEvents,ClientToServerEvents>=io(API_URL,{withCredentials:true,autoConnect:false,
      auth:callback=>{authFailure=undefined;const controller=new AbortController();ticketRequest=controller
        const timeout=window.setTimeout(()=>controller.abort(),6000)
        void apiFetch<{token:string}>('/api/auth/socket-ticket',{method:'POST',signal:controller.signal})
        .then(result=>{if(!disposed)callback({socketTicket:result.token, chessVersion, checkersVersion, connectVersion, heistVersion, lexiVersion})})
        .catch(error=>{if(!disposed){authFailure=error instanceof ApiError&&[401,403].includes(error.status)?`errors.${resolveCompetitionErrorReason('signIn',currencyRef.current)}`:'connectionError';say(authFailure);callback({socketTicket:null})}})
        .finally(()=>{window.clearTimeout(timeout);if(ticketRequest===controller)ticketRequest=null})},
    })
    connection.current=socket
    socket.on('authority:probe',ack=>ack())
    socket.on('connect',()=>{
      setSocketConnected(true)
      for (const matchId of pendingLexiReports) socket.emit('lexiduel:sync',{matchId})
      for (const matchId of pendingSpotReports) socket.emit('spot:sync',{matchId})
      if(complete)return
      if(instanceId) socket.emit('authority:resume',{instanceId})
      else if(inviteCodeRef.current) socket.emit('competition:join',{templateId,inviteCode:inviteCodeRef.current})
      else socket.emit('competition:join',{templateId})
    })
    socket.on('competition:joined',p=>{
      if(exitedRef.current)return
      instanceId=p.instanceId;activeInstanceIdRef.current=p.instanceId;waitingInstance.current=p.instanceId;sessionStorage.setItem(storageKey,p.instanceId)
      if(!binding.current&&!pvpActiveRef.current){
        if(p.currentParticipants>=p.participantCapacity){pendingRecovery=true;setEnteredPlay(true);say('starting')}
        else say('waiting')
      }
      void readInstance();void refresh.current()
    })
    const clearRevealHold=()=>{
      if(revealTimerRef.current!==null){window.clearTimeout(revealTimerRef.current);revealTimerRef.current=null}
      pendingRevealRef.current=null
      setPendingReveal(null)
    }
    const commitReveal=(kind:'round-complete'|'terminal')=>{
      clearRevealHold()
      if(kind==='round-complete'){
        binding.current=null;pvpActiveRef.current=false;pvpMatchIdRef.current=null;setPvpMatch(null);setPvpState(null);setPvpEnded(null);setPvpError(null);setLexiState(null);setLexiEnded(null);setLexiError(null);setSpotState(null);setSpotEnded(null);setSpotError(null);setPenaltyState(null);setPenaltyEnded(null);setPenaltyError(null);setMemoryHeistError(null);snapshot=null;presentation=new AuthorityPresentation();setHasSession(false);setActive(false);neutral();pendingRecovery=true;say('knockout.nextRound');void readInstance();return
      }
      complete=true;pvpActiveRef.current=false;pvpMatchIdRef.current=null;setPvpMatch(null);sessionStorage.removeItem(storageKey);setTerminal(true);setActive(false);setCanCancel(false);neutral()
      reportComplete()
      void readInstance();void refresh.current()
    }
    flushRevealRef.current=()=>{const kind=pendingRevealRef.current;if(kind)commitReveal(kind)}
    socket.on('competition:matched',p=>{
      if(complete||exitedRef.current)return
      clearRevealHold()
      pvpActiveRef.current=true
      pvpMatchIdRef.current=p.matchId
      if (p.gameId === 'lexiduel') pendingLexiReports.add(p.matchId)
      if (p.gameId === 'spot-the-difference') pendingSpotReports.add(p.matchId)
      binding.current=null
      pendingRecovery=false
      waitingInstance.current=null
      instanceId=p.instanceId
      activeInstanceIdRef.current=p.instanceId
      sessionStorage.setItem(storageKey,p.instanceId)
      setCanCancel(false)
      setHasSession(true)
      setEnteredPlay(true)
      setActive(true)
      if (p.gameId === 'checkers' || p.gameId === 'connect-4' || p.gameId === 'lexiduel' || p.gameId === 'spot-the-difference') boardMatched.current?.(p.instanceId)
      setPvpMatch(p)
      setPvpEnded(null)
      setPvpError(null)
      setLexiState(previous => previous?.matchId === p.matchId ? previous : null)
      setLexiEnded(null)
      setLexiError(null)
      setSpotState(null)
      setSpotEnded(null)
      setSpotError(null)
      setPenaltyState(null)
      setPenaltyEnded(null)
      setPenaltyError(null)
      setMemoryHeistState(null)
      setMemoryHeistEnded(null)
      setMemoryHeistError(null)
      say(p.gameId==='connect-4'?'connect4Controls':p.gameId==='checkers'?'checkersControls':p.gameId==='lexiduel'?'lexiduelControls':p.gameId==='spot-the-difference'?'spotControls':p.gameId==='penalty-clash'?'penaltyClashControls':p.gameId==='memory-heist'?'memoryHeistControls':'blitzChessControls')
      void readInstance()
    })
    socket.on('turn_match:state',p=>{
      if(complete)return
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setPvpError(null)
      setPvpState(p)
    })
    socket.on('turn_match:ended',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      // Keep completed games across ROUND_COMPLETE and immediate draw replays.
      if((p.gameId === 'checkers' || p.gameId === 'connect-4') && p.matchId === pvpMatchIdRef.current && p.finalState.matchId === p.matchId) {
        setBoardHistory(games => games.some(game => game.matchId === p.matchId) ? games : [...games, p])
      }
      setPvpEnded(p)
      setPvpState(p.finalState)
      setActive(false)
    })
    socket.on('turn_match:error',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setPvpError(p)
    })
    socket.on('lexiduel:state',p=>{
      if(complete)return
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setLexiError(null)
      setLexiState(p)
    })
    socket.on('lexiduel:ended',p=>{
      if (p.finalState.matchId !== p.matchId || !pendingLexiReports.delete(p.matchId)) return
      setLexiHistory(games => games.some(g => g.finalState.roundId === p.finalState.roundId) ? games : [p, ...games])
      if (p.matchId !== pvpMatchIdRef.current) return
      setLexiEnded(p)
      setLexiState(p.finalState)
      setActive(false)
    })
    socket.on('lexiduel:error',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setLexiError(p)
      setLexiErrorNonce(n=>n+1)
    })
    socket.on('spot:state',p=>{
      if(complete)return
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setSpotError(null)
      setSpotState(p)
    })
    socket.on('spot:ended',p=>{
      if (p.finalState.matchId !== p.matchId || !pendingSpotReports.delete(p.matchId)) return
      setSpotHistory(games => [p, ...games])
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setSpotEnded(p)
      setSpotState(p.finalState)
      setActive(false)
    })
    socket.on('spot:error',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setSpotErrorNonce(n => n + 1)
      setSpotError(p)
    })
    socket.on('penalty:state',p=>{
      if(complete)return
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setPenaltyError(null)
      setPenaltyState(p)
    })
    socket.on('penalty:ended',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setPenaltyEnded(p)
      setActive(false)
    })
    socket.on('penalty:error',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setPenaltyError(p)
    })
    socket.on('memory_heist:state',p=>{
      if(complete)return
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setMemoryHeistError(null)
      setMemoryHeistState(previous => {
        const next = p
        if (!next.frameStarted) return next
        if (!previous || previous.matchId !== next.matchId || previous.roundIndex !== next.roundIndex ||
            previous.sceneVariant !== next.sceneVariant) return previous
        return { ...next, observationImage: previous.observationImage }
      })
    })
    socket.on('memory_heist:ended',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setMemoryHeistEnded(p)
      setActive(false)
    })
    socket.on('memory_heist:error',p=>{
      if(pvpMatchIdRef.current&&p.matchId!==pvpMatchIdRef.current)return
      setMemoryHeistError(p)
    })
    socket.on('competition:cancelled',()=>{clearRevealHold();complete=true;sessionStorage.removeItem(storageKey);setTerminal(true);setCanCancel(false);reportComplete();void readInstance();void refresh.current();cancelled.current?.()})
    socket.on('competition:error',p=>say(`errors.${resolveCompetitionErrorReason(competitionErrorKey(p.code),currencyRef.current)}`))
    socket.on('authority:error',p=>{
      if(complete)return
      if(['NOT_ACTIVE','INPUT_STALE','INPUT_SEQUENCE','ILLEGAL_READY'].includes(p.code))return
      if(['RESULT_PENDING_RECOVERY','SESSION_UNAVAILABLE','SESSION_TERMINAL','ACCOUNTING_PENDING'].includes(p.code))pendingRecovery=true
      say(p.code==='CONTROLLER_REPLACED'?'otherWindow':currentStatus==='PENDING_ENTRANTS'?'waiting':currentStatus==='LOCKED'?'starting':'recovering')
      void readInstance()
      if(p.code==='CONTROLLER_REPLACED') {socket.disconnect();setActive(false)}
    })
    socket.on('authority:session',p=>{if(complete||exitedRef.current)return;binding.current=p;pendingRecovery=false;setHasSession(true);setEnteredPlay(true);waitingInstance.current=null;setCanCancel(false);instanceId=p.instanceId;activeInstanceIdRef.current=p.instanceId;sessionStorage.setItem(storageKey,p.instanceId);seq=0;snapshot=null;setSnakeFrame(undefined);towerFrame=null;blitzSent=0;neutral();presentation=new AuthorityPresentation();socket.emit('authority:ready',p);void readInstance()})
    socket.on('authority:snapshot',p=>{
      if(complete)return
      const received=performance.now()
      if(!binding.current||!presentation.accept(p,binding.current.sessionId,binding.current.epoch,received,document.hidden))return
      snapshot=p
      if(gameId==='neon-snake')setSnakeFrame(p)
      presentation.applied(performance.now())
      const playing=p.state==='ACTIVE'&&p.startAt!==null&&p.serverTime>=p.startAt
      setActive(playing)
      setPrismPlaying(playing)
      if(prismRenderer && prismAudio && (playing || p.gameOver)){
        prismRenderer.hydrateFromSnapshot(p)
        if (!document.hidden) prismAudio.observe(prismRenderer)
      }
      if(playing){
        controlEvidence.samples++
        if(p.shipX!==undefined){controlEvidence.minX=Math.min(controlEvidence.minX,p.shipX);controlEvidence.maxX=Math.max(controlEvidence.maxX,p.shipX)}
        if(p.shipY!==undefined){controlEvidence.minY=Math.min(controlEvidence.minY,p.shipY);controlEvidence.maxY=Math.max(controlEvidence.maxY,p.shipY)}
        controlEvidence.maxScore=Math.max(controlEvidence.maxScore,p.score)
        if(p.bullets)controlEvidence.maxBullets=Math.max(controlEvidence.maxBullets,p.bullets.length)
      }
      else if(['COMPLETED','VOIDED','FORFEITED'].includes(p.state)){controlEvidence.terminalState=p.state;neutral()}
      setCountdown(p.startAt?Math.max(0,Math.ceil((p.startAt-p.serverTime)/1000)):0)
      say(p.state==='COMPLETED'?'runComplete':playing?(gameId==='stack-tower'?'stackTowerControls':gameId==='2048-blitz'?'blitz2048Controls':gameId==='neon-snake'?'neonSnakeControls':gameId==='brick-breaker'?'brickBreakerControls':gameId==='blitz-chess'?'blitzChessControls':gameId==='connect-4'?'connect4Controls':gameId==='checkers'?'checkersControls':'prismDropControls'):p.state==='VOIDED'?'recovering':p.startAt?'countdown':'starting')
    })
    socket.on('authority:outcome',p=>{
      const expectedMatchId=binding.current?.matchId??pvpMatchIdRef.current
      if(p.matchId&&expectedMatchId&&p.matchId!==expectedMatchId)return
      setLatencyVoid(p.status==='VOIDED' && p.reason==='LATENCY_ADMISSION_FAILED')
      const skipHold=['CANCELLED','VOIDED','ABANDONED'].includes(p.status??'')
      if (prismAudio && !skipHold && !document.hidden) {
        prismAudio.finish(!p.winnerUserId ? 'draw' : p.winnerUserId===userId.current ? 'win' : 'loss')
      }
      if(p.status==='ROUND_COMPLETE'){
        if(pvpActiveRef.current&&!skipHold&&gameId!=='memory-heist'){
          if(pendingRevealRef.current)return
          setActive(false);neutral()
          pendingRevealRef.current='round-complete';setPendingReveal('round-complete')
          void readInstance()
          revealTimerRef.current=window.setTimeout(()=>{commitReveal('round-complete')},FINAL_REVEAL_HOLD_MS)
          return
        }
        commitReveal('round-complete');return
      }
      if(pvpActiveRef.current&&!skipHold&&gameId!=='memory-heist'){
        if(pendingRevealRef.current)return
        setActive(false);setCanCancel(false);neutral()
        sessionStorage.removeItem(storageKey);reportComplete()
        pendingRevealRef.current='terminal';setPendingReveal('terminal')
        void readInstance();void refresh.current()
        revealTimerRef.current=window.setTimeout(()=>{commitReveal('terminal')},FINAL_REVEAL_HOLD_MS)
        return
      }
      commitReveal('terminal')
      if(typeof p.yourScore==='number'){renderer.score=p.yourScore;const ctx=canvas.current?.getContext('2d');if(ctx)renderer.render(ctx)}
    })
    socket.on('disconnect',()=>{setSocketConnected(false);neutral();setPrismPlaying(false);setActive(false);if(!complete)say('reconnecting')})
    socket.on('connect_error',error=>say(authFailure??(error.message==='unauthorized'?`errors.${resolveCompetitionErrorReason('signIn',currencyRef.current)}`:'connectionError')))
    const sendControls = () => {
      if(prismRenderer) prismControls.advance(Math.floor(performance.now() * 0.06))
      if(complete||!socket.connected||!binding.current||!snapshot||snapshot.state!=='ACTIVE')return
      if(prismRenderer && (!prismPlaying || document.hidden || performance.now()-presentation.receivedAt>400)) return
      if(diagnosticEnabled&&diagnosticRequested.current&&snapshot.startAt!==null&&snapshot.serverTime>=snapshot.startAt){
        if(!diagnosticStarted)diagnosticStarted=performance.now()
        const elapsed=performance.now()-diagnosticStarted
        controlEvidence.activeMs=elapsed
        if(elapsed<24000){
          if(gameId==='brick-breaker'){
            const direction=Math.floor(elapsed/1500)%2===0?'left':'right'
            controls.current={left:direction==='left',right:direction==='right',up:false,down:false,fire:false}
            if(controlEvidence.directions.at(-1)!==direction)controlEvidence.directions.push(direction)
          }else if(gameId==='2048-blitz'||gameId==='neon-snake'){
            const step=Math.floor(elapsed/500)%4
            const dir=step===0?'moveLeft':step===1?'moveDown':step===2?'moveRight':'moveUp'
            movePulses.current[dir]=true
            if(controlEvidence.directions.at(-1)!==dir)controlEvidence.directions.push(dir)
          }else if(gameId==='stack-tower'){
            if(Math.floor(elapsed/900)>controlEvidence.directions.length){
              dropPulse.current=true
              controlEvidence.directions.push('drop')
            }
          }else if(prismRenderer){
            const step=Math.floor(elapsed/800)
            if (step !== lastPrismDiagnosticStep) {
              lastPrismDiagnosticStep = step
              const command = (['moveLeft', 'rotateCw', 'moveRight', 'hardDrop'] as const)[step % 4]
              if (command) {
                prismControls.tap(command)
                controlEvidence.directions.push(command)
              }
            }
          }
        }else{diagnosticRequested.current=false;neutral()}
      }
      if(gameId==='checkers'){
        const m=pendingChkMove.current
        pendingChkMove.current={}
        socket.volatile.emit('authority:controls',{
          ...binding.current,
          seq:++seq,
          snapshot:snapshot.seq,
          ...(m.resign?{resign:true}:m.from!==undefined&&m.to!==undefined?{chkFrom:m.from,chkTo:m.to}:{}),
        })
      }else if(gameId==='connect-4'){
        const m=pendingC4Move.current
        pendingC4Move.current={}
        socket.volatile.emit('authority:controls',{
          ...binding.current,
          seq:++seq,
          snapshot:snapshot.seq,
          ...(m.resign?{resign:true}:m.dropCol!==undefined?{dropCol:m.dropCol}:{}),
        })
      }else if(gameId==='blitz-chess'){
        const m=pendingChessMove.current
        pendingChessMove.current={}
        socket.volatile.emit('authority:controls',{
          ...binding.current,
          seq:++seq,
          snapshot:snapshot.seq,
          ...(m.resign?{resign:true}:m.moveFrom&&m.moveTo?{moveFrom:m.moveFrom,moveTo:m.moveTo}:{}),
        })
      }else if(gameId==='brick-breaker'){
        socket.volatile.emit('authority:controls',{
          ...binding.current,
          seq:++seq,
          snapshot:snapshot.seq,
          left:controls.current.left,
          right:controls.current.right,
        })
      }else if(gameId==='2048-blitz'||gameId==='neon-snake'){
        const moves=movePulses.current
        movePulses.current={moveUp:false,moveDown:false,moveLeft:false,moveRight:false}
        const channel=blitzChannel(moves,performance.now()-presentation.receivedAt,document.hidden)
        if(channel==='skip')return
        const packet={...binding.current,seq:++seq,snapshot:snapshot.seq}
        if(channel==='heartbeat'){
          socket.volatile.emit('authority:controls',packet)
          return
        }
        socket.emit('authority:controls',{...packet,...moves})
        if(gameId==='2048-blitz'){blitzSent=seq;blitzSentAt=performance.now()}
      }else if(gameId==='stack-tower'){
        const drop=dropPulse.current
        dropPulse.current=false
        if(drop&&(!towerFrame?.activeBlock||towerFrame.activeBlock.level!==snapshot.activeBlock?.level))return
        const channel=drop?socket:socket.volatile
        channel.emit('authority:controls',{
          ...binding.current,seq:++seq,
          snapshot:drop?towerFrame!.seq:snapshot.seq,
          ...(drop?{stackLevel:towerFrame!.activeBlock!.level}:{}),drop,
        })
      }else if(prismRenderer){
        const now = performance.now()
        if (now - lastPrismSend < 18) return
        const command = prismControls.take()
        const frame = prismControls.frame(command)
        const softDrop = frame.softDrop === true
        const softDropChanged = softDrop !== lastPrismSoftDrop
        if (!command && !softDropChanged && now - lastPrismSend < 49) return
        lastPrismSend = now
        lastPrismSoftDrop = softDrop
        const transport = command || softDropChanged ? socket : socket.volatile
        transport.emit('authority:controls',{
          ...binding.current,
          seq:++seq,
          snapshot:snapshot.seq,
          ...frame,
        })
      }
    }
    let blitz:BlitzArena|undefined,blitzSent=0,blitzSentAt=0
    if(gameId==='2048-blitz'&&blitzDock.current){
      void import('@derasarium/games/2048-blitz/arena').then(({BlitzArena})=>{
        const host=blitzDock.current
        if(disposed||!host)return
        blitz=new BlitzArena(host,'Tournament',{move:dir=>{
          if(!snapshot||snapshot.state!=='ACTIVE'||host.hidden||!socket.connected)return
          const key=({left:'moveLeft',right:'moveRight',up:'moveUp',down:'moveDown'} as const)[dir]
          movePulses.current[key]=true
          sendControls()
        }},0)
      }).catch(()=>{if(!disposed&&blitzDock.current)blitzDock.current.textContent='Could not load the board. Reload to reconnect.'})
    }
    triggerSend.current = sendControls
    const send=setInterval(sendControls,prismRenderer?20:50)
    const retry=setInterval(()=>{if(pendingRecovery&&!binding.current&&!pvpActiveRef.current&&!complete&&socket.connected&&instanceId)socket.emit('authority:resume',{instanceId})},1500)
    const neutral=()=>{controls.current={left:false,right:false,up:false,down:false,fire:false};keyControls.current={left:false,right:false,up:false,down:false,fire:false};activePointers.current.clear();movePulses.current={moveUp:false,moveDown:false,moveLeft:false,moveRight:false};prismUi?.clear();pendingChessMove.current={};pendingC4Move.current={};pendingChkMove.current={};dropPulse.current=false;firePulse.current=false}
    const visibility=()=>{
      if(document.hidden){
        neutral()
        diagnosticRequested.current=false
        prismAudio?.pause()
      } else if (prismPlaying) {
        prismAudio?.start()
      }
    }
    const key=(event:KeyboardEvent,down:boolean)=>{
      // Keep page actions operable with Enter/Space; game shortcuts only control the play surface.
      if(complete||!snapshot||snapshot.state!=='ACTIVE'||(event.target instanceof HTMLElement&&event.target.closest('button,a,input,summary,select,textarea')))return
      if(gameId==='connect-4'){
        if(!down||event.repeat)return
        const c4 = c4RendererRef.current
        if (!c4) return
        if(event.key==='ArrowLeft'||event.key==='a'||event.key==='A'){event.preventDefault();c4.hoverCol=(c4.hoverCol+C4_COLS-1)%C4_COLS}
        else if(event.key==='ArrowRight'||event.key==='d'||event.key==='D'){event.preventDefault();c4.hoverCol=(c4.hoverCol+1)%C4_COLS}
        else if(event.key===' '||event.key==='Enter'||event.key==='ArrowDown'){event.preventDefault();pendingC4Move.current={dropCol:c4.hoverCol};sendControls()}
        else if(event.key>='1'&&event.key<='7'){const col=Number(event.key)-1;c4.hoverCol=col;pendingC4Move.current={dropCol:col};sendControls()}
        return
      }
      if(gameId==='2048-blitz')return
      if(gameId==='neon-snake')return
      if(gameId==='stack-tower'){
        if(!down||event.repeat)return
        if(event.key===' '||event.key==='Enter'||event.key==='ArrowDown'){
          event.preventDefault()
          dropPulse.current=true
          sendControls()
        }
        return
      }
      if(prismRenderer)return
      const map:Record<string,'left'|'right'|'up'|'down'|'fire'>={ArrowLeft:'left',a:'left',ArrowRight:'right',d:'right',ArrowUp:'up',w:'up',ArrowDown:'down',s:'down',' ':'fire'}
      const control=map[event.key];if(!control)return;event.preventDefault()
      keyControls.current[control]=down
      syncBlasterControls()
      if(control==='fire'&&down&&!event.repeat)firePulse.current=true
    }
    const keydown=(e:KeyboardEvent)=>key(e,true),keyup=(e:KeyboardEvent)=>key(e,false)
    window.addEventListener('keydown',keydown);window.addEventListener('keyup',keyup);window.addEventListener('blur',neutral);document.addEventListener('visibilitychange',visibility)
    let drawn:AuthoritySnapshot|null=null
    const draw=()=>{
      if(gameId==='neon-snake'){
        if(snapshot&&snapshot!==drawn){drawn=snapshot;presentation.frameAt(performance.now())}
        if(!complete&&socket.connected&&snapshot?.state==='ACTIVE'&&performance.now()-presentation.receivedAt>250)say('connectionDelayed')
        animation=requestAnimationFrame(draw);return
      }
      if(gameId==='2048-blitz'){
        if(blitz&&snapshot?.blitz&&snapshot!==drawn){
          drawn=snapshot
          blitz.draw(snapshot.blitz,(snapshot.ticksRemaining??0)*1000/60,120000)
          blitz.note(blitzSent>(snapshot.blitzAck??0)&&performance.now()-blitzSentAt>700?'Move unconfirmed · try again':'')
          presentation.frameAt(performance.now())
        }
        if(!complete&&socket.connected&&snapshot?.state==='ACTIVE'&&performance.now()-presentation.receivedAt>250)say('connectionDelayed')
        animation=requestAnimationFrame(draw)
        return
      }
      const state=gameId==='stack-tower'?snapshot:presentation.visual(performance.now()),ctx=canvas.current?.getContext('2d')
      if(state&&ctx){
        if(gameId==='checkers'&&renderer instanceof CheckersEngine){
          renderer.hydrateFromSnapshot(state)
        }else if(gameId==='connect-4'&&renderer instanceof Connect4Engine){
          renderer.hydrateFromSnapshot(state)
        }else if(gameId==='blitz-chess'&&renderer instanceof BlitzChessEngine){
          renderer.hydrateFromSnapshot(state)
        }else if(gameId==='brick-breaker'){
          Object.assign(renderer,{
            tickCount:state.tickCount,
            score:state.score,
            gameOver:state.gameOver,
            ticksRemaining:state.ticksRemaining??0,
            paddleX:state.paddleX??640,
            ballX:state.ballX??640,
            ballY:state.ballY??644,
            ballVx:state.ballVx??0,
            ballVy:state.ballVy??0,
            bricks:state.bricks??[],
            lives:state.lives??3,
            wave:state.wave??1,
            combo:state.combo??0,
            launchTicks:state.launchTicks??0,
            trail:state.trail??[],
          })
        }else if(gameId==='stack-tower'){
          towerFrame=state
          Object.assign(renderer,{
            tickCount:state.tickCount,
            score:state.score,
            gameOver:state.gameOver,
            tower:state.tower??[],
            activeBlock:state.activeBlock,
            fallingPieces:state.fallingPieces??[],
            cameraY:state.cameraY??0,
            blocksPlaced:state.blocksPlaced??0,
            perfectStreak:state.perfectStreak??0,
            maxStreak:state.maxStreak??0,
            perfectPulseTicks:state.perfectPulseTicks??0,
            lastPulseX:state.lastPulseX??0,
            lastPulseWidth:state.lastPulseWidth??0,
            lastPulseLevel:state.lastPulseLevel??0,
          })
        }else if(renderer instanceof PrismDropEngine && renderer.tickCount !== state.tickCount){
          renderer.hydrateFromSnapshot(state)
        }
        renderer.render(ctx) // Prism snapshots also hydrate on receipt, including rival-only changes.
        presentation.frameAt(performance.now())
      }
      if(!complete&&socket.connected&&state?.state==='ACTIVE'&&performance.now()-presentation.receivedAt>250)say('connectionDelayed')
      animation=requestAnimationFrame(draw)
    }
    animation=requestAnimationFrame(draw)
    const diagnosticTimer=diagnosticEnabled?setInterval(()=>setDiagnostics(JSON.stringify({transport:socket.io.engine?.transport.name,visibility:document.visibilityState,controls:controls.current,controlEvidence,...presentation.report()},null,2)),500):undefined
    const observer=diagnosticEnabled&&typeof PerformanceObserver!=='undefined'?new PerformanceObserver(entries=>{for(const entry of entries.getEntries())presentation.longTask(entry.duration)}):undefined
    if(observer&&PerformanceObserver.supportedEntryTypes?.includes('longtask'))observer.observe({entryTypes:['longtask']})
    const poll=setInterval(()=>{if(!document.hidden)void readInstance()},5000)
    if(instanceId)void readInstance()
    socket.connect()
    return()=>{disposed=true;clearRevealHold();flushRevealRef.current=null;pvpActiveRef.current=false;pvpMatchIdRef.current=null;reading?.abort();ticketRequest?.abort();refreshInstance.current=null;triggerSend.current=null;clearInterval(poll);clearInterval(send);clearInterval(retry);clearInterval(diagnosticTimer);observer?.disconnect();prismCanvasObserver?.disconnect();cancelAnimationFrame(animation);neutral();blitz?.dispose();prismUi?.destroy();prismAudio?.dispose();socket.disconnect();binding.current=null;window.removeEventListener('resize',syncCanvasBacking);window.removeEventListener('keydown',keydown);window.removeEventListener('keyup',keyup);window.removeEventListener('blur',neutral);document.removeEventListener('visibilitychange',visibility)}
  },[templateId,gameId])
  const sendTurnMove = useCallback((matchId: string, move: Record<string, unknown>) => {
    connection.current?.emit('turn_match:move', { matchId, move })
  }, [])
  const resignTurnMatch = useCallback((matchId: string) => {
    connection.current?.emit('turn_match:resign', { matchId })
  }, [])
  const syncTurnMatch = useCallback((matchId: string) => {
    connection.current?.emit('turn_match:sync', { matchId })
  }, [])
  const submitLexiDuelGuess = useCallback((payload: LexiDuelGuessPayload) => {
    connection.current?.emit('lexiduel:guess', payload)
  }, [])
  const forfeitLexiDuel = useCallback((payload: LexiDuelForfeitPayload) => {
    connection.current?.emit('lexiduel:forfeit', payload)
  }, [])
  const syncLexiDuel = useCallback((matchId: string) => {
    connection.current?.emit('lexiduel:sync', { matchId })
  }, [])
  const submitSpot = useCallback((payload: SpotTapPayload) => {
    connection.current?.emit('spot:tap', payload)
  }, [])
  const readySpot = useCallback((payload: SpotReadyPayload) => {
    connection.current?.emit('spot:ready', payload)
  }, [])
  const forfeitSpot = useCallback((payload: SpotForfeitPayload) => {
    connection.current?.emit('spot:forfeit', payload)
  }, [])
  const syncSpot = useCallback((matchId: string) => {
    connection.current?.emit('spot:sync', { matchId })
  }, [])
  const sendPenaltyStance = useCallback((matchId: string, kickIndex: number, keeperX: number) => {
    connection.current?.emit('penalty:stance', { matchId, kickIndex, keeperX })
  }, [])
  const sendPenaltyShoot = useCallback((matchId: string, kickIndex: number, aimX: number, aimY: number, action: 'charge'|'release'|'strike') => {
    connection.current?.emit('penalty:shoot', { matchId, kickIndex, aimX, aimY, action, power: 0, timingOffset: 0 })
  }, [])
  const sendPenaltyDive = useCallback((matchId: string, kickIndex: number, diveX: number, diveY: number) => {
    connection.current?.emit('penalty:dive', { matchId, kickIndex, diveX, diveY })
  }, [])
  const skipPenaltyReplay = useCallback((matchId: string, kickIndex: number) => {
    connection.current?.emit('penalty:skip_replay', { matchId, kickIndex })
  }, [])
  const forfeitPenaltyClash = useCallback((matchId: string) => {
    connection.current?.emit('penalty:forfeit', { matchId })
  }, [])
  const syncPenaltyClash = useCallback((matchId: string) => {
    connection.current?.emit('penalty:sync', { matchId })
  }, [])
  const submitMemoryHeistAnswer = useCallback((matchId: string, roundIndex: number, answer: MemoryHeistAnswerChoice) => {
    connection.current?.emit('memory_heist:answer', { matchId, roundIndex, answer })
  }, [])
  const forfeitMemoryHeist = useCallback((matchId: string) => {
    connection.current?.emit('memory_heist:forfeit', { matchId })
  }, [])
  const syncMemoryHeist = useCallback((matchId: string, received?: string) => {
    connection.current?.emit('memory_heist:sync', { matchId, received })
  }, [])
  const terms=instance??template
  const boardReports = boardHistory.map((game, index) => game.gameId === 'connect-4' ? (
    <ConnectReport key={game.matchId} ended={game} number={index+1}
      waiting={game.reason === 'draw' && !boardHistory.slice(index+1).some(g => g.winnerSeat !== null)} />
  ) : (
    <section key={game.matchId} aria-label={`Game ${index + 1}`}>
      {boardHistory.length > 1 && <h3>Game {index + 1}</h3>}
      <CheckersReport ended={game}/>
    </section>
  )).reverse()
  const isLivePvp=Boolean(pvpMatch&&!terminal)
  const isStartingOrCountdown=!isLivePvp&&!active&&!terminal&&(status==='starting'||status==='countdown')
  const isFullscreenActive=Boolean(enteredPlay||hasSession||isLivePvp||terminal)
  useEffect(() => {
    if (!isFullscreenActive) return
    return registerCompetitionFullscreenOverlay()
  }, [isFullscreenActive])
  const inLobby=Boolean(renderLobby&&!enteredPlay&&!terminal)
  const watchingPrism = gameId==='prism-drop' && hasSession && status==='runComplete' && !terminal
  const isInterRoundWaiting=Boolean(!watchingPrism && isFullscreenActive&&!terminal&&!isLivePvp&&!active&&!isStartingOrCountdown)
  const showArcadeCanvas=Boolean(hasSession&&(active||watchingPrism)&&!terminal&&!isStartingOrCountdown&&!isLivePvp)
  const showArcadeControls=showArcadeCanvas && gameId!=='neon-snake' && gameId !== 'prism-drop' && gameId!=='2048-blitz'
  useEffect(() => {
    if (gameId === 'prism-drop' && showArcadeCanvas && document.activeElement === document.body) {
      canvas.current?.focus({ preventScroll: true })
    }
  }, [gameId, showArcadeCanvas])
  const cancel=()=>{if(waitingInstance.current)connection.current?.emit('competition:cancel',{instanceId:waitingInstance.current})}
  const roundLabel=instance?.tournament?.currentMatch?.roundName
    ? t(`competition.knockout.rounds.${instance.tournament.currentMatch.roundName}`, { defaultValue: instance.tournament.currentMatch.roundName })
    : null
  const tournamentBadge=roundLabel
    ? `${t('competition.title', { defaultValue: 'Tournament' })} · ${roundLabel}`
    : t('competition.title', { defaultValue: 'Tournament' })

  const handleExit = useCallback(() => {
    exitedRef.current = true
    const dismissedId = activeInstanceIdRef.current ?? instance?.id ?? null
    if (dismissedId) {
      try {
        sessionStorage.setItem(DISMISSED_COMPETITION_KEY, dismissedId)
      } catch {
        // ignore storage errors
      }
    }
    setConfirmForfeit(false)
    setConfirmExit(false)
    setEnteredPlay(false)
    setHasSession(false)
    setActive(false)
    setPvpMatch(null)
    setTerminal(false)
    setInstance(null)
    binding.current = null
    waitingInstance.current = null
    pvpActiveRef.current = false
    pvpMatchIdRef.current = null
    connection.current?.disconnect()
    onExit()
  }, [instance?.id, onExit])

  const handleArcadeForfeit = useCallback(() => {
    if (!active || isLivePvp || !binding.current) return
    if (!confirmForfeit) {
      setConfirmForfeit(true)
      return
    }
    setConfirmForfeit(false)
    connection.current?.emit('authority:forfeit', binding.current)
  }, [active, isLivePvp, confirmForfeit])

  useEffect(() => {
    if (!confirmForfeit) return
    if (!active || terminal || isLivePvp) {
      setConfirmForfeit(false)
      return
    }
    const timer = window.setTimeout(() => setConfirmForfeit(false), EXIT_CONFIRM_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [confirmForfeit, active, terminal, isLivePvp])

  useEffect(() => {
    if (!confirmExit) return
    if (!active || terminal || !isLivePvp) {
      setConfirmExit(false)
      return
    }
    const timer = window.setTimeout(() => setConfirmExit(false), EXIT_CONFIRM_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [confirmExit, active, terminal, isLivePvp])

  const handleLeaveClick = useCallback(() => {
    const step = nextExitGuardStep({ armed: confirmExit, requiresConfirm: active && isLivePvp })
    if (step === 'arm') {
      setConfirmExit(true)
      return
    }
    handleExit()
  }, [confirmExit, active, isLivePvp, handleExit])

  const statusIsCritical = isCriticalCompetitionStatus(status)

  useEffect(()=>{
    if(!isFullscreenActive)return
    const prevHtmlOverflow=document.documentElement.style.overflow
    const prevBodyOverflow=document.body.style.overflow
    document.documentElement.style.overflow='hidden'
    document.body.style.overflow='hidden'
    window.dispatchEvent(new Event('resize'))
    return()=>{
      document.documentElement.style.overflow=prevHtmlOverflow
      document.body.style.overflow=prevBodyOverflow
    }
  },[isFullscreenActive])

  return <>{inLobby&&renderLobby?.({instance,status,canCancel,cancel,retry:()=>refreshInstance.current?.()})}<section hidden={inLobby} className={`competition-play competition-ux${isFullscreenActive?' competition-play--fullscreen':''}`} lang={i18n.resolvedLanguage}>
    {isFullscreenActive ? (
      <header className="competition-play__header">
        <div className="competition-play__header-left">
          <span className="competition-play__title">{gameTitle}</span>
          <span className="competition-play__badge">{tournamentBadge}</span>
          {!terminal && (statusIsCritical || (!isLivePvp && !isStartingOrCountdown && !isInterRoundWaiting)) && (
            <p
              role={statusIsCritical ? 'alert' : 'status'}
              aria-live={statusIsCritical ? 'assertive' : undefined}
              className={`competition-play__status-inline${statusIsCritical ? ' is-critical' : ''}`}
            >
              {t(`competition.${status}`, { count: countdown, amount: moneyLabel(terms?.entryFeeMinor ?? 0, terms?.currency) })}
            </p>
          )}
        </div>
        {!terminal && (
          <div className="competition-play__header-actions">
            {active && !isLivePvp ? (
              <button
                type="button"
                className={`ac-btn competition-play__header-btn ${confirmForfeit ? 'competition-play__forfeit-confirm' : 'ac-btn--secondary'}`}
                onClick={handleArcadeForfeit}
              >
                {t(confirmForfeit ? 'competition.forfeitConfirm' : 'competition.forfeit')}
              </button>
            ) : (
              <button
                type="button"
                className={`ac-btn competition-play__header-btn ${confirmExit ? 'competition-play__forfeit-confirm' : 'ac-btn--ghost'}`}
                onClick={handleLeaveClick}
              >
                {t(
                  confirmExit
                    ? 'competition.confirmExit'
                    : active && isLivePvp
                      ? 'competition.leaveActive'
                      : 'competition.backToCompetitions',
                )}
              </button>
            )}
          </div>
        )}
      </header>
    ) : (
      <>
        <header className="competition-play-header"><h2>{gameTitle}</h2>{!terminal&&<span className="competition-test-label">{t(terms?.currency==='COINS'?'competition.coinsLabel':'competition.testLabel')}</span>}</header>
        {roundLabel&&!terminal&&<p>{roundLabel}</p>}
      </>
    )}
    {!isFullscreenActive&&(terminal?<>{penaltyEnded&&penaltyState&&penaltyEnded.matchId===penaltyState.matchId&&<LiveReport ended={penaltyEnded} seat={penaltyState.yourSeat}/>}<CompetitionResult instance={instance} userId={user?.id} onRetry={()=>refreshInstance.current?.()}/></>:!hasSession?<div className="competition-waiting">
      <h2>{t(instance?'competition.youreIn':'competition.connecting')}</h2>
      {instance?.tournament?.cycle&&<p>{t('competition.knockout.starts',{date:new Intl.DateTimeFormat(i18n.resolvedLanguage,{timeZone:instance.tournament.cycle.timezone,weekday:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(instance.tournament.cycle.startsAt)),zone:instance.tournament.cycle.timezone})}</p>}
      {terms&&<CompetitionTerms entryMinor={terms.entryFeeMinor} prizeMinor={terms.prizes?.find(p=>p.placement===1)?.amountMinor??0} currency={terms.currency}/>}
      {instance&&<CompetitionPlayerSlots joined={instance.currentParticipants} capacity={instance.participantCapacity}/>}
      <p role="status">{t(`competition.${status==='waiting'&&instance?'waitingPlayers':status}`,{count:instance?Math.max(0,instance.participantCapacity-instance.currentParticipants):0,amount:moneyLabel(terms?.entryFeeMinor??0,terms?.currency)})}</p>
      {canCancel&&<button type="button" className="ac-btn ac-btn--secondary" onClick={()=>{if(waitingInstance.current)connection.current?.emit('competition:cancel',{instanceId:waitingInstance.current})}}>{t('competition.leaveCompetition')}</button>}
      {status==='waitingRetry'&&<button type="button" className="ac-btn ac-btn--secondary" onClick={()=>refreshInstance.current?.()}>{t('competition.retry')}</button>}
    </div>:<p role="status">{t(`competition.${status}`,{count:countdown,amount:moneyLabel(terms?.entryFeeMinor??0,terms?.currency)})}</p>)}
    <div className={isFullscreenActive?'competition-play__stage':undefined} hidden={!isFullscreenActive}>
      {isLivePvp&&pvpMatch&&(
        pvpMatch.gameId === 'lexiduel' ? (
          <LexiDuelMatch
            connected={socketConnected}
            match={pvpMatch}
            state={lexiState}
            ended={lexiEnded}
            error={lexiError}
            errorNonce={lexiErrorNonce}
            locked={Boolean(pendingReveal)}
            onSubmitGuess={submitLexiDuelGuess}
            onForfeit={forfeitLexiDuel}
            onSync={syncLexiDuel}
          />
        ) : pvpMatch.gameId === 'spot-the-difference' ? (
          <SpotMatch
            match={pvpMatch}
            state={spotState}
            ended={spotEnded}
            error={spotError}
            locked={Boolean(pendingReveal)}
            connected={socketConnected}
            errorNonce={spotErrorNonce}
            onReady={readySpot}
            onTap={submitSpot}
            onForfeit={forfeitSpot}
            onSync={syncSpot}
          />
        ) : pvpMatch.gameId === 'penalty-clash' ? (
          <PenaltyClashMatch
            match={pvpMatch}
            state={penaltyState}
            ended={penaltyEnded}
            error={penaltyError}
            locked={Boolean(pendingReveal)}
            onStance={sendPenaltyStance}
            onShoot={sendPenaltyShoot}
            onDive={sendPenaltyDive}
            onSkipReplay={skipPenaltyReplay}
            onForfeit={forfeitPenaltyClash}
            onSync={syncPenaltyClash}
          />
        ) : pvpMatch.gameId === 'memory-heist' ? (
          <MemoryHeistMatch
            match={pvpMatch}
            state={memoryHeistState}
            tournament={Boolean(instance?.tournament)}
            ended={memoryHeistEnded}
            error={memoryHeistError}
            locked={Boolean(pendingReveal)}
            onSubmitAnswer={submitMemoryHeistAnswer}
            onForfeit={forfeitMemoryHeist}
            onSync={syncMemoryHeist}
          />
        ) : (
          <TurnBasedPvpMatch
            match={pvpMatch}
            state={pvpState}
            ended={pvpEnded}
            error={pvpError}
            locked={Boolean(pendingReveal)}
            onSendMove={sendTurnMove}
            onResign={resignTurnMatch}
            onSync={syncTurnMatch}
          />
        )
      )}
      {isLivePvp&&pendingReveal&&(
        <FinalRevealBanner
          durationMs={FINAL_REVEAL_HOLD_MS}
          label={pendingReveal === 'round-complete' ? 'Round Complete' : 'Match Over'}
          onContinue={() => flushRevealRef.current?.()}
        />
      )}
      {isFullscreenActive&&isStartingOrCountdown&&(
        <div className="competition-play__overlay">
          <div className="competition-waiting competition-play__launch-card">
            <h2>{t('competition.status.full')}</h2>
            {instance&&<CompetitionPlayerSlots joined={instance.currentParticipants} capacity={instance.participantCapacity}/>}
            {status === 'countdown' && countdown > 0 ? (
              <div className="competition-launch-countdown" role="status">
                <span className="competition-launch-countdown__num">{countdown}</span>
                <span>{t('competition.countdown', { count: countdown })}</span>
              </div>
            ) : (
              <div className="competition-launch-status" role="status" aria-live="polite">
                <span className="competition-spinner" aria-hidden="true" />
                <div className="competition-launch-status__text">
                  <strong>{t('competition.startingMatch')}</strong>
                  <span>{t('competition.starting')}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {isInterRoundWaiting&&(
        <div className="competition-play__stage-scroll">
          <div className="competition-play__wait-view">
            <div className="competition-play__wait-card">
              {!['waitingRetry', 'otherWindow'].includes(status) && (
                <span className="competition-spinner competition-spinner--lg" aria-hidden="true" />
              )}
              <h2 role="status">
                {t(`competition.${status}`, {
                  count: countdown,
                  amount: moneyLabel(terms?.entryFeeMinor ?? 0, terms?.currency),
                })}
              </h2>
              {status === 'knockout.nextRound' && (
                <p className="competition-play__wait-sub">{t('competition.knockout.waitingSub')}</p>
              )}
              {status === 'waitingRetry' && (
                <button type="button" className="ac-btn ac-btn--secondary" onClick={() => refreshInstance.current?.()}>
                  {t('competition.retry')}
                </button>
              )}
            </div>
            {boardReports}
            {spotHistory.map(game => <SpotReport key={game.matchId} ended={game}/>)}
            {lexiHistory.map(game => <LexiDuelReport key={game.finalState.roundId} ended={game} replay={Boolean(instance?.tournament)}/>)}
            {pvpEnded?.gameId==='blitz-chess'&&pvpEnded.matchId===pvpState?.matchId&&<ChessReport ended={pvpEnded}/>}
            {memoryHeistEnded&&memoryHeistState&&memoryHeistEnded.matchId===memoryHeistState.matchId&&<MemoryHeistMatchReport ended={memoryHeistEnded} seat={memoryHeistState.yourSeat} tournament={Boolean(instance?.tournament)}/>}
            {instance?.tournament && (
              <div className="competition-play__bracket-wrap">
                <CompetitionBracket instance={instance} userId={user?.id} defaultOpen />
              </div>
            )}
          </div>
        </div>
      )}
      {isFullscreenActive&&terminal&&(
        <div className="competition-play__stage-scroll">
          <div className="competition-play__result-view">
            <div className="competition-play__result-card">
              {penaltyEnded&&penaltyState&&penaltyEnded.matchId===penaltyState.matchId&&<LiveReport ended={penaltyEnded} seat={penaltyState.yourSeat}/>}
              <CompetitionResult instance={instance} userId={user?.id} latencyVoid={latencyVoid} onRetry={() => refreshInstance.current?.()} />
            </div>
            {boardReports}
            {spotHistory.map(game => <SpotReport key={game.matchId} ended={game}/>)}
            {lexiHistory.map(game => <LexiDuelReport key={game.finalState.roundId} ended={game} replay={Boolean(instance?.tournament)}/>)}
            {pvpEnded?.gameId==='blitz-chess'&&pvpEnded.matchId===pvpState?.matchId&&<ChessReport ended={pvpEnded}/>}
            {memoryHeistEnded&&memoryHeistState&&memoryHeistEnded.matchId===memoryHeistState.matchId&&<MemoryHeistMatchReport ended={memoryHeistEnded} seat={memoryHeistState.yourSeat} tournament={Boolean(instance?.tournament)}/>}
            {instance?.tournament && (
              <div className="competition-play__bracket-wrap">
                <CompetitionBracket instance={instance} userId={user?.id} defaultOpen />
              </div>
            )}
            <div className="competition-play__result-actions">
              <button
                type="button"
                className="ac-btn ac-btn--primary competition-play__result-cta"
                onClick={handleExit}
              >
                {t('competition.backToCompetitions')}
              </button>
            </div>
          </div>
        </div>
      )}
      {gameId==='neon-snake'&&showArcadeCanvas&&snakeFrame&&<div className='ns-tournament'><SnakeDuel frame={snakeFrame} send={(f,d)=>{if(!active||binding.current?.sessionId!==f.sessionId||binding.current?.epoch!==f.epoch)return 0;movePulses.current[({left:'moveLeft',right:'moveRight',up:'moveUp',down:'moveDown'} as const)[d]]=true;triggerSend.current?.();return 1}}/></div>}
      {gameId==='2048-blitz'&&<div ref={blitzDock} className="bz-competition" hidden={!showArcadeCanvas}/>}
      <canvas
        hidden={!showArcadeCanvas||gameId==='2048-blitz'||gameId==='neon-snake'}
        ref={canvas}
        width={1280}
        height={720}
        className={gameId==='prism-drop'?'prism-drop__canvas ac-game-surface':isFullscreenActive?'competition-play__arcade-canvas ac-game-surface':'ac-game-surface'}
        aria-label={t('competition.liveCanvas',{game:gameTitle})}
        style={{background:(gameId==='prism-drop'||gameId==='stack-tower'||gameId==='2048-blitz'||gameId==='neon-snake'||gameId==='brick-breaker'||gameId==='blitz-chess'||gameId==='connect-4'||gameId==='checkers')?'#070a10':'#080d19',display:showArcadeCanvas&&gameId!=='2048-blitz'&&gameId!=='neon-snake'?'block':'none'}}
      onPointerDown={gameId==='checkers' ? e => {
        if (!active || (e.pointerType === 'mouse' && e.button !== 0)) return
        e.preventDefault()
        const engine = chkRendererRef.current
        if (!engine || engine.activePlayer !== 1) return
        const idx = clientPointToCheckersIndex(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY, 1)
        if (idx === null) return
        if (engine.selectedIdx !== null && engine.legalTargets.includes(idx)) {
          pendingChkMove.current = { from: engine.selectedIdx, to: idx }
          engine.selectedIdx = null
          engine.legalTargets = []
          triggerSend.current?.()
          return
        }
        const targets = engine.getLegalTargetsForIndex(idx, 1)
        engine.selectedIdx = targets.length > 0 ? idx : null
        engine.legalTargets = targets
      } : gameId==='connect-4' ? e => {
        if (!active || (e.pointerType === 'mouse' && e.button !== 0)) return
        e.preventDefault()
        const engine = c4RendererRef.current
        if (!engine) return
        const col = clientPointToColumn(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
        if (col === null) return
        engine.hoverCol = col
        pendingC4Move.current = { dropCol: col }
        triggerSend.current?.()
      } : gameId==='blitz-chess' ? e => {
        if (!active || (e.pointerType === 'mouse' && e.button !== 0)) return
        e.preventDefault()
        const engine = chessRendererRef.current
        if (!engine || engine.getActiveTurn() !== 'w') return
        const sq = clientPointToSquare(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
        if (!sq) return
        if (engine.selectedSquare && engine.legalTargets.includes(sq)) {
          pendingChessMove.current = { moveFrom: engine.selectedSquare, moveTo: sq }
          engine.selectedSquare = null
          engine.legalTargets = []
          triggerSend.current?.()
          return
        }
        if (engine.selectedSquare === sq) {
          engine.selectedSquare = null
          engine.legalTargets = []
          return
        }
        const targets = engine.getLegalTargetsForSquare(sq)
        engine.selectedSquare = targets.length > 0 ? sq : null
        engine.legalTargets = targets
      } : gameId==='stack-tower' ? e => {
        if (!e.isPrimary||!active || (e.pointerType === 'mouse' && e.button !== 0)) return
        e.preventDefault()
        dropPulse.current = true
        triggerSend.current?.()
      } : undefined}
      onPointerMove={gameId==='connect-4' ? e => {
        const engine = c4RendererRef.current
        if (!active || !engine) return
        const col = clientPointToColumn(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)
        if (col !== null) engine.hoverCol = col
      } : undefined}
    />
    </div>
    {gameId==='prism-drop'&&<div className="prism-competition-dock" ref={prismDock} hidden={!showArcadeCanvas || watchingPrism}/>}
    {showArcadeControls&&<div className="competition-play-controls ac-game-surface">
      {gameId==='checkers' ? (
        <button
          type="button"
          className="ac-btn ac-btn--ghost"
          disabled={!active}
          style={{minWidth:140,minHeight:48,touchAction:'none',fontWeight:'bold'}}
          onClick={()=>{
            const engine = chkRendererRef.current
            if (engine && engine.chainFromIdx === null) { engine.selectedIdx = null; engine.legalTargets = [] }
          }}
        >{t('competition.controls.clearSelection')}</button>
      ) : gameId==='connect-4' ? (
        ([0, 1, 2, 3, 4, 5, 6] as const).map(col => (
          <button
            key={col}
            type="button"
            className="ac-btn ac-btn--ghost"
            disabled={!active}
            style={{minWidth:42,minHeight:48,touchAction:'none',fontWeight:'bold'}}
            onClick={() => {
              if (c4RendererRef.current) c4RendererRef.current.hoverCol = col
              pendingC4Move.current = { dropCol: col }
              triggerSend.current?.()
            }}
          >{col + 1}</button>
        ))
      ) : gameId==='blitz-chess' ? (
        <button
          type="button"
          className="ac-btn ac-btn--ghost"
          disabled={!active}
          style={{minWidth:140,minHeight:48,touchAction:'none',fontWeight:'bold'}}
          onClick={()=>{
            const engine = chessRendererRef.current
            if (engine) { engine.selectedSquare = null; engine.legalTargets = [] }
          }}
        >{t('competition.controls.clearSelection')}</button>
      ) : gameId==='brick-breaker' ? (
        (['left','right'] as const).map(control=><button key={control} type="button" className="ac-btn ac-btn--ghost" disabled={!active} style={{minWidth:110,minHeight:52,touchAction:'none',fontWeight:'bold'}}
          onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();keyControls.current[control]=true;syncBlasterControls();triggerSend.current?.()}}}
          onKeyUp={e=>{if(e.key===' '||e.key==='Enter'){keyControls.current[control]=false;syncBlasterControls()}}}
          onBlur={()=>{keyControls.current[control]=false;syncBlasterControls()}}
          onPointerDown={e=>{e.preventDefault();try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* ignore */};activePointers.current.set(e.pointerId,control);syncBlasterControls()}}
          onPointerUp={e=>{if(activePointers.current.delete(e.pointerId))syncBlasterControls()}}
          onLostPointerCapture={e=>{if(activePointers.current.delete(e.pointerId))syncBlasterControls()}}
          onPointerCancel={e=>{if(activePointers.current.delete(e.pointerId))syncBlasterControls()}}>{control==='left'?`◀ ${t('competition.controls.left')}`:`${t('competition.controls.right')} ▶`}</button>)
      ) : gameId==='stack-tower' ? (
        <button
          type="button"
          className="ac-btn ac-btn--primary"
          disabled={!active}
          style={{minWidth:160,minHeight:52,touchAction:'none',fontWeight:'bold',letterSpacing:'0.08em'}}
          onClick={e=>{if(e.detail===0){dropPulse.current=true;triggerSend.current?.()}}}
          onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;e.preventDefault();try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* ignore */};dropPulse.current=true;triggerSend.current?.()}}
        >{t('competition.controls.drop')}</button>
      ) : null}
    </div>}
    {!isFullscreenActive&&active&&!isLivePvp&&<button type="button" className="ac-btn ac-btn--secondary" onClick={()=>{if(binding.current)connection.current?.emit('authority:forfeit',binding.current)}}>{t('competition.forfeit')}</button>}
    {!isFullscreenActive&&<button type="button" className={`ac-btn ${confirmExit ? 'competition-play__forfeit-confirm' : 'ac-btn--ghost'}`} onClick={handleLeaveClick}>{t(confirmExit?'competition.confirmExit':active?'competition.leaveActive':'competition.backToCompetitions')}</button>}
    {!isFullscreenActive&&instance?.tournament&&<CompetitionBracket instance={instance} userId={user?.id}/>}
    {!isFullscreenActive&&template&&<CompetitionRules template={template}/>}
    {!isFullscreenActive&&diagnosticEnabled&&<details><summary>Staging connection diagnostics</summary>
      <p>Optional 24-second automated control check: alternating steering and held firing through the normal socket controls. Results remain server-owned.</p>
      <button disabled={terminal} onClick={()=>{diagnosticRequested.current=true}}>Run sustained control check</button>
      <button disabled={!active} onClick={()=>{connection.current?.disconnect();setTimeout(()=>connection.current?.connect(),500)}}>Check reconnect</button>
      <pre data-testid="authority-diagnostics" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{diagnostics}</pre>
    </details>}
  </section></>
}

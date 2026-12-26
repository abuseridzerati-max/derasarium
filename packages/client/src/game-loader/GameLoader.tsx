import {lazy,Suspense} from 'react'
import {TowerMenu,TowerReport} from './TowerReport'
import {saveTower,towerBook} from '../lib/towerProgress'
import {PenaltyMenu,PenaltyReport} from './PenaltyReport'
import type {Training} from '@derasarium/games/penalty-clash/engine'
import {savePenalty} from '../lib/penaltyProgress'
import {progressPrefix} from '../lib/playerProgress'
import { PrismAcademy, PrismReport, type PrismMode } from './PrismAcademy'
import { prismValue, savePrismRun } from '../lib/playerProgress'
import { ProgressReceipt } from '../components/ProgressActivity'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LEXIDUEL_GAME_ID,
  SPOT_GAME_ID,
  type GameModule,
  type GameModuleFactory,
  type GameOverPayload,
} from '@derasarium/shared'
import { LexiDuelPractice } from './LexiDuelPractice'
import { SpotPractice } from './SpotPractice'
import { LinkIcon } from '../components/icons'
import { trackActivity } from '../lib/activity'
import { usePracticeActivity } from './usePracticeActivity'
import { describePracticeResult, isPracticeAbandoned } from './practiceResult'

type GameLoaderProps = {
  identity?: string|null
  createModule: GameModuleFactory
  gameTitle: string
  gameId?: string
  onExit: () => void
  onPlayWithFriend?: () => void
}

// Thin host chrome around any GameModule: mounts it in practice mode,
// listens for gameOver, and renders the actual results screen (with
// navigation) itself — "back to lobby" is a host concern the module has no
// way to perform through its fixed init/start/pause/destroy interface.
const ConnectPractice=lazy(()=>import('./ConnectPractice'))
const CheckersPractice=lazy(()=>import('./CheckersPractice'))
const ChessPractice=lazy(()=>import('./ChessPractice'))
const SnakePractice=lazy(()=>import('./SnakePractice'))
const MemoryHeistPractice = lazy(() => import('./MemoryHeistPractice'))
const SudokuPractice = lazy(() => import('./SudokuPractice'))
const BlitzPractice=lazy(()=>import('./BlitzPractice'))
export default function GameLoader(props:GameLoaderProps){
 if(props.gameId==='connect-4')return <Suspense fallback={<p>Loading Connect 4…</p>}>{props.identity?<ConnectPractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend}/>:<button onClick={props.onExit}>Exit</button>}</Suspense>
 if(props.gameId==='checkers')return <Suspense fallback={<p>Loading checkers…</p>}>{props.identity?<CheckersPractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend}/>:<button onClick={props.onExit}>Exit</button>}</Suspense>
 if(props.gameId==='blitz-chess')return <Suspense fallback={<p>Loading chess…</p>}>{props.identity?<ChessPractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend}/>:<button onClick={props.onExit}>Exit</button>}</Suspense>
 if (props.gameId === 'competitive-sudoku') return (
   <Suspense fallback={<p>Preparing puzzle…</p>}>
     <SudokuPractice key={props.identity} exit={props.onExit} invite={props.onPlayWithFriend} />
   </Suspense>
 )
 if(props.gameId==='neon-snake')return <Suspense fallback={<p>Loading temple…</p>}>{props.identity?<SnakePractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend}/>:<button onClick={props.onExit}>Exit</button>}</Suspense>
 if(props.gameId==='2048-blitz')return <Suspense fallback={<p>Loading board…</p>}>{props.identity?<BlitzPractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend}/>:<button onClick={props.onExit}>Exit</button>}</Suspense>
 if (props.gameId === 'memory-heist') return (
   <Suspense fallback={<p>Loading case desk…</p>}>
     {props.identity ? <MemoryHeistPractice key={props.identity} identity={props.identity} exit={props.onExit} invite={props.onPlayWithFriend} /> : <button onClick={props.onExit}>Exit</button>}
   </Suspense>
 )
 return <OtherPractice {...props}/>
}
function OtherPractice({ identity=null, createModule, gameTitle, gameId, onExit, onPlayWithFriend }: GameLoaderProps) {
  const tower=gameId==='stack-tower'
  const [towerMode,selectTower]=useState('')
  const penalty=gameId==='penalty-clash'
  const [training,train]=useState<{mode:Training,d:number}>()
  const prism = gameId === 'prism-drop'
  const [mode,setMode] = useState<PrismMode|null>(null)
  const [best,setBest] = useState(0)
  const owner=useRef(identity)
  useEffect(()=>{ owner.current=identity },[identity])
  const isLexiDuel = gameId === LEXIDUEL_GAME_ID
  const isSpot = gameId === SPOT_GAME_ID
  const isCustomPractice = isLexiDuel || isSpot
  const containerRef = useRef<HTMLDivElement | null>(null)
  const moduleRef = useRef<GameModule | null>(null)
  const [result, setResult] = useState<GameOverPayload | null>(null)
  const { start, end } = usePracticeActivity(isCustomPractice ? undefined : gameId)

  const resultCopy = result ? describePracticeResult(result) : null

  const mount = useCallback((sameSeed?:number) => {
    if ((tower&&!towerMode)||(penalty&&!training) || isCustomPractice || (prism && !mode)) return
    const container = containerRef.current
    if (!container) return
    try {
      const player=owner.current
      if(prism && mode){
        const previous=prismValue(player,mode)
        setBest(previous)
        container.dataset.prismBest=String(previous)
        container.dataset.prismMode=mode
      }
      if(towerMode){
        const height=player?towerBook(progressPrefix(player)).bests[towerMode]?.height??0:0
        setBest(height)
        container.dataset.towerMode=towerMode
        container.dataset.towerBest=String(height)
      }
      if(training){container.dataset.training=training.mode;container.dataset.difficulty=String(training.d)}
      const mod = createModule()
      moduleRef.current = mod
      mod.addEventListener('gameOver', (event) => {
        if (moduleRef.current !== mod) return
        const outcome = (event as CustomEvent<GameOverPayload>).detail
        end(!isPracticeAbandoned(outcome.reason))
        if(prism && mode && player && player===owner.current && !isPracticeAbandoned(outcome.reason)){
          savePrismRun(player,mode,outcome)
        }
        const k=outcome.practiceOutcome
        if(player&&owner.current===player&&towerMode&&k?.game==='stack-tower'&&k.stats)saveTower(progressPrefix(player),{id:crypto.randomUUID(),stats:k.stats,mode:towerMode})
        if(player&&owner.current===player&&training&&k?.game==='penalty-clash'&&k.history&&training.mode!=='Tutorial')
          savePenalty(progressPrefix(player),{seat:'p1',history:k.history,full:training.mode==='Shootout',won:k.won,id:crypto.randomUUID()})
        setResult(outcome)
      })
      // Each practice mount picks a fresh starting seed for the engine.
      const seed = sameSeed ?? Math.floor(Math.random() * 0x100000000)
      mod.init(container, 'practice', null, seed)
      mod.start()
      start()
    } catch (error) {
      if (gameId) trackActivity('load_failure', gameId)
      throw error
    }
  }, [createModule, end, gameId, isCustomPractice, start, mode, prism,penalty,training,tower,towerMode])

  const destroyModule = useCallback(() => {
    const mod = moduleRef.current
    moduleRef.current = null
    mod?.destroy()
  }, [])

  useEffect(() => {
    const prevTitle = document.title
    document.title = `Derasarium — Practice: ${gameTitle}`
    return () => {
      document.title = prevTitle
    }
  }, [gameTitle])

  useEffect(() => {
    mount()
    return destroyModule
  }, [mount, destroyModule])

  const handlePlayAgain = useCallback(() => {
    end(false)
    destroyModule()
    setResult(null)
    mount()
  }, [destroyModule, end, mount])

  // Keyboard shortcut listener for instant Rematch / Play Again
  useEffect(() => {
    if (!result) return

    function handleKeyDown(e: KeyboardEvent) {
      if ((prism||penalty||tower) && (e.repeat || ((e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) && e.code!=='Escape'))) return
      if (e.code === 'Space' || e.code === 'KeyR' || e.code === 'Enter') {
        e.preventDefault()
        handlePlayAgain()
      } else if (e.code === 'Escape') {
        e.preventDefault()
        onExit()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handlePlayAgain, onExit, result, prism,penalty,tower])

  return (
    <div className="ac-game-shell" data-practice={gameId}>
      <div className="ac-game-shell__header">
        <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {gameTitle} · Practice
        </span>
        <button
          type="button"
          className="ac-btn ac-btn--ghost"
          onClick={onExit}
          style={{ padding: 'var(--space-1) var(--space-4)', flexShrink: 0 }}
        >
          Exit
        </button>
      </div>

      <div ref={containerRef} className="ac-game-shell__stage">
        {tower&&!towerMode&&<TowerMenu prefix={identity?progressPrefix(identity):''} play={selectTower}/>}
        {penalty&&!training&&<PenaltyMenu identity={identity} play={(m,d)=>train({mode:m,d})}/>}
        {prism && !mode && identity && <PrismAcademy play={setMode} best={prismValue(identity,'blitz')}/>}
        {isLexiDuel && <LexiDuelPractice onExit={onExit} onPlayWithFriend={onPlayWithFriend} />}
        {isSpot && <SpotPractice onExit={onExit} onPlayWithFriend={onPlayWithFriend} />}
      </div>

      {towerMode&&result?.practiceOutcome?.game==='stack-tower'&&result.practiceOutcome.stats?(
        <div className="st-menu"><div className="st-box">
        <TowerReport s={result.practiceOutcome.stats} replay={result.practiceOutcome.replay??[]} best={best} mode={towerMode}/>
        <div className="st-grid">
        <button onClick={handlePlayAgain}>Play again</button>
        <button onClick={()=>{destroyModule();setResult(null);mount(result.seed)}}>Retry same sequence</button>
        <button onClick={()=>{destroyModule();setResult(null);selectTower('')}}>Practice menu</button>
        {onPlayWithFriend&&<button onClick={onPlayWithFriend}>Challenge a friend</button>}
        <button onClick={onExit}>Back to hub</button>
        </div>
        {['Endless','Blitz'].includes(towerMode)&&<ProgressReceipt gameId="stack-tower"/>}
        </div></div>
      ):training&&result?.practiceOutcome?.game==='penalty-clash' ? (
        <div className="pc-report-wrap"><div style={{maxWidth:'100%'}}>
        <PenaltyReport seat="p1" history={result.practiceOutcome.history??[]} won={result.practiceOutcome.won} title={training.mode==='Shootout'||training.mode==='Pressure'?undefined:training.mode==='Tutorial'?'Tutorial complete':result.practiceOutcome.won?'Drill passed':'Keep training'} reason={training.mode==='Shootout'||training.mode==='Pressure'?result.practiceOutcome.cause:training.mode==='Tutorial'?'Both roles':training.mode}/>
        <div className="pc-report pc-actions"><button className="pc-primary" onClick={handlePlayAgain}>Play again</button>
        <button onClick={()=>{destroyModule();setResult(null);train(undefined)}}>Training ground</button>
        {onPlayWithFriend&&<button onClick={onPlayWithFriend}>Challenge a friend</button>}<button onClick={onExit}>Back to hub</button>
        {training.mode!=='Tutorial'&&<ProgressReceipt gameId="penalty-clash"/>}</div></div></div>
      ) : prism && mode && result?.practiceOutcome?.game==='prism-drop' ? (
        <PrismReport mode={mode} best={best} result={result} again={handlePlayAgain} exit={onExit} invite={onPlayWithFriend}
          menu={()=>{destroyModule();setResult(null);setMode(null)}}
          retry={()=>{destroyModule();setResult(null);mount(result.seed)}}/>
      ) : result && resultCopy && (
        <div
          className="practice-result"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'max(var(--space-4), var(--safe-top)) max(var(--space-4), var(--safe-right)) max(var(--space-4), var(--safe-bottom)) max(var(--space-4), var(--safe-left))',
            background: 'rgba(10,10,15,0.82)',
            backdropFilter: 'blur(6px)',
          }}
        >
          <div
            className="ac-panel ac-modal-panel"
            style={{
              textAlign: 'center',
              width: '100%',
              maxWidth: 420,
              maxHeight: '100%',
              overflowY: 'auto',
              padding: 'var(--space-6)',
              boxShadow: 'var(--shadow-elevate-hover)',
              border: '1px solid var(--color-primary)',
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                background: 'var(--color-primary-subtle)',
                border: '1px solid var(--color-primary-border)',
                color: 'var(--color-primary-hover)',
                padding: 'var(--space-1) var(--space-3)',
                borderRadius: 'var(--radius-full)',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 'bold',
                marginBottom: 'var(--space-3)',
                textTransform: 'uppercase',
                letterSpacing: '1px',
              }}
            >
              {resultCopy.headline}
            </div>
            <h2 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-2xl)' }}>{gameTitle}</h2>
            {resultCopy.summary && <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
              {resultCopy.summary}
            </p>}
            <div
              style={{
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-4)',
                marginBottom: 'var(--space-5)',
              }}
            >
              <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', textTransform: 'uppercase', letterSpacing: '1px' }}>
                {isPracticeAbandoned(result.reason) ? 'Score when run ended' : 'Final Score'}
              </div>
              <div
                style={{
                  fontSize: 'var(--font-size-4xl)',
                  fontWeight: 'var(--font-weight-bold)',
                  color: 'var(--color-text)',
                  lineHeight: '1.2',
                  marginTop: 'var(--space-1)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {(result.practiceSummary?.points ?? result.score).toLocaleString()}
              </div>
              {resultCopy.scoring && <p className="ac-text-muted" style={{ margin: 'var(--space-2) 0 0', fontSize: 'var(--font-size-xs)' }}>
                {resultCopy.scoring}
              </p>}
            </div>

            {gameId && (result.reason === 'collision' || result.reason === 'completed') && <ProgressReceipt gameId={gameId} />}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <button
                type="button"
                className="ac-btn ac-btn--primary"
                onClick={handlePlayAgain}
                style={{
                  padding: 'var(--space-3) var(--space-5)',
                  fontSize: 'var(--font-size-md)',
                  fontWeight: 'bold',
                  boxShadow: 'var(--glow-primary)',
                }}
              >
                🔄 Rematch / Play Again
                <span style={{ opacity: 0.7, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)', fontWeight: 'normal' }}>
                  [Space / R]
                </span>
              </button>

              {onPlayWithFriend && (
                <button
                  type="button"
                  className="ac-btn ac-btn--primary"
                  data-testid="practice-invite-friend-cta"
                  onClick={onPlayWithFriend}
                  style={{
                    padding: 'var(--space-2) var(--space-4)',
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 'bold',
                    justifyContent: 'center',
                  }}
                >
                  <LinkIcon size={15} />
                  <span>Play with a Friend (Invite Link)</span>
                </button>
              )}

              <button
                type="button"
                className="ac-btn ac-btn--ghost"
                onClick={onExit}
                style={{ padding: 'var(--space-2) var(--space-4)' }}
              >
                Back to Home
                <span style={{ opacity: 0.5, fontSize: 'var(--font-size-xs)', marginLeft: 'var(--space-1)' }}>
                  [Esc]
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

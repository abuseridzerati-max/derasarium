import { openHeistFrame } from '../lib/heistTransport'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import {
  VIRTUAL_VIEWPORT,
  type MemoryHeistAnswerChoice,
  type MemoryHeistPhase,
  type MemoryHeistPlayerRoundDetail,
  type MemoryHeistQuestionPublic,
  type MemoryHeistRoundReveal,
} from '@derasarium/shared'
import { clientPointToHeistCoords } from '@derasarium/games/memory-heist/constants'
import type { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'
import { heistSeconds } from '../lib/heistProgress'

export type HeistStanding = { name: string; correct: number; correctMs: number }
type SceneVariant = 'single' | 'before' | 'after'
export type HeistView = {
  phase: MemoryHeistPhase
  round: number
  practiceIndex?: number
  total: number
  difficulty: number
  remaining: number
  duration: number
  sceneVariant?: SceneVariant
  image?: string
  deliveryId?: string
  frameKey?: string
  onFrameReady?: (id?: string) => void
  photoFrame?: boolean
  question?: MemoryHeistQuestionPublic | null
  reveal?: MemoryHeistRoundReveal | null
  seat?: 'p1' | 'p2'
  players: HeistStanding[]
  submitted?: boolean
  opponentSubmitted?: boolean
  bonusRound?: boolean
  closing?: boolean
}

function heistAnswer(round: MemoryHeistRoundReveal, detail: MemoryHeistPlayerRoundDetail) {
  if (detail.answer?.kind === 'mcq') return round.options?.[detail.answer.choiceIndex] ?? 'Unknown answer'
  if (detail.answer?.kind === 'diamond') return detail.distancePx === undefined ? 'Pin placed' : `Pin ${detail.distancePx} px away`
  return 'No answer'
}

function PlayerAnswer({ name, round, detail }: { name: string; round: MemoryHeistRoundReveal; detail: MemoryHeistPlayerRoundDetail }) {
  return (
    <div className="heist-answer-detail" data-correct={detail.correct}>
      <span>{name}</span>
      <strong>{heistAnswer(round, detail)}</strong>
      <small>{detail.correct ? 'Correct' : detail.submitted ? 'Missed' : 'Timed out'}{detail.submitted && ` · ${heistSeconds(detail.answerTimeMs)}`}</small>
    </div>
  )
}

function Standings({ players, total }: { players: HeistStanding[]; total: number }) {
  return (
    <div className="heist-standings">
      {players.map((player, index) => (
        <div key={index}>
          <span>{player.name}</span>
          <strong>{player.correct}{total ? ` / ${total}` : ''}</strong>
          <small>{heistSeconds(player.correctMs)} correct answers</small>
        </div>
      ))}
    </div>
  )
}

function RevealStory({ beat, view }: { beat: number; view: HeistView }) {
  const { reveal, players, round, total, seat = 'p1' } = view
  const final = (total > 0 && round >= total) || view.bonusRound || view.closing
  if (beat === 0) return <p>Answers locked. Opening the vault.</p>
  if (beat === 1) return <p>Revisiting the original scene.</p>
  if (beat === 2) return <p>Evidence <strong>{reveal?.correctAnswerLabel ?? 'Being verified'}</strong></p>
  if (beat === 3 && reveal) {
    return (
      <div className="heist-answers">
        <PlayerAnswer name={players[0].name} round={reveal} detail={reveal[seat]} />
        {players[1] && <PlayerAnswer name={players[1].name} round={reveal} detail={reveal[seat === 'p1' ? 'p2' : 'p1']} />}
      </div>
    )
  }
  return (
    <div className="heist-reveal-standings">
      <Standings players={players} total={total} />
      <p>{final ? 'Case review coming up' : `Preparing case ${round + 1}`}</p>
    </div>
  )
}

function Observation({ image, deliveryId, frameKey, onFrameReady }: Pick<HeistView, 'deliveryId' | 'frameKey' | 'onFrameReady'> & { image: string }) {
  const [source, setSource] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(onFrameReady)
  useEffect(() => { latest.current = onFrameReady }, [onFrameReady])
  useEffect(() => {
    if (deliveryId) {
      latest.current?.(deliveryId)
      return
    }
    let active = true
    // A mid-observation reconnect receives the current JPEG with the original deadline.
    const frame = frameKey ? openHeistFrame(image, frameKey) : Promise.resolve(image)
    void frame.then(url => {
      if (active) setSource(url)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [image, frameKey, deliveryId, attempt])
  if (failed) return <div className="heist-stage-notice" role="alert">
    <button type="button" className="heist-button" onClick={() => {
      setFailed(false)
      setSource(undefined)
      setAttempt(value => value + 1)
      latest.current?.()
    }}>Retry scene</button>
  </div>
  return source && !deliveryId
    ? <img className="heist-observation" src={source} onError={() => setFailed(true)} alt="Evidence scene" draggable={false} />
    : <div className="heist-stage-notice" role="status">{deliveryId ? 'Waiting for both players…' : 'Loading scene…'}</div>
}

const revealNames = ['Answers locked', 'Searching the scene', 'Evidence found', 'Answers compared', 'Standings updated']
const pinMovement: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0],
  ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1],
}
const clamp = (position: number) => Math.max(0, Math.min(1, position))

export function HeistStage({
  engine, view, artwork, submit, skip, label, actions, hint, notice, practice = false,
}: {
  engine: MemoryHeistEngine
  view: HeistView
  artwork: 'idle' | 'loading' | 'ready' | 'failed'
  submit: (answer: MemoryHeistAnswerChoice) => void
  skip?: () => void
  label: string
  actions?: ReactNode
  hint?: string
  notice?: ReactNode
  practice?: boolean
}) {
  const shell = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const prompt = useRef<HTMLHeadingElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const [full, setFull] = useState(false)
  const id = useId()
  const beat = view.phase === 'reveal' ? Math.min(4, Math.floor(Math.max(0, view.duration - view.remaining) / 2000)) : 0
  const pin = view.phase === 'question' && view.question?.kind === 'diamond_location'
  const answering = view.phase === 'question' && !view.submitted && view.remaining > 0 && (!practice || artwork === 'ready')
  const phaseKey = `${view.round}:${view.phase}`
  const imageVisible = view.phase === 'observe' && Boolean(view.image)

  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === shell.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])

  useEffect(() => {
    if (document.activeElement === document.body && (restoreFocus.current || view.phase === 'question')) {
      const target = pin ? board.current : prompt.current
      target?.focus({ preventScroll: true })
    }
  }, [phaseKey, pin, view.phase])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || imageVisible || (practice && artwork !== 'ready')) return
    let raf = 0
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let previous = performance.now()
    const render = (now: number) => {
      // A skip or natural advance can precede React's effect cleanup.
      // Never bind the next scene to this canvas or its artwork state.
      if (practice && engine.roundIndex !== view.practiceIndex) return
      engine.revealPresentation = beat === 0 ? 'vault' : beat === 1 ? 'search' : 'evidence'
      engine.revealVariant = beat >= 2 && engine.activeReveal?.evidence?.some(marker => marker.variant === 'after') && (beat >= 3 || !engine.activeReveal.evidence.some(marker => marker.variant === 'before')) ? 'after' : 'before'
      engine.showRevealPins = beat === 3
      if (!reduced.matches) engine.advanceVisual((now - previous) / 1000)
      previous = now
      engine.render(ctx)
      raf = requestAnimationFrame(render)
    }
    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [artwork, beat, engine, imageVisible, phaseKey, practice, view.practiceIndex])

  function confirmPin() {
    if (answering && pin) submit({ kind: 'diamond', x: engine.reticleX, y: engine.reticleY })
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (!answering || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
    if (event.target instanceof HTMLElement && event.target.closest('button, a, input, select, textarea')) return
    if (pin) {
      const movement = pinMovement[event.key.toLowerCase()]
      if (movement) {
        event.preventDefault()
        const step = event.shiftKey ? 0.05 : 0.015
        engine.reticleX = clamp(engine.reticleX + movement[0] * step)
        engine.reticleY = clamp(engine.reticleY + movement[1] * step)
      } else if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault()
        confirmPin()
      }
      return
    }
    const index = Number(event.key) - 1
    if (!event.repeat && Number.isInteger(index) && index >= 0 && index < (view.question?.options?.length ?? 0)) {
      event.preventDefault()
      submit({ kind: 'mcq', choiceIndex: index })
    }
  }

  function movePin(event: PointerEvent<HTMLDivElement>) {
    const position = clientPointToHeistCoords(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)
    if (position) {
      engine.reticleX = position.x
      engine.reticleY = position.y
    }
  }

  const phaseLabel = view.phase === 'reveal' ? revealNames[beat]
    : view.phase === 'question' ? view.submitted ? 'Answer locked' : 'Recall the clue'
    : view.sceneVariant === 'before' ? 'Scan the original'
    : view.sceneVariant === 'after' ? 'Spot what changed'
    : 'Study the scene'
  const loading = practice && artwork !== 'ready'
  const heading = loading ? 'Preparing the scene' : view.phase === 'question' ? view.question?.prompt ?? phaseLabel : phaseLabel
  const ratio = `${Math.max(0, Math.min(100, view.remaining * 100 / Math.max(1, view.duration)))}%`
  const currentDetail = view.reveal?.[view.seat ?? 'p1']
  const otherDetail = view.reveal?.[view.seat === 'p2' ? 'p1' : 'p2']
  const players = view.phase === 'reveal' && beat < 4 && view.reveal
    ? view.players.map((player, index) => {
        const detail = index ? otherDetail : currentDetail
        return detail?.correct
          ? { ...player, correct: Math.max(0, player.correct - 1), correctMs: Math.max(0, player.correctMs - detail.answerTimeMs) }
          : player
      })
    : view.players

  return (
    <section ref={shell} className={`heist-shell heist-play${practice ? ' heist-practice' : ''}`} aria-label="Memory Heist"
      onKeyDown={keyboard} onBlurCapture={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) restoreFocus.current = false
      }}>
      <header className="heist-header" onFocusCapture={() => { restoreFocus.current = false }}>
        <div className="heist-brand"><b>Memory Heist</b><span>{label}</span></div>
        <div className="heist-actions">
          {(typeof document !== 'undefined' && document.fullscreenEnabled) && (
            <button className="heist-button" type="button" onClick={() => {
              const change = full ? document.exitFullscreen() : shell.current?.requestFullscreen()
              void change?.catch(() => undefined)
            }}>{full ? 'Exit fullscreen' : 'Fullscreen'}</button>
          )}
          {actions}
        </div>
      </header>
      <div className="heist-work" onFocusCapture={() => { restoreFocus.current = true }}>
        <div className="heist-brief">
          <div>
            <div className="heist-round">{view.bonusRound ? 'Sudden death' : view.total > 1 && view.round === view.total ? 'Final Heist' : `Case ${view.round}`}{view.total > 0 && !view.bonusRound && ` / ${view.total}`} <span>Difficulty {view.difficulty}</span></div>
            <h1 id={id} ref={prompt} tabIndex={-1}>{heading}</h1>
          </div>
          {!loading && <div className="heist-clock" aria-label={`${Math.ceil(view.remaining / 1000)} seconds remaining`} role="timer">
            <span>{Math.ceil(view.remaining / 1000)}<small>s</small></span>
            <i aria-hidden="true" style={{ width: ratio }} />
          </div>}
        </div>
        <div ref={board} className="heist-board"
          data-photo={view.phase === 'observe' ? view.photoFrame ?? engine.activeScene?.locale.startsWith('case-') : view.phase === 'reveal' && !!view.reveal?.revealScene.locale.startsWith('case-')}
          data-pin={answering && pin} data-search={view.phase === 'reveal' && beat === 1}
          aria-labelledby={id} aria-describedby={pin ? id + '-pin' : undefined} tabIndex={answering && pin ? 0 : undefined}
          onPointerDown={event => {
            if (!pin || !answering || event.button !== 0) return
            event.currentTarget.focus({ preventScroll: true })
            event.currentTarget.setPointerCapture(event.pointerId)
            movePin(event)
          }} onPointerMove={event => {
            if (pin && answering && event.currentTarget.hasPointerCapture(event.pointerId)) movePin(event)
          }}>
          <canvas key={phaseKey} ref={canvas} width={VIRTUAL_VIEWPORT.width} height={VIRTUAL_VIEWPORT.height} aria-hidden="true" />
          {imageVisible && view.image && <Observation key={`${view.round}:${view.sceneVariant}`} image={view.image} deliveryId={view.deliveryId} frameKey={view.frameKey} onFrameReady={view.onFrameReady} />}
          {loading && (
            <div className="heist-stage-notice" role="status">
              {artwork === 'failed' ? 'Reconnecting… Your timer is paused.' : 'Loading scene…'}
            </div>
          )}
        </div>
        <div className="heist-interaction">
          {loading ? <p>You’ll get the full study time when the scene is ready.</p> : view.phase === 'question' ? (
            view.submitted ? <p role="status">Answer secured. {view.opponentSubmitted ? 'Both players locked in.' : 'Waiting for the reveal.'}</p> :
              pin ? (
                <div className="heist-pin-controls">
                  <p id={id + '-pin'}>Tap or drag to adjust the pin. Use arrow keys with the map focused.</p>
                  <button type="button" className="heist-button heist-primary" disabled={!answering} onClick={confirmPin}>Confirm pin</button>
                </div>
              ) : (
                <div className="heist-options" aria-labelledby={id} role="group">
                  {view.question?.options?.map((option, index) => (
                    <button type="button" className="heist-button" key={option} disabled={!answering}
                      onClick={() => submit({ kind: 'mcq', choiceIndex: index })}><kbd>{index + 1}</kbd>{option}</button>
                  ))}
                </div>
              )
          ) : view.phase === 'reveal' ? (
            <div className="heist-reveal">
              <div className="heist-beats" aria-label={`Reveal step ${beat + 1} of 5`}>
                {revealNames.map((name, index) => <i key={name} data-active={index <= beat} />)}
              </div>
              <div aria-live="polite" className="heist-reveal-story"><RevealStory beat={beat} view={view} /></div>
              {skip && <button className="heist-button" type="button" onClick={skip}>Skip reveal</button>}
            </div>
          ) : <p>{hint ?? (view.sceneVariant === 'before' ? 'Image 1 of 2 · Study the people, objects, and lights.' : view.sceneVariant === 'after' ? 'Image 2 of 2 · Look for what changed.' : 'The scene will close before you see the question.')}</p>}
          {view.phase === 'question' && view.opponentSubmitted && !view.submitted && <p role="status">Opponent locked in.</p>}
          {notice}
        </div>
      </div>
      {(view.phase !== 'reveal' || beat < 4) && <footer className="heist-footer"><Standings players={players} total={view.total} /></footer>}
    </section>
  )
}

export function HeistCaseReview({
  rounds, players, total, seat = 'p1', explanation, regulationRounds = total,
}: {
  rounds: MemoryHeistRoundReveal[]
  players: HeistStanding[]
  total: number
  seat?: 'p1' | 'p2'
  explanation?: string
  regulationRounds?: number
}) {
  return (
    <section className="heist-review">
      <h2>Case review</h2>
      {explanation && <p>{explanation}</p>}
      <Standings players={players} total={total} />
      <div className="heist-review-list">
        {rounds.map((round, index) => (
          <details key={round.roundIndex}>
            <summary><strong>{index === regulationRounds - 1 && regulationRounds > 1 ? 'Final Heist' : regulationRounds > 0 && index >= regulationRounds ? 'Sudden death' : `Case ${round.roundIndex + 1}`}</strong>
              <span>{round.revealScene.localeTitle}</span><span>{round[seat].correct ? 'Correct' : 'Missed'}</span></summary>
            <p>{round.prompt}</p>
            <p>Evidence <strong>{round.correctAnswerLabel}</strong>{round.diamondTarget && ` · Within ${round.diamondTarget.hitRadiusPx} px`}</p>
            <div className="heist-answers">
              <PlayerAnswer name={players[0].name} round={round} detail={round[seat]} />
              {players[1] && <PlayerAnswer name={players[1].name} round={round} detail={round[seat === 'p1' ? 'p2' : 'p1']} />}
            </div>
          </details>
        ))}
      </div>
    </section>
  )
}

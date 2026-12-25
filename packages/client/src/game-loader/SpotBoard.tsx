import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import {
  SPOT_COOLDOWN_MS, SPOT_HIT, SPOT_MISS, SPOT_REVEAL_MS, SPOT_ROUNDS, SPOT_ROUND_MS, SPOT_TARGETS,
  type SpotPoint, type SpotReadyPayload, type SpotStatePayload, type SpotTapPayload, type SpotTarget,
} from '@derasarium/shared'
import { CheckIcon, HistoryIcon, SearchIcon } from '../components/icons'
import { API_URL } from '../lib/api'
import './spot.css'

type SpotBoardProps = {
  state: SpotStatePayload
  enabled: boolean
  practice?: boolean
  notice?: string | null
  onReady: (payload: SpotReadyPayload) => void
  onTap: (payload: SpotTapPayload) => void
  controls?: ReactNode
}

const center = { x: 0.5, y: 0.5 }
const scoreFormat = new Intl.NumberFormat('en')
const moveBy = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
const clamp = (value: number) => Math.min(1, Math.max(0, value))

function decode(url: string) {
  const image = new Image()
  image.src = url
  return image.decode()
}

function useSpotPair(imageA: string, imageB: string) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    let timer: number
    const load = (retry: number) => {
      timer = window.setTimeout(() => failed(retry), 4_000)
      void Promise.all([decode(imageA), decode(imageB)]).then(() => {
        if (!active) return
        window.clearTimeout(timer)
        setStatus('ready')
        active = false
      }, () => failed(retry))
    }
    const failed = (retry: number) => {
      if (!active) return
      active = false
      window.clearTimeout(timer)
      if (retry < 2) {
        // Keep attempts sequential, including when an image never settles.
        timer = window.setTimeout(() => setAttempt(retry + 1), 350 * (retry + 1))
      } else {
        setStatus('failed')
      }
    }
    load(attempt)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [imageA, imageB, attempt])

  return {
    status,
    retry: () => {
      setStatus('loading')
      setAttempt(attempt === 0 ? 1 : 0)
    },
  }
}

function useSpotCountdown(phase: SpotStatePayload['phase'], remainingMs: number, serverTimeMs: number) {
  const [remaining, setRemaining] = useState(remainingMs)
  useLayoutEffect(() => {
    const deadline = performance.now() + remainingMs
    const refresh = () => setRemaining(Math.max(0, deadline - performance.now()))
    setRemaining(remainingMs)
    if (phase !== 'playing' && phase !== 'reveal') return
    const timer = window.setInterval(refresh, 100)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [phase, remainingMs, serverTimeMs])
  return remaining
}

export function SpotRules() {
  return (
    <details className="spot-rules">
      <summary>How to play</summary>
      <div>
        <p>Find {SPOT_TARGETS} differences in each of {SPOT_ROUNDS} rounds. Tap the changed area on either picture. You have {SPOT_ROUND_MS / 1_000} seconds per round.</p>
        <p>Find a difference for +{SPOT_HIT} points. A wrong tap costs {SPOT_MISS} points. Repeat taps on a found difference are free. Taps are spaced at least {SPOT_COOLDOWN_MS} ms apart.</p>
        <p>The solution is shown for {SPOT_REVEAL_MS / 1_000} seconds. The highest score wins. Ties favor the fastest total completion time, counting {SPOT_ROUND_MS / 1_000} seconds for each unfinished round.</p>
        <p>With a keyboard, use arrow keys to aim, Shift for larger steps, then Enter or Space to tap.</p>
      </div>
    </details>
  )
}

export function SpotWaiting({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className="spot-shell spot-shell--waiting">
      <div className="spot-waiting">
        <span className="spot-insignia"><SearchIcon size={24} /></span>
        <h2>Spot the Difference</h2>
        <p role="status">{message}</p>
        {children}
        <SpotRules />
      </div>
    </div>
  )
}

function pointStyle(point: SpotPoint): CSSProperties {
  return { left: `${point.x * 100}%`, top: `${point.y * 100}%` }
}

function SpotMarker({ target, missed }: { target: SpotTarget; missed: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={missed ? 'spot-marker spot-marker--missed' : 'spot-marker'}
      style={{ ...pointStyle(target), width: `${target.rx * 200}%`, height: `${target.ry * 200}%` }}
    >
      {missed ? '?' : <CheckIcon size={12} />}
    </span>
  )
}

export function SpotBoard(props: SpotBoardProps) {
  const { matchId, roundId, imageA, imageB } = props.state
  return <SpotRoundBoard key={`${matchId}:${roundId}:${imageA}:${imageB}`} {...props} />
}

function SpotRoundBoard({ state, enabled, practice = false, notice, onReady, onTap, controls }: SpotBoardProps) {
  const { matchId, roundId, phase } = state
  const imageA = `${API_URL}${state.imageA}`
  const imageB = `${API_URL}${state.imageB}`
  const { status, retry } = useSpotPair(imageA, imageB)
  const onReadyRef = useRef(onReady)
  const remaining = useSpotCountdown(phase, state.remainingMs, state.serverTimeMs)
  const [cursor, setCursor] = useState<SpotPoint>(center)
  const [aimed, setAimed] = useState(false)
  const lastSent = useRef(Number.NEGATIVE_INFINITY)
  const tapSequence = useRef(0)
  const helpId = useId()
  const titleId = useId()
  const loading = phase === 'loading'
  const showingSolution = phase === 'reveal' || phase === 'ended'
  const displayArt = status === 'ready' && !loading
  const canTap = enabled && displayArt && phase === 'playing' && remaining > 0 && state.found.length < SPOT_TARGETS
  const shownSeconds = Math.ceil((loading ? SPOT_ROUND_MS : remaining) / 1_000)
  const clockDuration = showingSolution ? SPOT_REVEAL_MS : SPOT_ROUND_MS
  const timerAmount = loading ? 100 : Math.max(0, Math.min(100, (remaining / clockDuration) * 100))
  const misses = showingSolution ? state.solutions.filter(solution => !state.found.some(found => found.x === solution.x && found.y === solution.y)) : []
  const lastMiss = phase === 'playing' && state.lastTap && !state.lastTap.hit ? state.lastTap : null
  const yourName = state.yourSeat === 'p1' ? state.p1Username : state.p2Username
  const opponentName = state.yourSeat === 'p1' ? state.p2Username : state.p1Username
  const statusText = notice ?? (loading
    ? status === 'ready' ? (practice ? 'Starting the round…' : 'Pictures ready. Waiting for your opponent…') : 'Preparing both pictures…'
    : showingSolution ? (misses.length ? `${misses.length} missed. Gold rings show the solution.` : 'All differences found.')
      : state.found.length === SPOT_TARGETS ? 'All differences found. Waiting for the round to finish…'
        : remaining <= 0 ? 'Time is up.'
          : lastMiss ? `Wrong tap. −${SPOT_MISS} points.` : `${state.found.length} of ${SPOT_TARGETS} differences found.`)

  useLayoutEffect(() => {
    onReadyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    if (!enabled || !loading || status !== 'ready') return
    const ready = () => onReadyRef.current({ matchId, roundId })
    ready()
    const retryTimer = window.setInterval(ready, 2_000)
    return () => window.clearInterval(retryTimer)
  }, [enabled, loading, status, matchId, roundId])

  function submit(point: SpotPoint) {
    const now = performance.now()
    if (!canTap || now - lastSent.current < SPOT_COOLDOWN_MS) return
    lastSent.current = now
    tapSequence.current += 1
    // A mount-specific nonce also keeps taps distinct after reconnecting or reloading.
    const tapId = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${performance.timeOrigin.toString(36)}-${now.toString(36)}-${tapSequence.current}`
    onTap({ matchId, roundId, tapId, ...point })
  }

  function tapImage(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail === 0) {
      submit(cursor)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    submit({ x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) })
  }

  function aim(event: KeyboardEvent<HTMLButtonElement>) {
    if (!Object.hasOwn(moveBy, event.key) || !canTap) return
    event.preventDefault()
    const direction = moveBy[event.key as keyof typeof moveBy]
    const step = event.shiftKey ? 0.1 : 0.02
    setAimed(true)
    setCursor(point => ({ x: clamp(point.x + direction.x * step), y: clamp(point.y + direction.y * step) }))
  }

  return (
    <section className="spot-shell" aria-labelledby={titleId} data-testid="spot-board">
      <div className="spot-workbench">
        <div className="spot-playfield">
          <header className="spot-heading">
            <span className="spot-insignia"><SearchIcon size={22} /></span>
            <div>
              <h2 id={titleId}>Spot the Difference</h2>
              <p>Find {SPOT_TARGETS} differences. Tap either picture.</p>
            </div>
          </header>
          <p className="spot-visually-hidden" id={helpId}>Use the arrow keys to aim, then Enter or Space to tap.</p>
          <p className="spot-visually-hidden" role="status">
            {aimed && canTap ? `Aim ${Math.round(cursor.x * 100)}% from the left, ${Math.round(cursor.y * 100)}% from the top.` : ''}
          </p>

          <div className="spot-hud">
            <div className="spot-round">
              <span className="spot-label">Round</span>
              <strong>{state.roundIndex + 1} <span>/ {SPOT_ROUNDS}</span></strong>
              <div className="spot-round-track" aria-hidden="true">
                {Array.from({ length: SPOT_ROUNDS }, (_, index) => <i key={index} data-stage={index < state.roundIndex ? 'done' : index === state.roundIndex ? 'current' : 'next'} />)}
              </div>
            </div>
            <div className="spot-player">
              <span className="spot-label" title={yourName}>{practice ? 'Score' : 'Your score'}</span>
              <strong>{scoreFormat.format(state.yourScore)}</strong>
              <span className="spot-found" aria-label={`${state.found.length} of ${SPOT_TARGETS} found`}>
                {Array.from({ length: SPOT_TARGETS }, (_, index) => <i key={index} data-found={index < state.found.length} aria-hidden="true" />)}
              </span>
            </div>
            {!practice && (
              <div className="spot-player spot-player--opponent">
                <span className="spot-label" title={opponentName}>{opponentName}</span>
                <strong>{scoreFormat.format(state.opponentScore)}</strong>
                <span className="spot-found" aria-label={`${state.opponentFound} of ${SPOT_TARGETS} found`}>
                  {Array.from({ length: SPOT_TARGETS }, (_, index) => <i key={index} data-found={index < state.opponentFound} aria-hidden="true" />)}
                </span>
              </div>
            )}
            <div className="spot-clock" data-urgent={phase === 'playing' && shownSeconds <= 10}>
              <span className="spot-label"><HistoryIcon size={14} /> {showingSolution ? 'Reveal' : 'Time left'}</span>
              <strong role="timer" aria-label={loading ? 'Clock waiting' : `${shownSeconds} seconds`}>
                {`0:${shownSeconds.toString().padStart(2, '0')}`}
              </strong>
              <span className="spot-clock-track" aria-hidden="true"><i style={{ width: `${timerAmount}%` }} /></span>
            </div>
          </div>

          <div className="spot-scene">
            <h3>{state.scene}</h3>
            <span>{loading ? 'Get ready' : showingSolution ? 'Solution' : 'Finding differences'}</span>
          </div>

          <div className="spot-pair" data-loading={!displayArt}>
            {[imageA, imageB].map((image, index) => (
              <figure className="spot-frame" key={index === 0 ? 'picture-a' : 'picture-b'}>
                <figcaption><span>{index === 0 ? 'A' : 'B'}</span> Picture {index + 1}</figcaption>
                <div className="spot-frame-body">
                  {displayArt ? (
                    <button
                      type="button"
                      className="spot-picture"
                      aria-label={`Picture ${index + 1}, ${state.scene}`}
                      aria-describedby={helpId}
                      aria-disabled={!canTap}
                      tabIndex={canTap ? 0 : -1}
                      onClick={tapImage}
                      onKeyDown={aim}
                    >
                      <img src={image} alt="" draggable={false} />
                      {state.found.map(target => <SpotMarker key={`${target.x},${target.y}`} target={target} missed={false} />)}
                      {misses.map(target => <SpotMarker key={`${target.x},${target.y}`} target={target} missed />)}
                      {lastMiss && <span key={lastMiss.tapId} aria-hidden="true" className="spot-tap-miss" style={pointStyle(lastMiss)}>×</span>}
                      {canTap && <span aria-hidden="true" className="spot-cursor" style={pointStyle(cursor)} />}
                    </button>
                  ) : (
                    <div className="spot-picture spot-picture--placeholder" aria-hidden="true"><SearchIcon size={32} /></div>
                  )}
                </div>
              </figure>
            ))}
          </div>
        </div>

        <div className="spot-feedback">
          {status === 'failed' ? (
            <>
              <p role="status">Could not load both pictures.</p>
              <button className="ac-btn ac-btn--secondary ac-btn--sm" type="button" onClick={retry}>Retry pictures</button>
            </>
          ) : (
            <p role="status" data-alert={Boolean(notice || lastMiss)}>{statusText}</p>
          )}
          <span className="spot-scoring"><strong>+{SPOT_HIT}</strong> correct <strong>−{SPOT_MISS}</strong> wrong</span>
        </div>

        <footer className="spot-footer">
          <SpotRules />
          {controls}
        </footer>
      </div>
    </section>
  )
}

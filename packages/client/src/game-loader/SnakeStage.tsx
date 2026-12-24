import { useEffect, useRef, useState, useMemo, useCallback } from 'react'
import { NeonSnakeEngine, type SnakeDirection as Dir } from '@derasarium/games/neon-snake/engine'
import { SnakeRenderer } from '@derasarium/games/neon-snake'
import type { AuthoritySnapshot } from '@derasarium/shared'
import { keys, markers, playback, reason } from './snakeSession'
import type { Tape, RecordRun } from '../lib/snakeProgress'
import './neon-snake.css'
import { seconds, useTemple } from './useTemple'
type Temple = ReturnType<typeof useTemple>
export function Options({ controls: { prefs: p, change } }: { controls: Temple }) {
  return (
    <div className="ns-options">
      {(['music', 'effects', 'haptic', 'reduced', 'left'] as const).map((k, i) => (
        <label key={k}>
          <input type="checkbox" checked={p[k]} onChange={() => change({ ...p, [k]: !p[k] })} />
          {['Music', 'Sound effects', 'Vibration', 'Reduce motion', 'Left-handed pad'][i]}
        </label>
      ))}
      <label>
        Steering{' '}
        <select value={p.scheme} onChange={(e) => change({ ...p, scheme: e.target.value })}>
          {['Both', 'Swipe', 'Pad'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <label>
        Swipe distance · {p.threshold}px
        <input
          type="range"
          min="8"
          max="36"
          value={p.threshold}
          onChange={(e) => change({ ...p, threshold: +e.target.value })}
        />
      </label>
    </div>
  )
}
type Picture = Pick<
  NeonSnakeEngine,
  | 'tickCount'
  | 'score'
  | 'gameOver'
  | 'ticksRemaining'
  | 'snake'
  | 'direction'
  | 'food'
  | 'bonusFood'
  | 'bonusFoodTicks'
  | 'stepIntervalTicks'
  | 'stepAccumulator'
  | 'orbsEaten'
  | 'bonusEaten'
  | 'endCause'
>
class TempleView extends NeonSnakeEngine {
  ending: Picture['endCause'] = null
  override get endCause() {
    return this.ending
  }
  show({ endCause, ...frame }: Picture) {
    Object.assign(this, frame)
    this.ending = endCause
  }
}
export function Board({ game, reduced, alpha = 0 }: { game: Picture; reduced: boolean; alpha?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [size, resize] = useState(0)
  useEffect(() => {
    const el = ref.current!,
      o = new ResizeObserver(() => resize(el.clientWidth))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const [renderer] = useState(() => new SnakeRenderer())
  // Keep a stable visual identity between authoritative frames so the renderer
  // can interpolate the tail and detect pickups without predicting gameplay.
  const [view] = useState(() => new TempleView(1))
  useEffect(() => {
    const el = ref.current!,
      ctx = el.getContext('2d')
    if (!ctx) return
    const draw = () => {
      const w = Math.min(2560, Math.round(el.clientWidth * Math.min(2, devicePixelRatio || 1)))
      if (!w) return
      if (w !== el.width) {
        el.width = w
        el.height = Math.round((w * 9) / 16)
      }
      const target = game instanceof NeonSnakeEngine ? game : view
      if (target === view) view.show(game)
      renderer.draw(ctx, target, el.width, el.height, { reduced, boardOnly: true, alpha })
    }
    draw()
  }, [size, game, renderer, alpha, reduced, game.tickCount, view])
  return <canvas className="ns-board" width="1024" height="576" ref={ref} aria-label="Temple arena" />
}
export function Arena({
  game: g,
  controls,
  turn,
  extra,
  alpha,
  children,
  blocked = false,
}: {
  game: Picture
  controls: Temple
  turn: (d: Dir) => void
  extra?: React.ReactNode
  alpha: number
  children?: React.ReactNode
  blocked?: boolean
}) {
  const { prefs: p, audio } = controls
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const [note, set] = useState('')
  const prev = useRef({
    tick: g.tickCount,
    score: g.score,
    gold: !!g.bonusFood,
    step: g.stepIntervalTicks,
    second: Math.ceil(g.ticksRemaining / 60),
    pickup: -500,
  })
  const sec = Math.ceil(g.ticksRemaining / 60)
  useEffect(() => {
    const a = prev.current
    if (g.tickCount > a.tick) {
      const points = g.score - a.score
      if (points > 0) {
        audio.play(points === 300 ? 'gold' : 'apple')
        set(
          (g.stepIntervalTicks < a.step
            ? 'Speed up · '
            : g.tickCount - a.pickup < 120
              ? 'Quick catch · '
              : '') +
            '+' +
            points,
        )
        a.pickup = g.tickCount
      }
      if (!a.gold && g.bonusFood) audio.play('spawn')
      if (g.stepIntervalTicks < a.step) audio.play('speed')
      if (sec > 0 && sec <= 10 && sec < a.second) audio.play('time')
      if (g.gameOver) audio.play(g.endCause === 'wall' || g.endCause === 'body' ? g.endCause : 'win')
    }
    prev.current = {
      tick: g.tickCount,
      score: g.score,
      step: g.stepIntervalTicks,
      gold: !!g.bonusFood,
      second: sec,
      pickup: a.pickup,
    }
  }, [audio, g, g.tickCount, sec])
  const steer = useCallback(
    (d: Dir) => {
      if (!blocked && !g.gameOver) {
        turn(d)
        audio.play('turn')
      }
    },
    [blocked, g, turn, audio],
  )
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        keys[e.code] &&
        !e.repeat &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !(e.target instanceof Element && e.target.closest('input,select,textarea'))
      ) {
        e.preventDefault()
        steer(keys[e.code])
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [steer])
  return (
    <div
      className={'ns-arena ' + (p.left ? 'ns-left ' : '') + (p.scheme === 'Swipe' ? 'ns-swipe' : '')}
      onPointerDown={(e) => {
        if (
          !e.isPrimary ||
          e.button ||
          blocked ||
          p.scheme === 'Pad' ||
          (e.target as Element).closest('button,select,input')
        )
          return
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const a = drag.current
        if (!a || a.id !== e.pointerId) return
        const x = e.clientX - a.x,
          y = e.clientY - a.y
        if (Math.max(Math.abs(x), Math.abs(y)) < p.threshold) return
        steer(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up')
        a.x = e.clientX
        a.y = e.clientY
      }}
      onLostPointerCapture={() => {
        drag.current = null
      }}
    >
      <div className="ns-hud">
        <span>
          Score <b>{g.score.toLocaleString('en-US')}</b>
        </span>
        <strong className={sec > 0 && sec <= 10 ? 'urgent' : ''}>
          {(sec > 0 || g.gameOver) && sec < 100000 ? seconds(sec * 60) : '∞'}
        </strong>
        <span>
          Speed <b>{(9 / g.stepIntervalTicks).toFixed(2)}×</b>
        </span>
      </div>
      <div className="ns-field">
        <Board
          game={g}
          reduced={p.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches}
          alpha={alpha}
        />
        {children}
      </div>
      <div className="ns-line">
        <span>Length {g.snake.length}</span>
        <em aria-live="polite">{g.tickCount - prev.current.pickup < 65 ? note : ''}</em>
        <span>
          {g.bonusFood
            ? 'Gold · ' + (g.bonusFoodTicks / 60).toFixed(1) + 's'
            : 'Bonus ' + (g.orbsEaten % 5) + '/5'}
        </span>
      </div>
      <div className="ns-tools">
        {p.scheme !== 'Swipe' && (
          <div className="ns-pad">
            {(['up', 'left', 'down', 'right'] as const).map((d, i) => (
              <button
                key={d}
                aria-label={'Turn ' + d}
                onPointerDown={(e) => {
                  e.preventDefault()
                  steer(d)
                }}
                onClick={(e) => {
                  if (!e.detail) steer(d)
                }}
              >
                {['▲', '◀', '▼', '▶'][i]}
              </button>
            ))}
          </div>
        )}
        {extra}
      </div>
    </div>
  )
}
export function Replay({ tape: t }: { tape: Tape }) {
  const seek = useMemo(() => playback(t), [t])
  const marks = useMemo(() => markers(t), [t])
  const [tick, jump] = useState(t.ticks),
    [speed, rate] = useState(1),
    [on, play] = useState(false)
  useEffect(() => {
    if (!on) return
    const start = performance.now(),
      from = tick
    let id = 0
    function frame(now: number) {
      const n = Math.min(t.ticks, from + Math.floor((now - start) * 0.06 * speed))
      jump(n)
      if (n >= t.ticks) play(false)
      else id = requestAnimationFrame(frame)
    }
    id = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(id)
    // Capture the starting position only when playback starts or changes rate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, speed, t])
  const g = seek(tick)
  const go = (n: number) => {
    play(false)
    jump(n)
  }
  return (
    <div className="ns-replay">
      <Board game={g} reduced alpha={0} />
      <div>
        {seconds(tick)} / {seconds(t.ticks)} · {g.score} points · {g.snake.length} segments{' '}
        {g.gameOver ? '· ' + reason(g.endCause) : ''}
      </div>
      <input
        aria-label="Replay position"
        type="range"
        min={0}
        max={t.ticks}
        value={tick}
        onChange={(e) => go(+e.target.value)}
      />
      <div className="ns-actions">
        <button
          onClick={() => {
            if (tick === t.ticks) jump(0)
            play(!on)
          }}
        >
          {on ? 'Pause' : 'Play replay'}
        </button>
        {[0.5, 1, 2, 4].map((v) => (
          <button key={v} aria-pressed={speed === v} onClick={() => rate(v)}>
            {v}×
          </button>
        ))}
        <button
          onClick={() => {
            jump(Math.max(0, t.ticks - 300))
            play(true)
          }}
        >
          Last 5s
        </button>
        <button onClick={() => go(t.ticks)}>Final board</button>
      </div>
      <div className="ns-marks">
        {marks.map((m, i) => (
          <button key={i} onClick={() => go(m.tick)}>
            {seconds(m.tick)} · {m.text}
          </button>
        ))}
      </div>
    </div>
  )
}
export function Report({ r }: { r: RecordRun }) {
  return (
    <div className="ns-report">
      <p>
        {reason(r.cause)} · {seconds(r.tape.ticks)} survived · {r.apples} red · {r.gold} gold · Length{' '}
        {r.length ?? r.apples + 4} · {r.speed.toFixed(1)} cells/s
      </p>
      <Replay tape={r.tape} />
    </div>
  )
}
function hydrate(f: AuthoritySnapshot | NonNullable<AuthoritySnapshot['snakeRival']>) {
  // Snapshots are presentation-only. No local moves or scoring in a duel.

  const over = 'finished' in f ? f.finished : f.gameOver
  return {
    tickCount: f.tickCount,
    score: f.score,
    gameOver: over,
    ticksRemaining: f.ticksRemaining ?? 0,
    snake: f.snake ?? [],
    direction: f.snakeDirection ?? 'right',
    food: f.food ?? { x: 0, y: 0 },
    bonusFood: f.bonusFood ?? null,
    bonusFoodTicks: f.bonusFoodTicks ?? 0,
    stepIntervalTicks: f.stepIntervalTicks ?? 9,
    stepAccumulator: f.stepAccumulator ?? 0,
    orbsEaten: f.orbsEaten ?? 0,
    bonusEaten: f.bonusEaten ?? 0,
    endCause: f.snakeEndCause ?? null,
  } satisfies Picture
}
export function SnakeDuel({
  frame,
  send,
}: {
  frame: AuthoritySnapshot
  send: (f: AuthoritySnapshot, d: Dir) => number
}) {
  const controls = useTemple()
  const g = useMemo(() => hydrate(frame), [frame])
  const rival = frame.snakeRival
  const other = useMemo(() => (rival ? hydrate(rival) : null), [rival])
  const watching = !!(other && g.gameOver && !other.gameOver)
  const [notice, set] = useState('')
  const turn = useCallback(
    (dir: Dir) => {
      if (frame.state === 'ACTIVE') set(send(frame, dir) ? '' : 'Reconnecting…')
    },
    [send, frame],
  )
  const diff = g.score - (rival?.score ?? 0)
  const { audio } = controls
  useEffect(() => {
    audio.pause(false)
    return () => audio.pause(true)
  }, [audio])
  return (
    <div className="ns-duel">
      {other && rival && (
        <div className="ns-rival">
          <span>
            {watching ? 'Watching ' : ''}
            {rival.name} · {rival.score}
            <br />
            {rival.finished
              ? reason(rival.snakeEndCause)
              : 'Length ' + other.snake.length + ' · ' + (9 / other.stepIntervalTicks).toFixed(1) + '×'}
          </span>
          <b>
            You {g.score} · {diff > 0 ? '+' : ''}
            {diff}
          </b>
          <Board game={watching ? g : other} reduced />
        </div>
      )}
      <Arena
        key={watching ? 'watch' : 'play'}
        game={watching && other ? other : g}
        turn={turn}
        blocked={g.gameOver || frame.state !== 'ACTIVE'}
        alpha={0}
        controls={controls}
        extra={
          <div className="ns-actions">
            <button
              onClick={() =>
                controls.change({ ...controls.prefs, effects: !controls.prefs.effects, music: false })
              }
            >
              {controls.prefs.effects ? 'Mute' : 'Sound'}
            </button>
            <span role="status">{g.gameOver ? reason(g.endCause) : notice}</span>
          </div>
        }
      />
    </div>
  )
}

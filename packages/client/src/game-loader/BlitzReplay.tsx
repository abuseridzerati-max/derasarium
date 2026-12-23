import { useEffect, useRef, useState } from 'react'
import type { AuthoritySnapshot, BlitzState } from '@derasarium/shared'
import { BlitzRun } from '@derasarium/games/2048-blitz/rules'
import { TileBoard } from '@derasarium/games/2048-blitz/tiles'
import type { Tape } from '../lib/blitzProgress'
import './blitz.css'

function Board({ state }: { state: BlitzState }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<TileBoard | null>(null)
  useEffect(() => {
    const board = new TileBoard(host.current!)
    view.current = board
    return () => {
      board.dispose()
      view.current = null
    }
  }, [])
  useEffect(() => view.current?.draw(state, matchMedia('(prefers-reduced-motion: reduce)').matches), [state])
  return <div ref={host} className="bz-review-board" />
}
export function RunStats({ s }: { s: BlitzState }) {
  const stats = [
    ['Highest tile', s.bestTile],
    ['Successful moves', s.moves],
    ['Blocked inputs', s.invalid],
    ['Merges', s.merges],
    ['Largest merge', s.bestTile >= 8 ? s.bestTile : s.merges ? 4 : 0],
    ['Best move', '+' + s.bestMove],
    ['Longest streak', s.bestStreak],
    ['Moves / sec', s.elapsed ? ((s.moves * 1000) / s.elapsed).toFixed(2) : 0],
    ['Points / move', s.moves ? (s.score / s.moves).toFixed(1) : 0],
    ['Open spaces', s.board.filter((v) => !v).length],
    ['Played', (s.elapsed / 1000).toFixed(1) + 's'],
    ['Most merges in one move', s.maxMerges],
  ]
  return (
    <dl className="bz-stats">
      {stats.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function reconstruct(t: Tape) {
  const r = new BlitzRun(t.seed, t.duration, t.initial)
  const states = [r.snapshot()]
  let best = 0
  for (const e of t.events) {
    r.move(e.dir, e.ms)
    const s = r.snapshot()
    if (s.points > states[best].points) best = states.length
    states.push(s)
  }
  return { states, best }
}
export function Replay({ tape }: { tape: Tape }) {
  const [{ states, best }] = useState(() => reconstruct(tape))
  const last = states.length - 1
  const [step, jump] = useState(last)
  const [speed, rate] = useState(1)
  const [playing, play] = useState(false)
  useEffect(() => {
    if (!playing || step === last) return
    const delay = Math.max(65, (tape.events[step].ms - (tape.events[step - 1]?.ms ?? 0)) / speed)
    const timer = setTimeout(() => {
      jump(step + 1)
      if (step + 1 >= last) play(false)
    }, delay)
    return () => clearTimeout(timer)
  }, [playing, step, speed, tape, last])
  function seek(i: number) {
    play(false)
    jump(Math.max(0, Math.min(i, last)))
  }
  return (
    <div className="bz-replay">
      <Board state={states[step]} />
      <p>
        {step === 0
          ? 'Opening board'
          : tape.events[step - 1].dir + ' · ' + (tape.events[step - 1].ms / 1000).toFixed(1) + 's'}{' '}
        · {states[step].score.toLocaleString('en-US')} pts · {step}/{last}
      </p>
      {last > 0 && (
        <>
          <input
            type="range"
            min={0}
            max={last}
            value={step}
            onChange={(e) => seek(+e.target.value)}
            aria-label="Replay position"
          />
          <div className="bz-actions">
            <button disabled={!step} onClick={() => seek(step - 1)}>
              Previous
            </button>
            <button
              onClick={() => {
                if (step === last) jump(0)
                play(!playing)
              }}
            >
              {playing ? 'Pause' : 'Play replay'}
            </button>
            <button disabled={step === last} onClick={() => seek(step + 1)}>
              Next
            </button>
            <select aria-label="Playback speed" value={speed} onChange={(e) => rate(+e.target.value)}>
              {[0.5, 1, 2, 4].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
            <button onClick={() => seek(best)}>Best move</button>
            <button onClick={() => seek(last)}>Final board</button>
          </div>
        </>
      )}
    </div>
  )
}
export function BlitzDuelReport({ frame }: { frame: AuthoritySnapshot }) {
  const s = frame.blitz,
    r = frame.blitzRival
  const [review, open] = useState(false)
  if (!s || !r) return null
  return (
    <div className="bz-duel">
      <strong>
        You {s.score.toLocaleString('en-US')} pts · {r.name} {r.score.toLocaleString('en-US')} pts
      </strong>
      <p>
        Highest tiles {s.bestTile} / {r.bestTile} · {s.cause === 'time' ? 'Time up' : 'No moves left'}
      </p>
      <details onToggle={(e) => open(e.currentTarget.open)}>
        <summary>Review your run</summary>
        {review && (
          <>
            <RunStats s={s} />
            {frame.blitzHistory && frame.blitzSeed !== undefined && (
              <Replay
                tape={{
                  seed: frame.blitzSeed,
                  events: frame.blitzHistory,
                  duration: frame.blitzDurationMs ?? 120000,
                  elapsed: s.elapsed,
                }}
              />
            )}
          </>
        )}
      </details>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Blitz2048Module, drills, lessons } from '@derasarium/games/2048-blitz'
import {
  blitzBadges,
  blitzBook,
  blitzDay,
  claimDaily,
  dailySeed,
  keepClassic,
  resumeClassic,
  saveBlitz,
  type BlitzResult,
  type Tape,
} from '../lib/blitzProgress'
import { progressPrefix } from '../lib/playerProgress'
import { ProgressReceipt } from '../components/ProgressActivity'
import { usePracticeActivity } from './usePracticeActivity'
import { RunStats, Replay } from './BlitzReplay'
import './blitz-arena.css'
type Session = {
  seed: number
  mode: string
  duration: number
  official?: number
  initial?: number[]
  lesson?: number
  resume?: Tape
  best: number
}
type Props = { identity: string; exit: () => void; invite?: () => void }
const modes = [
  ['Blitz', '120s', 'Race the clock for your highest score.'],
  ['Classic', 'Untimed', 'Take your time. Save and resume here.'],
  ['Sprint', '60s', 'A shorter race with its own record.'],
  ['Daily', '120s', 'A shared board. One recorded try each UTC day.'],
  ['Tutorial', '9 lessons', 'Learn to merge, manage space and recover.'],
  ['Training', 'Untimed', 'Explore tricky boards with undo and hints.'],
]
function Active({
  config,
  menu,
  done,
  prefix,
}: {
  config: Session
  menu: () => void
  done: (r: BlitzResult) => void
  prefix: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const { start, end } = usePracticeActivity('2048-blitz')
  useEffect(() => {
    const m = new Blitz2048Module()
    m.configure({
      ...config,
      menu,
      save: config.mode === 'Classic' ? (t) => keepClassic(prefix, t) : undefined,
      done: (state, tape, times) => {
        end(true)
        const r = { state, tape, times, mode: config.mode, day: config.official, id: crypto.randomUUID() }
        saveBlitz(prefix, r)
        done(r)
      },
    })
    m.init(host.current!, 'practice', null, config.seed)
    m.start()
    start()
    return () => m.destroy()
  }, [config, prefix, start, end, menu, done])
  return <div className="ac-game-shell__stage" ref={host} />
}
export default function BlitzPractice({ identity, exit, invite }: Props) {
  const prefix = progressPrefix(identity)
  const [config, set] = useState<Session>()
  const [result, finish] = useState<BlitzResult>()
  const [review, open] = useState<Tape>()
  const book = blitzBook(prefix),
    resume = resumeClassic(prefix),
    day = blitzDay()
  const badges = blitzBadges(book)
  const [choose, pick] = useState('')
  const [menu] = useState(() => () => {
    set(undefined)
    finish(undefined)
    open(undefined)
    pick('')
  })
  const [done] = useState(() => (r: BlitzResult) => finish(r))
  function begin(mode: string, opts: Partial<Session> = {}) {
    let official: number | undefined
    if (mode === 'Daily') {
      const today = blitzDay()
      if (claimDaily(prefix, today)) official = today
      else mode = 'Daily retry'
      opts.seed = dailySeed(today)
    }
    if (mode === 'Classic' && !opts.resume) keepClassic(prefix, null)
    set({
      mode,
      duration: mode === 'Sprint' ? 60000 : ['Classic', 'Training', 'Tutorial'].includes(mode) ? 0 : 120000,
      seed: Math.floor(Math.random() * 4294967296),
      best: book.best[mode] ?? 0,
      official,
      ...opts,
    })
    finish(undefined)
    pick('')
  }
  const s = result?.state
  useEffect(() => {
    if (!result || !config) return
    const key = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.defaultPrevented ||
        (e.target instanceof Element && e.target.closest('input,select,button,summary'))
      )
        return
      if (e.code === 'Escape') menu()
      if (e.code === 'Enter' || e.code === 'KeyR') document.getElementById('bz-again')?.click()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [result, config, menu])
  const active = !!config && !result
  return (
    <div className="ac-game-shell" data-practice="2048-blitz">
      <div className="ac-game-shell__header">
        <strong>
          2048 Blitz · {review ? 'Replay' : config?.mode === 'Blitz' ? '120s' : (config?.mode ?? 'Practice')}
        </strong>
        <button
          className="ac-btn ac-btn--ghost"
          onClick={active || (!config && !review && !choose) ? exit : menu}
        >
          {active || (!config && !review && !choose) ? 'Exit' : 'Practice menu'}
        </button>
      </div>
      {active ? (
        <Active prefix={prefix} config={config} menu={menu} done={done} />
      ) : (
        <div className="bz-lobby">
          <div className="bz-card">
            {review ? (
              <>
                <h2>Run review</h2>
                <Replay tape={review} />
                <button onClick={menu}>Practice menu</button>
              </>
            ) : config && result && s ? (
              <>
                <span className="bz-kicker">
                  {s.cause === 'time' ? 'Time up' : 'No moves left'} · {result.mode}
                </span>
                <h2>{s.score.toLocaleString('en-US')} points</h2>
                {config.mode !== 'Daily retry' && (
                  <p>
                    {s.score > config.best ? 'New personal best · ' : ''}Previous best{' '}
                    {config.best.toLocaleString('en-US')}
                  </p>
                )}
                <div className="bz-actions">
                  <button
                    id="bz-again"
                    onClick={() =>
                      begin(
                        config.mode === 'Daily' ? 'Daily retry' : config.mode,
                        config.mode.startsWith('Daily') ? { seed: config.seed } : {},
                      )
                    }
                  >
                    {config.mode.startsWith('Daily') ? 'Practice this daily' : 'Play again'}
                  </button>
                  {!config.mode.startsWith('Daily') && (
                    <button onClick={() => begin(config.mode, { seed: config.seed })}>Retry same seed</button>
                  )}
                  <button onClick={menu}>Practice menu</button>
                  {invite && <button onClick={invite}>Challenge a friend</button>}
                  <button onClick={exit}>Back to hub</button>
                </div>
                {result.mode !== 'Daily retry' && <ProgressReceipt gameId="2048-blitz" />}
                <div className="bz-summary">
                  <Replay tape={result.tape} />
                  <RunStats s={s} />
                </div>
              </>
            ) : choose === 'Tutorial' ? (
              <>
                <span className="bz-kicker">Interactive tutorial</span>
                <h2>Learn by playing</h2>
                <div className="bz-modes">
                  {lessons.map(([name, desc], lesson) => (
                    <button key={name} onClick={() => begin('Tutorial', { lesson })}>
                      <strong>
                        {lesson + 1}. {name}
                      </strong>
                      {desc}
                    </button>
                  ))}
                </div>
                <button onClick={() => begin('Blitz')}>Skip to Blitz</button>
              </>
            ) : choose === 'Training' ? (
              <>
                <span className="bz-kicker">Training · No records</span>
                <h2>Choose a board</h2>
                <div className="bz-actions">
                  <button onClick={() => begin('Training')}>Fresh board</button>
                  {drills.map((d) => (
                    <button key={d.name} onClick={() => begin('Training', { initial: d.board })}>
                      {d.name}
                    </button>
                  ))}
                </div>
              </>
            ) : choose === 'Classic' && resume ? (
              <>
                <h2>Continue Classic?</h2>
                <p>Starting fresh replaces your saved board.</p>
                <div className="bz-actions">
                  <button onClick={() => begin('Classic', { resume, seed: resume.seed })}>
                    Resume Classic
                  </button>
                  <button onClick={() => begin('Classic')}>Start fresh</button>
                </div>
              </>
            ) : (
              <>
                <span className="bz-kicker">04 × 04　 /　 Number puzzle</span>
                <h2>Make every slide count</h2>
                <p>
                  Swipe or use arrows or WASD. Merge equal tiles to earn their new value. Keep building past
                  2048.
                </p>
                <div className="bz-modes">
                  {modes.map(([mode, time, desc]) => (
                    <button
                      key={mode}
                      onClick={() =>
                        mode === 'Training' || mode === 'Tutorial' || (mode === 'Classic' && resume)
                          ? pick(mode)
                          : begin(mode)
                      }
                    >
                      <small>{time}</small>
                      <strong>{mode === 'Daily' ? 'Daily Challenge' : mode}</strong>
                      {desc}
                      <em>
                        {mode === 'Daily'
                          ? book.days[day] === undefined
                            ? 'Start recorded attempt'
                            : book.days[day] < 0
                              ? 'Attempt used · practice only'
                              : 'Today ' + book.days[day] + ' · retry for practice'
                          : mode === 'Classic' && resume
                            ? 'Resume available'
                            : ['Training', 'Tutorial'].includes(mode)
                              ? 'No records'
                              : 'Best · ' + (book.best[mode] ?? 0).toLocaleString('en-US')}
                      </em>
                    </button>
                  ))}
                </div>
                <details>
                  <summary>
                    Records & achievements · {badges.filter((b) => b.value >= b.target).length}/15
                  </summary>
                  <p>
                    Largest move +{book.single} · Highest tile {book.tile} · Duel wins {book.wins}
                  </p>
                  <p>
                    {[512, 1024, 2048]
                      .map(
                        (n) =>
                          n +
                          ' in ' +
                          (book.fast[n] !== undefined ? (book.fast[n] / 1000).toFixed(1) + 's' : '—'),
                      )
                      .join(' · ')}
                  </p>
                  {badges.map((b) => (
                    <p key={b.id}>
                      <strong>{b.title}</strong> · {b.description} ·{' '}
                      {b.value >= b.target ? '✓' : b.value + '/' + b.target}
                    </p>
                  ))}
                </details>
                <details>
                  <summary>Recent replays & daily history</summary>
                  <div className="bz-actions">
                    {book.history.map((h, i) => (
                      <button key={i} onClick={() => open(h.tape)}>
                        {h.mode} · {h.score} pts
                      </button>
                    ))}
                  </div>
                  {!book.history.length && <p>Finish a run to save a replay here.</p>}
                  {Object.entries(book.days)
                    .reverse()
                    .slice(0, 30)
                    .map(([d, v]) => (
                      <p key={d}>
                        {new Date(+d * 86400000).toISOString().slice(0, 10)} ·{' '}
                        {v < 0 ? 'Attempt used' : v + ' points'}
                      </p>
                    ))}
                </details>
                <details>
                  <summary>Controls & rules</summary>
                  <p>
                    Swipe once per move, use WASD or arrows, or enable the directional pad. P pauses practice,
                    R restarts and M toggles sound. Training adds Z to undo and H for a hint.
                  </p>
                  <p>
                    A successful slide spawns a 2 or 4. Each tile merges once per move. Double and triple
                    merges add the value of each new tile. Play ends at the deadline or when there are no
                    moves left. Duels share a starting board and random sequence. Moves change where tiles can
                    appear. Highest score wins.
                  </p>
                </details>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

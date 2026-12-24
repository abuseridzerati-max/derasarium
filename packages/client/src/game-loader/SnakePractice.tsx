import { useCallback, useEffect, useState } from 'react'
import type { SnakeDirection } from '@derasarium/games/neon-snake/engine'
import { Arena, Options, Report } from './SnakeStage'
import { seconds, useTemple } from './useTemple'
import { lessons, lessonState, playback } from './snakeSession'
import {
  snakeBook,
  snakeBadges,
  saveSnake,
  classic,
  saveClassic,
  utcDay,
  claim,
  templeSeed,
  type Tape,
  type RecordRun,
} from '../lib/snakeProgress'
import { progressPrefix } from '../lib/playerProgress'
import { ProgressReceipt } from '../components/ProgressActivity'
import { usePracticeActivity } from './usePracticeActivity'
type Session = { mode: string; tape: Tape; day?: number; best: number; id: string }
const modes = [
  ['Blitz', '120s', 'Beat the clock'],
  ['Classic', 'Endless', 'Save and resume'],
  ['Sprint', '60s', 'A quick score chase'],
  ['Daily', 'UTC', 'One recorded run'],
  ['Training', 'Drills', 'Master tricky turns'],
  ['Tutorial', '9 lessons', 'Learn by playing'],
]
function Play({
  config: c,
  prefix,
  menu,
  finish,
  restart,
  controls,
}: {
  config: Session
  prefix: string
  menu: () => void
  finish: (r: RecordRun) => void
  restart: () => void
  controls: ReturnType<typeof useTemple>
}) {
  const { start, end } = usePracticeActivity('neon-snake')
  const [{ g, t }] = useState(() => {
    const t = structuredClone(c.tape)
    return { g: playback(t)(t.ticks), t }
  })
  const guided = t.lesson !== undefined && [0, 1, 3, 4, 5, 6].includes(t.lesson)
  const [phase, state] = useState(guided ? 'Steer' : 'Ready'),
    [alpha, paint] = useState(0),
    [count, setCount] = useState(3)
  const { audio } = controls
  const save = useCallback(() => {
    if (c.mode === 'Classic') saveClassic(prefix, g.gameOver ? null : t)
  }, [c, g, prefix, t])
  useEffect(() => {
    start()
    if (c.mode === 'Classic') save()
    return () => {
      if (g.tickCount && !g.gameOver) save()
    }
  }, [g, start, save, c.mode])
  useEffect(() => {
    function hide() {
      if (document.hidden) {
        save()
        state((v) => (v === 'Finished' ? v : 'Paused'))
      }
    }
    function key(e: KeyboardEvent) {
      if (!e.repeat && (e.code === 'KeyP' || e.code === 'Escape'))
        state((v) =>
          v === 'Paused' ? (guided && !t.ticks ? 'Steer' : 'Ready') : v === 'Finished' ? v : 'Paused',
        )
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('keydown', key)
    }
  }, [save, guided, t])
  useEffect(() => {
    audio.pause(phase !== 'Go')
    if (phase === 'Ready') {
      let n = 3
      setCount(n)
      audio.play('count')
      const timer = setInterval(() => {
        if (!--n) {
          clearInterval(timer)
          state('Go')
        } else {
          setCount(n)
          audio.play('count')
        }
      }, 650)
      return () => clearInterval(timer)
    }
    if (phase === 'Paused') {
      save()
      return
    }
    if (phase !== 'Go') return
    let last = performance.now(),
      balance = 0,
      frame = 0
    function step(now: number) {
      balance += Math.min(250, Math.max(0, now - last)) * 0.06
      last = now
      while (balance >= 1) {
        balance--
        g.update(1 / 60, {})
        t.ticks = g.tickCount
        if (t.ticks % 300 === 0) save()
        const lesson = lessonState(g, t)
        if (g.gameOver || lesson) {
          state('Finished')
          end(!lesson || lesson === 'Lesson complete')
          save()
          const result = {
            mode: c.mode,
            id: c.id,
            day: c.day,
            tape: t,
            score: g.score,
            apples: g.orbsEaten,
            length: g.snake.length,
            gold: g.bonusEaten,
            speed: 60 / g.stepIntervalTicks,
            cause: lesson || g.endCause || 'Finished',
          }
          saveSnake(prefix, result)
          audio.play(g.endCause === 'wall' || g.endCause === 'body' ? g.endCause : 'win')
          finish(result)
          return
        }
      }
      paint(balance)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      audio.pause(true)
    }
  }, [audio, phase, c, t, g, prefix, end, finish, save])
  const turn = useCallback(
    (dir: SnakeDirection) => {
      if ((phase === 'Go' || phase === 'Steer') && g.queueTurn(dir)) {
        t.events.push({ dir, tick: g.tickCount })
        if (phase === 'Steer') state('Go')
      }
    },
    [phase, g, t],
  )
  return (
    <div className="ns-live">
      {t.lesson !== undefined && (
        <div className="ns-hint">
          {phase === 'Steer' ? 'Steer to start · ' : ''}
          {lessons[t.lesson][1]}
        </div>
      )}
      <Arena
        game={g}
        controls={controls}
        turn={turn}
        alpha={alpha}
        blocked={phase !== 'Go' && phase !== 'Steer'}
        extra={
          <div className="ns-actions">
            <button onClick={() => state('Paused')}>Pause</button>
            <button onClick={restart}>{c.mode === 'Daily' ? 'Retry unranked' : 'Restart'}</button>
          </div>
        }
      >
        {phase === 'Ready' && <strong className="ns-count">{count}</strong>}
      </Arena>
      {phase === 'Paused' && (
        <div className="ns-overlay">
          <section className="ns-card">
            <small>
              {c.mode} · {g.score} points
            </small>
            <h2>Paused</h2>
            <Options controls={controls} />
            <div className="ns-actions">
              <button onClick={() => state(guided && !t.ticks ? 'Steer' : 'Ready')}>Resume</button>
              <button onClick={restart}>{c.mode === 'Daily' ? 'Retry unranked' : 'Restart'}</button>
              <button onClick={menu}>{c.mode === 'Classic' ? 'Save and exit' : 'Practice menu'}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
export default function SnakePractice({
  identity,
  exit,
  invite,
}: {
  identity: string
  exit: () => void
  invite?: () => void
}) {
  const prefix = progressPrefix(identity)
  const [session, set] = useState<Session>(),
    [result, done] = useState<RecordRun>(),
    [page, open] = useState(''),
    [step, speed] = useState(12),
    [safe, protect] = useState(false)
  const controls = useTemple()
  const book = snakeBook(prefix),
    resume = classic(prefix),
    day = utcDay(),
    badges = snakeBadges(book)
  const [finish] = useState(() => (r: RecordRun) => done(r))
  function menu() {
    open('')
    set(undefined)
    done(undefined)
  }
  function begin(mode: string, lesson?: number, seed = Math.floor(Math.random() * 4294967296), saved?: Tape) {
    controls.audio.unlock()
    let official: number | undefined
    if (mode === 'Daily') {
      const d = utcDay()
      if (claim(prefix, d)) official = d
      else mode = 'Daily retry'
      seed = templeSeed(d)
    }
    const durationSec =
      mode.startsWith('Classic') || (mode === 'Training' && lesson === undefined)
        ? 0
        : mode.startsWith('Sprint')
          ? 60
          : 120
    const fixedStep =
      lesson === 7
        ? 4
        : lesson === 8
          ? undefined
          : mode === 'Training'
            ? step || undefined
            : mode === 'Tutorial'
              ? 14
              : undefined

    set({
      mode,
      day: official,
      best: book.best[mode] ?? 0,
      id: crypto.randomUUID(),
      tape: saved ?? {
        seed,
        durationSec,
        lesson,
        fixedStep,
        invincible: mode === 'Training' && safe && lesson === undefined,
        ticks: 0,
        events: [],
      },
    })
    done(undefined)
    open('')
  }
  const retry = () => {
    if (session)
      begin(
        ['Blitz', 'Sprint', 'Daily'].includes(session.mode) ? session.mode + ' retry' : session.mode,
        session.tape.lesson,
        session.tape.seed,
      )
  }
  const used = Object.hasOwn(book.days, day)
  const active = session && !result
  const lesson = session?.tape.lesson
  return (
    <div className="ac-game-shell ns" data-practice="neon-snake">
      <div className="ac-game-shell__header">
        <strong>Neon Snake · {session?.mode ?? (page || 'Practice')}</strong>
        <button onClick={session || page || result ? menu : exit}>
          {session || page || result ? 'Practice menu' : 'Exit'}
        </button>
      </div>
      {active ? (
        <Play
          key={session.id}
          config={session}
          menu={menu}
          prefix={prefix}
          finish={finish}
          restart={retry}
          controls={controls}
        />
      ) : (
        <div className="ns-lobby">
          <section className="ns-card">
            {result ? (
              <>
                <small>
                  {result.mode} · {result.cause === 'Lesson complete' ? result.cause : 'Run review'}
                </small>
                <h2>{result.score.toLocaleString('en-US')} points</h2>
                {session && ['Blitz', 'Daily', 'Sprint', 'Classic'].includes(session.mode) && (
                  <p>
                    {result.score > session.best ? 'New personal best · ' : ''}Previous best {session.best}
                  </p>
                )}
                {session && (
                  <div className="ns-actions">
                    {lesson !== undefined && lesson < 8 && result.cause === 'Lesson complete' && (
                      <button onClick={() => begin(session.mode, lesson + 1)}>Next lesson</button>
                    )}
                    <button
                      onClick={() =>
                        session.mode.startsWith('Daily')
                          ? retry()
                          : begin(session.mode.replace(' retry', ''), lesson)
                      }
                    >
                      Play again
                    </button>
                    {!session.mode.startsWith('Daily') && (
                      <button
                        onClick={() =>
                          begin(
                            session.mode === 'Classic'
                              ? 'Classic retry'
                              : session.mode === 'Blitz' || session.mode === 'Sprint'
                                ? session.mode + ' retry'
                                : session.mode,
                            lesson,
                            session.tape.seed,
                          )
                        }
                      >
                        Retry same seed
                      </button>
                    )}
                    {invite && <button onClick={invite}>Challenge a friend</button>}
                  </div>
                )}
                {session && ['Blitz', 'Daily', 'Sprint', 'Classic'].includes(session.mode) && (
                  <ProgressReceipt gameId="neon-snake" />
                )}
                <Report r={result} />
              </>
            ) : page === 'Tutorial' || page === 'Training' ? (
              <>
                <small>Practice · No records</small>
                <h2>{page}</h2>
                {page === 'Training' && (
                  <>
                    <label>
                      Speed{' '}
                      <select value={step} onChange={(e) => speed(+e.target.value)}>
                        {[0, 15, 12, 9, 6, 4].map((v) => (
                          <option key={v} value={v}>
                            {v ? (60 / v).toFixed(1) + ' cells/s' : 'Progressive'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="ns-actions">
                      <label>
                        <input type="checkbox" checked={safe} onChange={(e) => protect(e.target.checked)} />{' '}
                        Invulnerable in free play
                      </label>
                      <button onClick={() => begin(page)}>Free play</button>
                    </div>
                  </>
                )}
                <div className="ns-grid">
                  {lessons.map(([name, copy], i) => (
                    <button key={name} onClick={() => begin(page, i)}>
                      <small>{i + 1}</small>
                      <b>{name}</b>
                      <span>{copy}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="ns-hero">
                  <small>Neon Temple</small>
                  <h1>Neon Snake</h1>
                  <p>Collect red apples. Chase gold. Stay alive.</p>
                </div>
                {resume && (
                  <button onClick={() => begin('Classic', undefined, resume.seed, resume)}>
                    Resume Classic · {seconds(resume.ticks)}
                  </button>
                )}
                <div className="ns-grid">
                  {modes.map(([name, time, copy]) => (
                    <button
                      key={name}
                      onClick={() => (name === 'Tutorial' || name === 'Training' ? open(name) : begin(name))}
                    >
                      <small>{time}</small>
                      <b>{name === 'Daily' && used ? 'Daily retry' : name}</b>
                      <span>{name === 'Daily' && used ? 'Unranked' : copy}</span>
                    </button>
                  ))}
                </div>
                <details>
                  <summary>Controls & settings</summary>
                  <p>
                    Use arrows, WASD, swipe or the pad. Queue two turns, avoid walls and your body. P pauses.
                    Red apples add 100 points and one segment. Every fifth speeds you up until the limit and
                    unlocks gold for six seconds. Gold adds 300 points. In a duel, routes affect future apple
                    positions. Highest score wins.
                  </p>
                  <Options controls={controls} />
                </details>
                <details>
                  <summary>Records & replays</summary>
                  <p>
                    Best scores ·{' '}
                    {Object.entries(book.best)
                      .map(([k, v]) => k + ' ' + v)
                      .join(' · ') || 'No runs yet'}
                  </p>
                  <p>
                    Longest {book.length} · Red {book.apples} · Gold {book.gold} · Survival{' '}
                    {seconds(book.ticks)} · Fastest {book.speed.toFixed(1)} cells/s · Blitz finishes{' '}
                    {book.complete} · Duels {book.wins} wins / {book.losses} losses
                  </p>
                  <div className="ns-actions">
                    {book.history.map((r, i) => (
                      <button key={r.id} onClick={() => done(r)}>
                        #{i + 1} {r.mode} · {r.score}
                      </button>
                    ))}
                  </div>
                  {Object.entries(book.days)
                    .reverse()
                    .map(([d, n]) => (
                      <p key={d}>
                        {new Date(+d * 86400000).toISOString().slice(0, 10)} ·{' '}
                        {n < 0 ? 'Attempt used' : n + ' points'}
                      </p>
                    ))}
                </details>
                <details>
                  <summary>Achievements · {badges.filter((b) => b.value >= b.target).length}/15</summary>
                  {badges.map((b) => (
                    <p key={b.id}>
                      <b>
                        {b.value >= b.target ? '✓ ' : ''}
                        {b.title}
                      </b>{' '}
                      · {b.description} · {Math.min(b.value, b.target)}/{b.target}
                    </p>
                  ))}
                </details>
                <p>Records are saved in this browser. Starting a new Classic replaces its save.</p>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BoltIcon, CheckIcon, ChevronRightIcon, PlayIcon, TrophyIcon } from '../components/icons'
import { recordFinish } from '../lib/playerProgress'
import { suggestColumn } from './connectAI'
import { ConnectReview } from './ConnectReview'
import { otherConnectSide, type ConnectSide } from './connectSearch'
import { ConnectTable } from './ConnectTable'
import {
  connectDrop, connectGroups, connectPuzzleChoices, connectPuzzleReply, connectPuzzles, connectStreak,
  dailyConnectPuzzle, explainConnectPuzzle, formatConnectColumns, utcConnectDay, winningConnectColumns,
  type ConnectPuzzle,
} from './connectTraining'
import { usePracticeActivity } from './usePracticeActivity'
import './connect-practice.css'

type Props = { identity: string; exit: () => void; invite?: () => void }
type Setup = { level: number; side: ConnectSide | 'random'; seconds: number; increment: number; hints: boolean; undo: boolean }
type Match = Omit<Setup, 'side'> & { kind: 'bot' | 'local'; side: ConnectSide; id: number }
type Puzzle = { kind: 'puzzle'; id: number; puzzle: ConnectPuzzle; day?: number; attempt: number }
type Round = Match | Puzzle
type Outcome = 'win' | 'loss' | 'draw'
type Result = { winner: ConnectSide | null; reason: string; winning?: number[] }
type PuzzleRecord = { attempts: number; solved: boolean; firstTry: boolean; bestMs: number; assisted: boolean }
type Book = Record<Outcome, number> & { local: number; puzzles: Record<string, PuzzleRecord>; days: number[]; badges: Badge[] }

const labels = {
  first: 'First bot win', vertical: 'Vertical four', horizontal: 'Horizontal four', diagonal: 'Diagonal four',
  seven: 'Win in seven drops', double: 'Double threat', escape: 'Escape a forced loss', defense: 'Solve ten Block puzzles',
  puzzles25: 'Solve 25 puzzles', puzzles50: 'Solve all 50 puzzles', grandmaster: 'Beat Grandmaster', week: 'Seven-day daily streak',
} as const
type Badge = keyof typeof labels
const defaultRecord: PuzzleRecord = { attempts: 0, solved: false, firstTry: false, bestMs: 0, assisted: false }
const defaultSetup: Setup = { level: 2, side: 1, seconds: 0, increment: 0, hints: true, undo: true }
const levels = ['Rookie', 'Student', 'Challenger', 'Master', 'Grandmaster']
const sides = { 1: 'Red', 2: 'Gold' }
const controls = [0, 30, 60, 180, 300]
const increments = [0, 1, 2, 5]
const gameId = 'connect-4'
const puzzleIds = new Set(connectPuzzles.map(puzzle => puzzle.id))
const storageFallback = new Map<string, string>()
const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n > 0 ? n : 0

function store(key: string, value: object) {
  const encoded = JSON.stringify(value)
  try {
    localStorage.setItem(key, encoded)
    storageFallback.delete(key)
  } catch {
    storageFallback.set(key, encoded)
  }
}

function load<T>(key: string): Partial<T> {
  try {
    return JSON.parse(storageFallback.get(key) ?? localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function readSetup(key: string): Setup {
  const data = load<Setup>(key)
  return {
    level: count(data.level) <= levels.length ? count(data.level) || defaultSetup.level : defaultSetup.level,
    side: data.side === 1 || data.side === 2 || data.side === 'random' ? data.side : defaultSetup.side,
    seconds: controls.includes(data.seconds ?? -1) ? data.seconds ?? 0 : 0,
    increment: increments.includes(data.increment ?? -1) ? data.increment ?? 0 : 0,
    hints: data.hints !== false, undo: data.undo !== false,
  }
}

function readBook(key: string): Book {
  const raw = load<Book>(key)
  const puzzles: Book['puzzles'] = {}
  for (const [id, row] of Object.entries(raw.puzzles ?? {})) {
    if (!puzzleIds.has(id) || !row || !count(row.attempts)) continue
    puzzles[id] = {
      attempts: count(row.attempts), solved: row.solved === true, firstTry: row.firstTry === true,
      bestMs: count(row.bestMs), assisted: row.assisted === true,
    }
  }
  return {
    win: count(raw.win), draw: count(raw.draw), loss: count(raw.loss), local: count(raw.local),
    puzzles,
    days: Array.isArray(raw.days) ? [...new Set(raw.days.filter(day => count(day) && day <= utcConnectDay()))] : [],
    badges: Array.isArray(raw.badges) ? [...new Set(raw.badges.filter(badge => Object.hasOwn(labels, badge)))] : [],
  }
}

export default function ConnectPractice(props: Props) {
  return <PracticeRoom key={props.identity} {...props} />
}

function PracticeRoom({ identity, exit, invite }: Props) {
  const bookKey = identity + ':connect-4:practice-book:v1'
  const setupKey = identity + ':connect-4:practice-setup:v1'
  const [book, setBook] = useState(() => readBook(bookKey))
  const [setup, setSetup] = useState(() => readSetup(setupKey))
  const [round, setRound] = useState<Round>()
  const [day, setDay] = useState(utcConnectDay)
  const sequence = useRef(0)
  const workspace = useRef<HTMLDivElement>(null)
  const { start, end } = usePracticeActivity(gameId)

  useEffect(() => {
    workspace.current?.scrollTo({ top: 0 })
  }, [round?.id])
  useEffect(() => {
    const update = () => setDay(utcConnectDay())
    const sync = (event: StorageEvent) => {
      if (event.key === bookKey || event.key === null) setBook(readBook(bookKey))
      if (event.key === setupKey || event.key === null) setSetup(readSetup(setupKey))
    }
    window.addEventListener('focus', update)
    window.addEventListener('storage', sync)
    const timer = window.setInterval(update, 15_000)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('storage', sync)
      window.clearInterval(timer)
    }
  }, [bookKey, setupKey])

  const updateBook = useCallback((update: (previous: Book) => Book) => {
    const next = update(readBook(bookKey))
    store(bookKey, next)
    setBook(next)
  }, [bookKey])

  function updateSetup(next: Setup) {
    store(setupKey, next)
    setSetup(next)
  }

  function begin(next: Omit<Match, 'id'>) {
    end(false)
    start()
    setRound({ ...next, id: ++sequence.current })
  }

  function beginPuzzle(puzzle: ConnectPuzzle, day?: number) {
    const attempt = (readBook(bookKey).puzzles[puzzle.id]?.attempts ?? 0) + 1
    updateBook(previous => ({
      ...previous, puzzles: { ...previous.puzzles, [puzzle.id]: { ...(previous.puzzles[puzzle.id] ?? defaultRecord), attempts: attempt } },
    }))
    end(false)
    start()
    setRound({ kind: 'puzzle', id: ++sequence.current, attempt, puzzle, day })
  }

  function menu() {
    end(false)
    setDay(utcConnectDay())
    setRound(undefined)
  }

  const finishMatch = useCallback((config: Match, result: Result, state: MatchState) => {
    updateBook(previous => {
      if (config.kind === 'local') return { ...previous, local: previous.local + 1 }
      const outcome = !result.winner ? 'draw' : result.winner === config.side ? 'win' : 'loss'
      const badges = new Set(previous.badges)
      if (state.fork) badges.add('double')
      if (outcome === 'win') {
        badges.add('first')
        if (config.level === 5) badges.add('grandmaster')
        if (result.winning) {
          const step = result.winning[1] - result.winning[0]
          badges.add(step === 7 ? 'vertical' : step === 1 ? 'horizontal' : 'diagonal')
          if (state.moves.length === 7) badges.add('seven')
        }
      }
      return { ...previous, [outcome]: previous[outcome] + 1, badges: [...badges] }
    })
    end(true)
    recordFinish(identity, gameId)
  }, [end, identity, updateBook])

  function finishPuzzle(current: Puzzle, elapsedMs: number, assisted: boolean, missed: boolean) {
    updateBook(previous => {
      const row = previous.puzzles[current.puzzle.id] ?? defaultRecord
      const puzzles = { ...previous.puzzles, [current.puzzle.id]: {
        ...row, solved: true, assisted: row.assisted || assisted,
        bestMs: assisted ? row.bestMs : Math.min(row.bestMs || elapsedMs, elapsedMs),
        firstTry: row.firstTry || (current.attempt === 1 && !missed && !assisted),
      } }
      const days = current.day === undefined ? previous.days : [...new Set([...previous.days, current.day])]
      const solved = Object.values(puzzles).filter(record => record.solved).length
      const badges = new Set(previous.badges)
      if (connectPuzzles.filter(puzzle => puzzle.kind === 'block' && puzzles[puzzle.id]?.solved).length >= 10) badges.add('defense')
      if (current.puzzle.kind === 'escape') badges.add('escape')
      if (current.puzzle.kind === 'double') badges.add('double')
      if (solved >= 25) badges.add('puzzles25')
      if (solved === connectPuzzles.length) badges.add('puzzles50')
      if (connectStreak(days, current.day ?? utcConnectDay()) >= 7) badges.add('week')
      return { ...previous, puzzles, days, badges: [...badges] }
    })
    end(true)
    recordFinish(identity, gameId)
  }

  return (
    <section className="ac-game-shell c4p-shell" data-practice={gameId} aria-label="Connect 4 practice">
      <header className="ac-game-shell__header c4p-header">
        <strong>Connect 4 practice</strong>
        <button className="ac-btn ac-btn--ghost" onClick={round ? menu : exit}>
          {round ? 'Practice menu' : 'Back to Connect 4'}
        </button>
      </header>
      <div className="c4p-workspace" ref={workspace}>
        {round?.kind === 'puzzle' ? (
          <PuzzleGame key={round.id} round={round} again={() => beginPuzzle(round.puzzle, round.day)}
            next={round.day === undefined ? () => beginPuzzle(connectPuzzles[(connectPuzzles.indexOf(round.puzzle) + 1) % connectPuzzles.length]) : undefined}
            finish={(elapsed, assisted, missed) => finishPuzzle(round, elapsed, assisted, missed)} />
        ) : round ? (
          <MatchGame key={round.id} config={round} restart={reverse => begin({
            ...round, side: reverse ? otherConnectSide(round.side) : round.side,
          })} finish={finishMatch} menu={menu} />
        ) : (
          <PracticeMenu book={book} setup={setup} setSetup={updateSetup} day={day} invite={invite}
            beginMatch={kind => begin({ ...setup, kind, side: setup.side === 'random' ? Math.random() < .5 ? 1 : 2 : setup.side })}
            beginPuzzle={beginPuzzle} />
        )}
      </div>
    </section>
  )
}

function PracticeMenu({ book, setup, setSetup, beginMatch, beginPuzzle, day, invite }: {
  book: Book; setup: Setup; setSetup: (setup: Setup) => void; day: number; invite?: () => void
  beginMatch: (kind: Match['kind']) => void; beginPuzzle: (puzzle: ConnectPuzzle, day?: number) => void
}) {
  const daily = dailyConnectPuzzle(day)
  const dailySolved = book.days.includes(day)
  const records = Object.values(book.puzzles)
  const fastest = Math.min(...records.filter(record => record.bestMs).map(record => record.bestMs))
  const solved = records.filter(record => record.solved).length

  return (
    <div className="c4p-menu">
      <div className="c4p-title">
        <div><h1>Connect 4</h1><p>Play the bot, share a board, or practice tactics.</p></div>
        {invite && <button className="ac-btn ac-btn--ghost" onClick={invite}>Challenge a friend</button>}
      </div>
      <div className="c4p-menu-grid">
        <section className="c4p-panel" aria-labelledby="c4p-match-heading">
          <h2 id="c4p-match-heading">New match</h2>
          <fieldset>
            <legend>Bot difficulty</legend>
            <div className="c4p-choices c4p-levels">
              {levels.map((level, index) => (
                <Choice key={level} name="connect-level" checked={setup.level === index + 1} select={() => setSetup({ ...setup, level: index + 1 })}>{level}</Choice>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Your color / Player 1 color</legend>
            <div className="c4p-choices">
              {([1, 2, 'random'] as const).map(side => (
                <Choice key={side} name="connect-side" checked={setup.side === side} select={() => setSetup({ ...setup, side })}>
                  {side !== 'random' && <i className={'c4p-disc c4p-disc--' + side} aria-hidden="true" />}
                  {side === 'random' ? 'Random' : sides[side]}
                </Choice>
              ))}
            </div>
          </fieldset>
          <div className="c4p-clocks">
            <label>Time per side<select value={setup.seconds} onChange={event => setSetup({ ...setup, seconds: Number(event.target.value) })}>
              {controls.map(seconds => <option key={seconds} value={seconds}>{seconds ? seconds + ' s' : 'Untimed'}</option>)}
            </select></label>
            <label>Increment per move<select value={setup.seconds ? setup.increment : 0} disabled={!setup.seconds}
              onChange={event => setSetup({ ...setup, increment: Number(event.target.value) })}>
              {increments.map(seconds => <option key={seconds} value={seconds}>{seconds ? '+' + seconds + ' s' : 'None'}</option>)}
            </select></label>
          </div>
          <div className="c4p-toggles">
            <label><input type="checkbox" checked={setup.hints} onChange={event => setSetup({ ...setup, hints: event.target.checked })} /> Allow hints</label>
            <label><input type="checkbox" checked={setup.undo} onChange={event => setSetup({ ...setup, undo: event.target.checked })} /> Allow undo</label>
          </div>
          <div className="c4p-actions">
            <button type="button" className="ac-btn ac-btn--primary" onClick={() => beginMatch('bot')}><PlayIcon size={16} /> Play the bot</button>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={() => beginMatch('local')}>Play side by side</button>
          </div>
        </section>
        <section className="c4p-panel c4p-training" aria-labelledby="c4p-puzzle-heading">
          <h2 id="c4p-puzzle-heading">Puzzles</h2>
          <button type="button" className="c4p-row c4p-daily" onClick={() => {
            const today = utcConnectDay()
            beginPuzzle(dailyConnectPuzzle(today), today)
          }}>
            <BoltIcon size={20} />
            <span><strong>Daily challenge</strong><small>{daily.title} · {dailySolved ? 'Solved' : 'Resets at 00:00 UTC'}</small></span>
            {dailySolved ? <CheckIcon size={18} /> : <ChevronRightIcon size={18} />}
          </button>
          {(Object.keys(connectGroups) as ConnectPuzzle['kind'][]).map(kind => {
            const group = connectPuzzles.filter(puzzle => puzzle.kind === kind)
            const completed = group.filter(puzzle => book.puzzles[puzzle.id]?.solved).length
            return (
              <details key={kind}>
                <summary>{connectGroups[kind].title}<span>{completed}/{group.length}</span></summary>
                <ul>{group.map(puzzle => {
                  const record = book.puzzles[puzzle.id]
                  const details = [
                    record?.firstTry && 'First try', record?.bestMs && (record.bestMs / 1000).toFixed(1) + ' s unaided',
                    record?.assisted && 'Solved with help',
                  ].filter(Boolean).join(' · ')
                  return (
                    <li key={puzzle.id}>
                      <button type="button" className="c4p-row" onClick={() => beginPuzzle(puzzle)}>
                        <span><strong>{puzzle.title}</strong><small>{details || connectGroups[kind].objective}</small></span>
                        {record?.solved ? <CheckIcon size={16} /> : <ChevronRightIcon size={16} />}
                      </button>
                    </li>
                  )
                })}</ul>
              </details>
            )
          })}
        </section>
      </div>
      <section className="c4p-panel c4p-progress" aria-labelledby="c4p-progress-heading">
        <h2 id="c4p-progress-heading"><TrophyIcon size={20} /> Your progress</h2>
        <dl>
          <div><dt>Bot wins / draws / losses</dt><dd>{book.win} / {book.draw} / {book.loss}</dd></div>
          <div><dt>Side-by-side matches</dt><dd>{book.local}</dd></div>
          <div><dt>Puzzles solved</dt><dd>{solved} / {connectPuzzles.length}</dd></div>
          <div><dt>First-try solves</dt><dd>{records.filter(record => record.firstTry).length}</dd></div>
          <div><dt>Best unaided solve</dt><dd>{Number.isFinite(fastest) ? (fastest / 1000).toFixed(1) + ' s' : '—'}</dd></div>
          <div><dt>Daily streak</dt><dd>{connectStreak(book.days, day)} days</dd></div>
        </dl>
        <details>
          <summary>Achievements<span>{book.badges.length}/{Object.keys(labels).length}</span></summary>
          <ul>{Object.entries(labels).map(([badge, label]) => (
            <li key={badge}>{label}<span>{book.badges.includes(badge as Badge) ? 'Unlocked' : 'Locked'}</span></li>
          ))}</ul>
        </details>
      </section>
    </div>
  )
}

function Choice({ checked, select, name, children }: {
  checked: boolean; select: () => void; name: string; children: ReactNode
}) {
  return <label className="c4p-choice"><input type="radio" checked={checked} onChange={select} name={name} /><span>{children}</span></label>
}

type Bank = Record<ConnectSide, number>
type Position = {
  board: number[]; bank: Bank; side: ConnectSide; last: number | null
  moves: number[]; times: number[]; fork: boolean
}
type MatchState = Position & {
  since: number | null; elapsed: number; history: Position[]; result?: Result
}

function turnElapsed(state: MatchState, now: number): number {
  return state.elapsed + (state.since === null ? 0 : Math.max(0, now - state.since))
}

function snapshot(state: MatchState): Position {
  const { board, bank, side, last, moves, times, fork } = state
  return { board, bank, side, last, moves, times, fork }
}

function MatchGame({ config, restart, finish, menu }: {
  config: Match; restart: (reverse: boolean) => void
  finish: (config: Match, result: Result, state: MatchState) => void; menu: () => void
}) {
  const { side: human, kind, seconds, increment, level } = config
  const local = kind === 'local'
  const [state, setState] = useState<MatchState>(() => ({
    board: Array<number>(42).fill(0), side: 1, bank: { 1: seconds * 1000, 2: seconds * 1000 },
    since: performance.now(), elapsed: 0, moves: [], times: [], last: null, history: [],
    fork: false,
  }))
  const current = useRef(state)
  const [now, setNow] = useState(() => performance.now())
  const [hint, setHint] = useState<number>()
  const [hintPending, setHintPending] = useState(false)
  const [review, setReview] = useState(false)
  const hintJob = useRef<AbortController | null>(null)
  const paused = state.since === null
  const result = state.result
  const humanTurn = local || state.side === human
  const player1 = local ? 'Player 1' : 'You'
  const player2 = local ? 'Player 2' : levels[level - 1] + ' bot'
  const red = human === 1 ? player1 : player2
  const gold = human === 2 ? player1 : player2
  const timeControl = seconds ? seconds + ' s + ' + increment + ' s' : 'Untimed'

  const save = useCallback((next: MatchState) => {
    current.current = next
    setState(next)
  }, [])
  const clearHint = useCallback(() => {
    hintJob.current?.abort()
    hintJob.current = null
    setHintPending(false)
    setHint(undefined)
  }, [])
  useEffect(() => () => hintJob.current?.abort(), [])

  const settle = useCallback((next: MatchState, result: Result) => {
    if (current.current.result) return
    clearHint()
    const done = { ...next, result, since: null, elapsed: 0 }
    save(done)
    finish(config, result, done)
  }, [clearHint, config, finish, save])

  const timedOut = useCallback((live: MatchState, at: number) => {
    if (!seconds || turnElapsed(live, at) < live.bank[live.side]) return false
    settle({ ...live, bank: { ...live.bank, [live.side]: 0 } }, {
      winner: otherConnectSide(live.side), reason: sides[live.side] + ' ran out of time',
    })
    return true
  }, [seconds, settle])

  const play = useCallback((col: number, expected: readonly number[]) => {
    const live = current.current
    if (live.board !== expected || live.since === null || live.result) return
    const now = performance.now()
    if (timedOut(live, now)) return
    const move = connectDrop(live.board, live.side, col)
    if (!move) return
    const mover = live.side
    const rival = otherConnectSide(mover)
    const elapsed = turnElapsed(live, now)
    const botPlayer = !local && mover === human
    const rivalThreats = botPlayer && !move.winning ? winningConnectColumns(move.board, rival).length : 0
    const fork = botPlayer && !rivalThreats && !move.winning && winningConnectColumns(move.board, mover).length >= 2
    const next: MatchState = {
      ...live, ...move, side: rival, since: now, elapsed: 0,
      bank: seconds ? { ...live.bank, [mover]: live.bank[mover] - elapsed + increment * 1000 } : live.bank,
      moves: [...live.moves, col], times: [...live.times, Math.round(elapsed)],
      history: [...live.history, snapshot(live)], fork: live.fork || fork,
    }
    setNow(now)
    if (move.winning) settle(next, { winner: mover, winning: move.winning, reason: sides[mover] + ' connected four' })
    else if (next.moves.length === 42) settle(next, { winner: null, reason: 'The board is full' })
    else {
      clearHint()
      save(next)
    }
  }, [clearHint, human, increment, local, save, seconds, settle, timedOut])

  useEffect(() => {
    if (paused || result || humanTurn) return
    const controller = new AbortController()
    const board = state.board
    const timer = window.setTimeout(() => {
      void suggestColumn(board, state.side, level, controller.signal)
        .then(col => { if (!controller.signal.aborted) play(col, board) })
        .catch(() => undefined)
    }, 170)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [humanTurn, level, paused, play, result, state.board, state.side])

  useEffect(() => {
    if (!seconds || paused || result) return
    const timer = window.setInterval(() => {
      const live = current.current
      if (live.since === null || live.result) return
      const now = performance.now()
      setNow(now)
      timedOut(live, now)
    }, 100)
    return () => window.clearInterval(timer)
  }, [paused, result, seconds, timedOut])

  function togglePause() {
    const live = current.current
    if (live.result) return
    const at = performance.now()
    if (timedOut(live, at)) return
    clearHint()
    setNow(at)
    save({ ...live, since: live.since === null ? at : null, elapsed: turnElapsed(live, at) })
  }

  function requestHint() {
    const live = current.current
    if (live.since === null || live.result || (!local && live.side !== human) || hintJob.current) return
    const controller = new AbortController()
    hintJob.current = controller
    setHintPending(true)
    void suggestColumn(live.board, live.side, 5, controller.signal)
      .then(column => {
        if (!controller.signal.aborted && current.current.board === live.board && column >= 0) setHint(column)
      })
      .catch(() => undefined)
      .finally(() => {
        if (hintJob.current !== controller) return
        hintJob.current = null
        setHintPending(false)
      })
  }

  const undoIndex = local ? state.history.length - 1 : state.history.findLastIndex(position => position.side === human)
  function undo() {
    const live = current.current
    const previous = live.history[undoIndex]
    if (!previous || live.result) return
    const at = performance.now()
    if (timedOut(live, at)) return
    clearHint()
    setNow(at)
    save({ ...previous, since: live.since === null ? null : at, elapsed: 0, history: live.history.slice(0, undoIndex) })
  }

  function clock(side: ConnectSide) {
    if (!seconds) return null
    return Math.max(0, state.bank[side] - (!result && side === state.side ? turnElapsed(state, now) : 0))
  }

  const rematchActions = (
    <>
      <button type="button" className="ac-btn ac-btn--primary" onClick={() => restart(false)}>Play again</button>
      <button type="button" className="ac-btn ac-btn--ghost" onClick={() => restart(true)}>Swap colors and rematch</button>
      <button type="button" className="ac-btn ac-btn--ghost" onClick={review ? () => setReview(false) : menu}>{review ? 'Final board' : 'Practice menu'}</button>
    </>
  )
  if (result && review) return (
    <ConnectReview moves={state.moves} times={state.times} red={red} gold={gold} redMs={clock(1)} goldMs={clock(2)}
      winner={result.winner} reason={result.reason} timeControl={timeControl} actions={rematchActions} />
  )
  const status = result ? result.reason : paused ? 'Paused' : !humanTurn ? player2 + ' is thinking' : sides[state.side] + ' to move'
  const resultTone = result ? result.winner === null ? 'draw' : local || result.winner === human ? 'win' : 'loss' : undefined
  return (
    <ConnectTable board={state.board} active={state.side} red={red} gold={gold} redMs={clock(1)} goldMs={clock(2)}
      status={status} last={state.last} winning={result?.winning} hint={hint} bottom={human}
      timeControl={timeControl} result={resultTone}
      onDrop={!result && !paused && humanTurn ? col => play(col, state.board) : undefined}>
      {result ? <div className="c4p-actions">
        <button type="button" className="ac-btn ac-btn--ghost" onClick={() => setReview(true)}>Review match</button>
        {rematchActions}
      </div> : <div className="c4p-actions">
        {config.hints && <button type="button" className="ac-btn ac-btn--ghost" disabled={paused || !humanTurn || hintPending || hint !== undefined}
          onClick={requestHint}>{hintPending ? 'Finding hint…' : 'Hint'}</button>}
        {config.undo && <button type="button" className="ac-btn ac-btn--ghost" disabled={undoIndex < 0} onClick={undo}>Undo</button>}
        <button type="button" className="ac-btn ac-btn--ghost" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={() => restart(false)}>Restart</button>
      </div>}
    </ConnectTable>
  )
}

function PuzzleGame({ round, again, next, finish }: {
  round: Puzzle; again: () => void; next?: () => void
  finish: (elapsed: number, assisted: boolean, missed: boolean) => void
}) {
  const { puzzle } = round
  const [board, setBoard] = useState(puzzle.board)
  const [dropCount, setDropCount] = useState(0)
  const [last, setLast] = useState<number | null>(null)
  const [winning, setWinning] = useState<number[]>()
  const [solved, setSolved] = useState(false)
  const [defending, setDefending] = useState(false)
  const [assisted, setAssisted] = useState(false)
  const [missed, setMissed] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [firstColumn, setFirstColumn] = useState<number>()
  const start = useRef(performance.now())
  const choices = defending || solved ? [] : connectPuzzleChoices(puzzle, board, dropCount)
  const rival = otherConnectSide(puzzle.side)

  useEffect(() => {
    if (!defending) return
    const timer = window.setTimeout(() => {
      const reply = connectPuzzleReply(puzzle, board)
      const move = reply === undefined ? undefined : connectDrop(board, rival, reply)
      if (move) {
        setBoard(move.board)
        setLast(move.last)
      }
      setDefending(false)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [board, defending, puzzle, rival])

  function play(col: number) {
    if (solved || defending) return
    const move = connectDrop(board, puzzle.side, col)
    if (!move) return
    if (!choices.includes(col)) {
      setMissed(true)
      setFeedback(puzzle.kind === 'endgame' ? 'That drop misses the fastest forced win. Try another column.'
        : 'That drop does not meet the objective. Try another column.')
      return
    }
    if (dropCount === 0) setFirstColumn(col)
    setBoard(move.board)
    setLast(move.last)
    setShowHelp(false)
    setFeedback('')
    setDropCount(dropCount + 1)
    if (move.winning || puzzle.kind === 'block' || puzzle.kind === 'escape') {
      if (move.winning) setWinning(move.winning)
      setSolved(true)
      finish(Math.max(1, Math.round(performance.now() - start.current)), assisted, missed)
    } else {
      setDefending(true)
    }
  }

  function showHint() {
    setAssisted(true)
    setShowHelp(true)
  }

  return (
    <div className="c4p-puzzle">
      <div className="c4p-puzzle-title">
        <h1>{round.day === undefined ? puzzle.title : 'Daily challenge'}</h1>
        <p>{connectGroups[puzzle.kind].objective}</p>
      </div>
      <ConnectTable board={board} active={defending ? rival : puzzle.side}
        red={puzzle.side === 1 ? 'You' : 'Defense'} gold={puzzle.side === 2 ? 'You' : 'Defense'} redMs={null} goldMs={null}
        status={solved ? 'Puzzle solved' : defending ? sides[rival] + ' replies' : sides[puzzle.side] + ' to move'}
        last={last} winning={winning} hint={showHelp ? choices[0] : undefined} bottom={puzzle.side}
        result={solved ? 'win' : undefined} onDrop={solved || defending ? undefined : play}>
        <div className="c4p-puzzle-info">
          <p role="status">{solved && firstColumn !== undefined
            ? explainConnectPuzzle(puzzle, firstColumn) + (assisted ? ' Solved with help.' : missed ? '' : ' Solved on the first line you tried.')
            : showHelp ? 'Try column ' + formatConnectColumns(choices) + '.'
              + (dropCount === 0 ? ' ' + explainConnectPuzzle(puzzle, choices[0]) : '')
              : feedback}</p>
          <div className="c4p-actions">
            {!solved && <button type="button" className="ac-btn ac-btn--ghost" disabled={defending || showHelp}
              onClick={showHint}>Show solution</button>}
            <button type="button" className="ac-btn ac-btn--ghost" onClick={again}>{solved ? 'Replay puzzle' : 'Restart puzzle'}</button>
            {solved && next && <button type="button" className="ac-btn ac-btn--primary" onClick={next}>Next puzzle</button>}
          </div>
        </div>
      </ConnectTable>
    </div>
  )
}

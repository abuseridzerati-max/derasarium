import {
  checkersSounds, countCheckersPieces, isKingPiece, newCheckersPosition, ownerOfPiece, stepCheckers,
  type CheckersPosition,
} from '@derasarium/games/checkers/engine'
import { useCallback, useEffect, useRef, useState } from 'react'
import { BoltIcon, CheckIcon, ChevronRightIcon, PlayIcon, TrophyIcon } from '../components/icons'
import { recordFinish } from '../lib/playerProgress'
import { analyzeCheckers } from './checkersAI'
import { checkersTurns, otherSide, type CheckersSide } from './checkersSearch'
import { CheckersReview } from './CheckersReview'
import { CheckersTable } from './CheckersTable'
import {
  checkersPuzzles, checkersStreak, dailyCheckersPuzzle, objectiveText, puzzleSolutions, utcCheckersDay,
  type CheckersPuzzle,
} from './checkersTraining'
import { usePracticeActivity } from './usePracticeActivity'
import './checkers-practice.css'

type Props = { identity: string; exit: () => void; invite?: () => void }
type Setup = { level: number; side: CheckersSide | 'random'; minutes: number; increment: number }
type BotRound = Omit<Setup, 'side'> & { kind: 'bot'; id: number; side: CheckersSide }
type PuzzleRound = { kind: 'puzzle'; id: number; puzzle: CheckersPuzzle; attempt: number; day?: number }
type Round = BotRound | PuzzleRound
type Result = { winner: CheckersSide | null; reason: string }
type Outcome = 'win' | 'loss' | 'draw'
type PuzzleRecord = { attempts: number; firstTry: boolean; bestMs: number; unaided: boolean }
type Book = Record<Outcome, number> & { puzzles: Record<string, PuzzleRecord>; days: number[]; badges: Badge[] }

const levels = ['Rookie', 'Student', 'Challenger', 'Master', 'Grandmaster']
const badgeLabels = {
  capture: 'First capture',
  crown: 'First crown',
  double: 'Double jump',
  triple: 'Triple jump',
  four: 'Four-jump chain',
  kings: 'Three kings on the board',
  perfect: 'Win without losing a piece',
  comeback: 'Win after trailing by three pieces',
  unaided: 'Solve 25 puzzles unaided',
  grandmaster: 'Beat Grandmaster unaided',
  week: 'Seven-day daily challenge streak',
}
type Badge = keyof typeof badgeLabels
const defaults: Book = { win: 0, loss: 0, draw: 0, puzzles: {}, days: [], badges: [] }
const memory = new Map<string, Book>()
const sides = { 1: 'Red', 2: 'Black' }
const gameId = 'checkers'
const puzzleIds = new Set(checkersPuzzles.map(puzzle => puzzle.id))
const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n > 0 ? n : 0
const secondsLabel = (ms: number) => (ms / 1_000).toFixed(1) + ' s'

function readBook(key: string): Book {
  const temporary = memory.get(key)
  if (temporary) return temporary
  try {
    const raw: Partial<Book> = JSON.parse(localStorage.getItem(key) ?? '{}')
    const puzzles: Book['puzzles'] = {}
    for (const [id, row] of Object.entries(raw.puzzles ?? {})) {
      if (!puzzleIds.has(id) || !row || !count(row.attempts)) continue
      puzzles[id] = {
        attempts: count(row.attempts), firstTry: row.firstTry === true,
        bestMs: count(row.bestMs), unaided: row.unaided === true,
      }
    }
    return {
      win: count(raw.win), draw: count(raw.draw), loss: count(raw.loss), puzzles,
      days: Array.isArray(raw.days) ? [...new Set(raw.days.filter(day => count(day) && day <= utcCheckersDay()))] : [],
      badges: Array.isArray(raw.badges) ? [...new Set(raw.badges.filter(badge => Object.hasOwn(badgeLabels, badge)))] : [],
    }
  } catch {
    return defaults
  }
}

export default function CheckersPractice(props: Props) {
  return <PracticeRoom key={props.identity} {...props} />
}

function PracticeRoom({ identity, exit, invite }: Props) {
  const key = identity + ':checkers:practice-book:v1'
  const [book, setBook] = useState(() => readBook(key))
  const [setup, setSetup] = useState<Setup>({ level: 2, side: 1, minutes: 0, increment: 0 })
  const [round, setRound] = useState<Round>()
  const [day, setDay] = useState(utcCheckersDay)
  const sequence = useRef(0)
  const workspace = useRef<HTMLDivElement>(null)
  const { start, end } = usePracticeActivity(gameId)

  useEffect(() => {
    workspace.current?.scrollTo({ top: 0 })
  }, [round?.id])

  useEffect(() => {
    const update = () => setDay(utcCheckersDay())
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setBook(readBook(key))
    }
    window.addEventListener('focus', update)
    window.addEventListener('storage', sync)
    const timer = window.setInterval(update, 15_000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
      window.removeEventListener('storage', sync)
    }
  }, [key])

  const updateBook = useCallback((change: (book: Book) => Book) => {
    const next = change(readBook(key))
    try {
      localStorage.setItem(key, JSON.stringify(next))
      memory.delete(key)
    } catch {
      memory.set(key, next)
    }
    setBook(next)
  }, [key])

  const unlock = useCallback((badges: Badge[]) => {
    if (!badges.length) return
    updateBook(previous => ({ ...previous, badges: [...new Set([...previous.badges, ...badges])] }))
  }, [updateBook])

  const finishBot = useCallback((outcome: Outcome, badges: Badge[]) => {
    updateBook(previous => ({
      ...previous, [outcome]: previous[outcome] + 1, badges: [...new Set([...previous.badges, ...badges])],
    }))
    end(true)
    recordFinish(identity, gameId)
  }, [end, identity, updateBook])

  function beginBot() {
    start()
    const side = setup.side === 'random' ? Math.random() < .5 ? 1 : 2 : setup.side
    setRound({ ...setup, side, id: ++sequence.current, kind: 'bot' })
  }

  function beginPuzzle(puzzle: CheckersPuzzle, challengeDay?: number) {
    start()
    const attempt = (readBook(key).puzzles[puzzle.id]?.attempts ?? 0) + 1
    updateBook(previous => ({
      ...previous,
      puzzles: {
        ...previous.puzzles,
        [puzzle.id]: { firstTry: false, bestMs: 0, unaided: false, ...previous.puzzles[puzzle.id], attempts: attempt },
      },
    }))
    setRound({ puzzle, day: challengeDay, id: ++sequence.current, kind: 'puzzle', attempt })
  }

  function finishPuzzle(current: PuzzleRound, elapsed: number, assisted: boolean) {
    updateBook(previous => {
      const row = previous.puzzles[current.puzzle.id]
      const puzzles = { ...previous.puzzles, [current.puzzle.id]: {
        ...row, bestMs: Math.min(row.bestMs || elapsed, elapsed),
        unaided: row.unaided || !assisted, firstTry: row.firstTry || (current.attempt === 1 && !assisted),
      } }
      const days = current.day === undefined ? previous.days : [...new Set([...previous.days, current.day])]
      const badges = new Set(previous.badges)
      if (Object.values(puzzles).filter(value => value.unaided).length >= 25) badges.add('unaided')
      if (checkersStreak(days, current.day ?? utcCheckersDay()) >= 7) badges.add('week')
      return { ...previous, puzzles, days, badges: [...badges] }
    })
    end(true)
    recordFinish(identity, gameId)
  }

  function menu() {
    end(false)
    setDay(utcCheckersDay())
    setRound(undefined)
  }

  return (
    <section className="ac-game-shell ckp-shell" data-practice={gameId} aria-label="Checkers practice">
      <header className="ac-game-shell__header ckp-header">
        <strong>Checkers practice</strong>
        <button className="ac-btn ac-btn--ghost" onClick={round ? menu : exit}>
          {round ? 'Practice menu' : 'Back to Checkers'}
        </button>
      </header>
      <div className="ckp-workspace" ref={workspace}>
        {round?.kind === 'bot' ? (
          <BotGame key={round.id} config={round} again={beginBot} menu={menu} invite={invite}
            onFinish={finishBot} unlock={unlock} />
        ) : round?.kind === 'puzzle' ? (
          <PuzzleGame key={round.id} round={round}
            again={() => beginPuzzle(round.puzzle, round.day)}
            next={round.day === undefined ? () => {
              const index = checkersPuzzles.indexOf(round.puzzle)
              beginPuzzle(checkersPuzzles[(index + 1) % checkersPuzzles.length])
            } : undefined}
            menu={menu} unlock={unlock} finish={(elapsed, assisted) => finishPuzzle(round, elapsed, assisted)} />
        ) : (
          <PracticeMenu book={book} setup={setup} setSetup={setSetup} beginBot={beginBot}
            beginPuzzle={beginPuzzle} day={day} invite={invite} />
        )}
      </div>
    </section>
  )
}

function PracticeMenu({ book, setup, setSetup, beginBot, beginPuzzle, day, invite }: {
  book: Book
  setup: Setup
  setSetup: (setup: Setup) => void
  beginBot: () => void
  beginPuzzle: (puzzle: CheckersPuzzle, day?: number) => void
  day: number
  invite?: () => void
}) {
  const daily = dailyCheckersPuzzle(day)
  const dailySolved = book.days.includes(day)
  const solved = Object.values(book.puzzles).filter(row => row.bestMs > 0)
  const firstTry = solved.filter(row => row.firstTry).length
  const best = Math.min(...solved.map(row => row.bestMs))
  const groups = [
    { title: 'Jump puzzles', kind: 'capture' },
    { title: 'Promotion puzzles', kind: 'crown' },
    { title: 'Endgames', kind: 'win' },
  ]
  return (
    <div className="ckp-menu">
      <div className="ckp-intro">
        <div>
          <h1>Checkers</h1>
          <p>Play the bot, practice captures and promotion, or find a forced win.</p>
          {invite && <button className="ac-btn ac-btn--ghost" onClick={invite}>Challenge a friend</button>}
        </div>
        <img src="/covers/checkers.webp" alt="" decoding="async" />
      </div>

      <div className="ckp-menu-grid">
        <section className="ckp-panel" aria-labelledby="ckp-bot-title">
          <h2 id="ckp-bot-title">Play the bot</h2>
          <fieldset>
            <legend>Difficulty</legend>
            <div className="ckp-levels">
              {levels.map((level, index) => (
                <label key={level} className="ckp-choice">
                  <input type="radio" name="checkers-level" checked={setup.level === index + 1}
                    onChange={() => setSetup({ ...setup, level: index + 1 })} />
                  <span>{level}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Play as</legend>
            <div className="ckp-colors">
              {([1, 2, 'random'] as const).map(side => (
                <label key={side} className="ckp-choice">
                  <input type="radio" name="checkers-side" checked={setup.side === side}
                    onChange={() => setSetup({ ...setup, side })} />
                  <span><i className={'ckp-disc ckp-disc--' + side} aria-hidden="true" />{side === 'random' ? 'Random' : sides[side]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="ckp-clocks">
            <label>Time per side
              <select value={setup.minutes} onChange={event => setSetup({ ...setup, minutes: Number(event.target.value) })}>
                {[0, 1, 3, 5, 10].map(minutes => (
                  <option key={minutes} value={minutes}>{minutes ? minutes + ' min' : 'Untimed'}</option>
                ))}
              </select>
            </label>
            <label>Increment per turn
              <select value={setup.minutes ? setup.increment : 0} disabled={!setup.minutes}
                onChange={event => setSetup({ ...setup, increment: Number(event.target.value) })}>
                {[0, 1, 2, 5].map(increment => (
                  <option key={increment} value={increment}>{increment ? '+' + increment + ' s' : 'None'}</option>
                ))}
              </select>
            </label>
          </div>
          <button className="ac-btn ac-btn--primary" onClick={beginBot}><PlayIcon size={18} /> Start game</button>
        </section>

        <section className="ckp-panel" aria-labelledby="ckp-training-title">
          <h2 id="ckp-training-title">Puzzles &amp; endgames</h2>
          <button className="ckp-row ckp-daily" onClick={() => {
            const today = utcCheckersDay()
            beginPuzzle(dailyCheckersPuzzle(today), today)
          }}>
            <BoltIcon size={20} />
            <span><strong>Daily challenge</strong><small>{daily.title} · {dailySolved ? 'Solved' : 'Resets at 00:00 UTC'}</small></span>
            {dailySolved ? <CheckIcon size={18} /> : <ChevronRightIcon size={18} />}
          </button>
          {groups.map(({ title, kind }) => {
            const puzzles = checkersPuzzles.filter(puzzle => puzzle.objective.kind === kind)
            const done = puzzles.filter(puzzle => book.puzzles[puzzle.id]?.bestMs).length
            return (
              <details className="ckp-list" key={kind}>
                <summary>{title}<span>{done}/{puzzles.length}</span></summary>
                <ul>
                  {puzzles.map(puzzle => (
                    <li key={puzzle.id}>
                      <button className="ckp-row" onClick={() => beginPuzzle(puzzle)}>
                        <span><strong>{puzzle.title}</strong><small>{objectiveText(puzzle.objective)}</small></span>
                        {book.puzzles[puzzle.id]?.bestMs ? <CheckIcon size={18} /> : <ChevronRightIcon size={18} />}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )
          })}
        </section>
      </div>

      <section className="ckp-panel ckp-progress" aria-labelledby="ckp-progress-title">
        <h2 id="ckp-progress-title"><TrophyIcon size={20} /> Your progress</h2>
        <dl>
          <div><dt>Bot wins / draws / losses</dt><dd>{book.win} / {book.draw} / {book.loss}</dd></div>
          <div><dt>Puzzles solved</dt><dd>{solved.length}/{checkersPuzzles.length}</dd></div>
          <div><dt>First-try solves</dt><dd>{firstTry}</dd></div>
          <div><dt>Fastest solve</dt><dd>{Number.isFinite(best) ? secondsLabel(best) : '—'}</dd></div>
          <div><dt>Daily streak</dt><dd>{checkersStreak(book.days, day)} days</dd></div>
        </dl>
        <details>
          <summary>Achievements<span>{book.badges.length}/{Object.keys(badgeLabels).length}</span></summary>
          <ul>
            {Object.entries(badgeLabels).map(([badge, label]) => (
              <li key={badge}>{label}<span>{book.badges.includes(badge as Badge) ? 'Unlocked' : 'Locked'}</span></li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  )
}

type Bank = Record<CheckersSide, number>
type Snapshot = { position: CheckersPosition; bank: Bank; deficit: number }
type BotState = Snapshot & { since: number | null; undo: Snapshot[]; assisted: boolean; result?: Result }

function copyPosition(position: CheckersPosition): CheckersPosition {
  return { ...position, board: [...position.board], paths: position.paths.map(path => [...path]), repetitions: { ...position.repetitions } }
}

function bankAt(state: BotState, at: number): Bank {
  const side = state.position.active
  return state.since === null ? state.bank : {
    ...state.bank, [side]: Math.max(0, state.bank[side] - Math.max(0, at - state.since)),
  }
}

function moveBadges(position: CheckersPosition, side: CheckersSide, captured: boolean, crowned: boolean): Badge[] {
  const badges: Badge[] = []
  if (captured) {
    badges.push('capture')
    const jumps = (position.paths.at(-1)?.length ?? 1) - 1
    if (jumps >= 2) badges.push('double')
    if (jumps >= 3) badges.push('triple')
    if (jumps >= 4) badges.push('four')
  }
  if (crowned) badges.push('crown')
  if (crowned && position.board.filter(piece => ownerOfPiece(piece) === side && isKingPiece(piece)).length >= 3) badges.push('kings')
  return badges
}

function BotGame({ config, onFinish, unlock, again, menu, invite }: {
  config: BotRound
  onFinish: (outcome: Outcome, badges: Badge[]) => void
  unlock: (badges: Badge[]) => void
  again: () => void
  menu: () => void
  invite?: () => void
}) {
  const { side, minutes, increment, level } = config
  const bot = levels[level - 1] + ' bot'
  const red = side === 1 ? 'You' : bot
  const black = side === 2 ? 'You' : bot
  const timeControl = minutes ? minutes + '+' + increment : 'Untimed'
  const [state, setState] = useState<BotState>(() => {
    const ms = minutes * 60_000
    return { position: newCheckersPosition(), bank: { 1: ms, 2: ms }, since: performance.now(), deficit: 0, undo: [], assisted: false }
  })
  const live = useRef(state)
  const queue = useRef<number[]>([])
  const [now, setNow] = useState(() => performance.now())
  const [hint, setHint] = useState<number[]>()
  const [hintPending, setHintPending] = useState(false)
  const [resign, setResign] = useState(false)
  const hintJob = useRef<AbortController | null>(null)
  const { position, result } = state
  const playerTurn = position.active === side
  const paused = state.since === null

  const save = useCallback((next: BotState) => {
    live.current = next
    setState(next)
  }, [])

  const clearHint = useCallback(() => {
    hintJob.current?.abort()
    hintJob.current = null
    setHintPending(false)
    setHint(undefined)
  }, [])

  const finish = useCallback((current: BotState, final: Result, bank: Bank) => {
    if (live.current.result) return
    clearHint()
    queue.current = []
    save({ ...current, result: final, bank, since: null })
    const outcome = final.winner === null ? 'draw' : final.winner === side ? 'win' : 'loss'
    const badges: Badge[] = []
    if (outcome === 'win' && !current.assisted && final.reason !== 'timeout') {
      const { p1, p2 } = countCheckersPieces(current.position.board)
      if ((side === 1 ? p1 : p2) === 12) badges.push('perfect')
      if (current.deficit >= 3) badges.push('comeback')
      if (level === levels.length) badges.push('grandmaster')
    }
    checkersSounds.playGameOver()
    onFinish(outcome, badges)
  }, [clearHint, level, onFinish, save, side])

  const clockAt = useCallback((current: BotState, at: number) => {
    const bank = bankAt(current, at)
    if (minutes && bank[current.position.active] === 0) {
      finish(current, { winner: otherSide(current.position.active), reason: 'timeout' }, bank)
      return undefined
    }
    return bank
  }, [finish, minutes])

  const apply = useCallback((from: number, to: number, expected: CheckersPosition) => {
    const current = live.current
    if (current.result || current.since === null || current.position !== expected) return
    const at = performance.now()
    const bank = clockAt(current, at)
    if (!bank) return
    const updated = copyPosition(expected)
    const hop = stepCheckers(updated, from, to)
    if (!hop.ok) return
    if (minutes && updated.chain === null) bank[expected.active] += increment * 1_000
    const { p1, p2 } = countCheckersPieces(updated.board)
    const deficit = Math.max(current.deficit, side === 1 ? p2 - p1 : p1 - p2)
    const undo = expected.active === side && expected.chain === null
      ? [...current.undo, { position: expected, bank: current.bank, deficit: current.deficit }]
      : current.undo
    const next = { ...current, position: updated, bank, since: at, undo, deficit }
    if (expected.active === side) unlock(moveBadges(updated, side, hop.captured, hop.crowned))
    if (hop.ended) finish(next, hop.ended, bank)
    else {
      clearHint()
      setNow(at)
      save(next)
    }
  }, [clearHint, clockAt, finish, increment, minutes, save, side, unlock])

  useEffect(() => {
    if (!minutes || paused || result) return
    const timer = window.setInterval(() => {
      const current = live.current
      if (current.since === null || current.result) return
      const at = performance.now()
      setNow(at)
      clockAt(current, at)
    }, 100)
    return () => window.clearInterval(timer)
  }, [clockAt, minutes, paused, result])

  useEffect(() => {
    if (paused || result || playerTurn) return
    const controller = new AbortController()
    const setHop = (path: number[]) => {
      if (controller.signal.aborted || live.current.position !== position || live.current.since === null) return
      if (path.length < 2) return
      queue.current = path.slice(1)
      apply(path[0], path[1], position)
    }
    const timer = window.setTimeout(() => {
      if (queue.current.length > 1) setHop(queue.current)
      else {
        void analyzeCheckers(position.board, position.active, position.chain, level, controller.signal).then(setHop, () => {
          if (controller.signal.aborted) return
          setHop(checkersTurns(position.board, position.active, position.chain)[0]?.path ?? [])
        })
      }
    }, 180)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [apply, level, paused, playerTurn, position, result])

  useEffect(() => () => hintJob.current?.abort(), [])

  function togglePause() {
    const current = live.current
    if (current.result) return
    const at = performance.now()
    const bank = clockAt(current, at)
    if (!bank) return
    clearHint()
    setNow(at)
    save({ ...current, since: current.since === null ? at : null, bank })
  }

  function takeBack() {
    const current = live.current
    const last = current.undo.at(-1)
    if (!last || current.result) return
    const at = performance.now()
    if (!clockAt(current, at)) return
    clearHint()
    queue.current = []
    setNow(at)
    save({ ...current, ...last, assisted: true, undo: current.undo.slice(0, -1), since: paused ? null : at })
  }

  function requestHint() {
    if (hintJob.current || paused || !playerTurn || result) return
    const controller = new AbortController()
    hintJob.current = controller
    setHintPending(true)
    void analyzeCheckers(position.board, side, position.chain, levels.length, controller.signal).then(path => {
      if (controller.signal.aborted || live.current.position !== position || path.length < 2) return
      save({ ...live.current, assisted: true })
      setHint(path)
    }, () => {
      if (!controller.signal.aborted) {
        const path = checkersTurns(position.board, side, position.chain)[0]?.path
        if (path) {
          save({ ...live.current, assisted: true })
          setHint(path)
        }
      }
    }).finally(() => {
      if (hintJob.current !== controller) return
      hintJob.current = null
      setHintPending(false)
    })
  }

  const bank = bankAt(state, now)
  const redMs = minutes ? bank[1] : null
  const blackMs = minutes ? bank[2] : null

  if (result) {
    return <CheckersReview paths={position.paths} red={red} black={black} timeControl={timeControl}
      winner={result.winner} reason={result.reason} redMs={redMs} blackMs={blackMs}
      actions={<div className="ckp-actions">
        <button className="ac-btn ac-btn--primary" onClick={again}>Play again</button>
        <button className="ac-btn ac-btn--ghost" onClick={menu}>Practice menu</button>
        {invite && <button className="ac-btn ac-btn--ghost" onClick={invite}>Challenge a friend</button>}
      </div>} />
  }

  return (
    <CheckersTable board={position.board} active={position.active} chain={position.chain} paths={position.paths}
      side={side} red={red} black={black} redMs={redMs} blackMs={blackMs} timeControl={timeControl} hint={hint}
      onMove={(from, to) => { if (playerTurn && !resign) apply(from, to, position) }}
      disabled={paused || !playerTurn || resign}
      status={paused ? 'Paused' : hintPending ? 'Finding a hint…' : playerTurn
        ? position.chain === null ? 'Your turn' : 'Continue the jump'
        : bot + ' is thinking…'}
      actions={<div className="ckp-actions">
        {resign ? <>
          <button className="ac-btn ac-btn--ghost" onClick={() => setResign(false)}>Keep playing</button>
          <button className="ac-btn ac-btn--ghost ckp-danger" onClick={() => {
            const current = live.current
            const remaining = clockAt(current, performance.now())
            if (remaining) finish(current, { winner: otherSide(side), reason: 'resignation' }, remaining)
          }}>Confirm resignation</button>
        </> : <>
          <button className="ac-btn ac-btn--ghost" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
          <button className="ac-btn ac-btn--ghost" onClick={requestHint}
            disabled={paused || !playerTurn || hintPending || Boolean(hint)}>Hint</button>
          <button className="ac-btn ac-btn--ghost" onClick={takeBack} disabled={!state.undo.length}>Takeback</button>
          <button className="ac-btn ac-btn--ghost" onClick={() => setResign(true)}>Resign</button>
        </>}
      </div>} />
  )
}

function PuzzleGame({ round, again, next, finish, menu, unlock }: {
  round: PuzzleRound
  again: () => void
  next?: () => void
  unlock: (badges: Badge[]) => void
  finish: (elapsed: number, assisted: boolean) => void
  menu: () => void
}) {
  const { puzzle } = round
  const { board, side, objective } = puzzle
  const [position, setPosition] = useState<CheckersPosition>(() => ({
    board: [...board], active: side, chain: null, paths: [], quiet: 0, repetitions: {},
  }))
  const [started] = useState(() => performance.now())
  const [status, setStatus] = useState<'playing' | 'wrong' | 'solved'>('playing')
  const [elapsed, setElapsed] = useState(0)
  const [hint, setHint] = useState<number[]>()
  const [assisted, setAssisted] = useState(false)
  const [plan, setPlan] = useState<number[][]>(() => [puzzle.solution])

  useEffect(() => {
    if (status !== 'playing' || position.active === side) return
    const replies = checkersTurns(position.board, position.active, null)
    const reply = replies.sort((a, b) => b.captures - a.captures || Number(b.crowned) - Number(a.crowned))[0]
    if (!reply) return
    const timer = window.setTimeout(() => {
      const response = copyPosition(position)
      for (let i = 1; i < reply.path.length; i++) stepCheckers(response, reply.path[i - 1], reply.path[i])
      const remaining = puzzleSolutions(response.board, side, { kind: 'win', turns: 1 })
      setPlan(remaining)
      setPosition(response)
    }, 420)
    return () => window.clearTimeout(timer)
  }, [position, side, status])

  const partial = position.chain === null ? [] : position.paths.at(-1) ?? []
  const recommended = plan.find(path => partial.every((square, i) => path[i] === square))

  function solve() {
    const ms = Math.max(1, Math.round(performance.now() - started))
    setStatus('solved')
    setElapsed(ms)
    finish(ms, assisted)
  }

  function move(from: number, to: number) {
    if (position.active !== side || status !== 'playing') return
    const updated = copyPosition(position)
    const hop = stepCheckers(updated, from, to)
    if (!hop.ok) return
    setPosition(updated)
    setHint(undefined)
    unlock(moveBadges(updated, side, hop.captured, hop.crowned))
    if (updated.chain !== null) return
    const played = updated.paths.at(-1)
    if (!plan.some(path => path.join() === played?.join())) {
      setStatus('wrong')
    } else if (objective.kind !== 'win' || hop.ended?.winner === side) {
      solve()
    }
  }

  return (
    <>
      <div className="ckp-position-title">
        <p>{round.day === undefined ? (objective.kind === 'win' ? 'Endgame' : 'Puzzle') : 'Daily challenge'}</p>
        <h1>{puzzle.title}</h1>
        <p>{objectiveText(objective)}</p>
      </div>
      <CheckersTable board={position.board} active={position.active} chain={position.chain} paths={position.paths}
        side={side} red={side === 1 ? 'You' : 'Defense'} black={side === 2 ? 'You' : 'Defense'}
        redMs={null} blackMs={null} timeControl="Untimed" hint={hint} onMove={move} finished={status === 'solved'}
        disabled={status !== 'playing' || position.active !== side}
        status={status === 'solved' ? 'Solved in ' + secondsLabel(elapsed) : status === 'wrong'
          ? 'Try a different line.' : position.active !== side ? 'Defense to move' : 'Find the move for ' + sides[side]}
        actions={<div className="ckp-actions">
          {status === 'playing' && <button className="ac-btn ac-btn--ghost"
            disabled={!recommended || Boolean(hint) || position.active !== side}
            onClick={() => {
              setAssisted(true)
              setHint(recommended?.slice(Math.max(0, partial.length - 1)))
            }}>Hint</button>}
          {status === 'solved' && next && <button className="ac-btn ac-btn--primary" onClick={next}>Next position</button>}
          <button className={status === 'wrong' ? 'ac-btn ac-btn--primary' : 'ac-btn ac-btn--ghost'} onClick={again}>
            {status === 'playing' ? 'Restart' : 'Try again'}
          </button>
          {status !== 'playing' && <button className="ac-btn ac-btn--ghost" onClick={menu}>Practice menu</button>}
        </div>} />
    </>
  )
}

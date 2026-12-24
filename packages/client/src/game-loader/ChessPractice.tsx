import { hasMatingMaterial } from '@derasarium/games/blitz-chess/engine'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, type Color } from 'chess.js'
import { BoltIcon, CheckIcon, ChevronRightIcon, HistoryIcon, PlayIcon, TrophyIcon } from '../components/icons'
import { progressPrefix, recordFinish } from '../lib/playerProgress'
import { analyzeChess } from './chessAnalysis'
import { ChessCredit, ChessReview } from './ChessReview'
import { ChessTable } from './ChessTable'
import {
  chessAt, chessColor, chessDailyLabel, dailyChessPosition, mateDrills, tactics,
  trainingMoves, trainingStep, utcChessDay,
  type ChessInput, type TrainingPosition,
} from './chessTraining'
import { usePracticeActivity } from './usePracticeActivity'
import './chess-practice.css'

type Props = { identity: string; exit: () => void; invite?: () => void }
type Setup = { level: number; color: Color | 'random'; minutes: number }
type Outcome = 'win' | 'draw' | 'loss'
type Result = { winner: Color | null; reason: string }
type Book = {
  win: number
  draw: number
  loss: number
  bestLevel: number
  solved: string[]
  unaided: string[]
  days: number[]
}

const levels = ['Rookie', 'Student', 'Challenger', 'Master', 'Grandmaster']
const clockOptions = [0, 3, 5, 10, 15]
const initialBook: Book = { win: 0, draw: 0, loss: 0, bestLevel: 0, solved: [], unaided: [], days: [] }
const temporaryBooks = new Map<string, Book>()
const gameId = 'blitz-chess'
const positionIds = new Set([...tactics, ...mateDrills].map(position => position.id))
const timeControl = (minutes: number) => minutes ? `${minutes} min` : 'Untimed'
const opposite = (color: Color): Color => color === 'w' ? 'b' : 'w'

function readBook(key: string): Book {
  const unsaved = temporaryBooks.get(key)
  if (unsaved) return unsaved
  try {
    const raw: Partial<Book> = JSON.parse(localStorage.getItem(key) ?? '{}')
    const count = (value?: number) => value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : 0
    const positions = (value?: string[]) =>
      Array.isArray(value) ? [...new Set(value.filter(id => positionIds.has(id)))] : []
    return {
      win: count(raw.win), draw: count(raw.draw), loss: count(raw.loss),
      bestLevel: Math.min(levels.length, count(raw.bestLevel)),
      solved: positions(raw.solved),
      unaided: positions(raw.unaided),
      days: Array.isArray(raw.days)
        ? [...new Set(raw.days.filter(day => Number.isSafeInteger(day) && day > 0))]
        : [],
    }
  } catch {
    return initialBook
  }
}

function writeBook(key: string, book: Book) {
  try {
    localStorage.setItem(key, JSON.stringify(book))
    temporaryBooks.delete(key)
  } catch {
    temporaryBooks.set(key, book)
  }
}

type TrainingRound = { id: number; kind: 'training'; position: TrainingPosition; day?: number }
type BotRound = { id: number; kind: 'bot'; level: number; color: Color; minutes: number }
type Round = BotRound | TrainingRound

export default function ChessPractice(props: Props) {
  return <PracticeRoom key={props.identity} {...props} />
}

function PracticeRoom({ identity, exit, invite }: Props) {
  const key = progressPrefix(identity) + 'chess'
  const [book, setBook] = useState(() => readBook(key))
  const [setup, setSetup] = useState<Setup>({ level: 2, color: 'w', minutes: 0 })
  const [round, setRound] = useState<Round>()
  const [day, setDay] = useState(utcChessDay)
  const sequence = useRef(0)
  const workspace = useRef<HTMLDivElement>(null)
  const { start, end } = usePracticeActivity(gameId)

  useEffect(() => {
    workspace.current?.scrollTo({ top: 0 })
  }, [round?.id])

  useEffect(() => {
    const update = () => setDay(utcChessDay())
    const syncBook = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setBook(readBook(key))
    }
    window.addEventListener('focus', update)
    window.addEventListener('storage', syncBook)
    const timer = window.setInterval(update, 15_000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
      window.removeEventListener('storage', syncBook)
    }
  }, [key])

  function updateBook(change: (previous: Book) => Book) {
    const next = change(readBook(key))
    writeBook(key, next)
    setBook(next)
    end(true)
    recordFinish(identity, gameId)
  }

  function beginBot() {
    start()
    const { level, color, minutes } = setup
    setRound({
      id: ++sequence.current,
      kind: 'bot',
      level,
      color: color === 'random' ? Math.random() < 0.5 ? 'w' : 'b' : color,
      minutes,
    })
  }

  function beginTraining(position: TrainingPosition, day?: number) {
    start()
    setRound({ id: ++sequence.current, kind: 'training', position, day })
  }

  function menu() {
    end(false)
    setDay(utcChessDay())
    setRound(undefined)
  }

  return (
    <section className="ac-game-shell cp-shell" data-practice={gameId} aria-label="Chess practice">
      <header className="ac-game-shell__header cp-header">
        <strong>Chess practice</strong>
        <button className="ac-btn ac-btn--ghost" onClick={round ? menu : exit}>
          {round ? 'Practice menu' : 'Back to Chess'}
        </button>
      </header>
      <div className="cp-workspace" ref={workspace}>
        {round?.kind === 'bot' ? (
          <BotGame
            key={round.id}
            config={round}
            onFinish={(outcome, assisted) => updateBook(previous => ({
              ...previous,
              [outcome]: previous[outcome] + 1,
              bestLevel: outcome === 'win' && !assisted ? Math.max(previous.bestLevel, round.level) : previous.bestLevel,
            }))}
            again={beginBot}
            menu={menu}
            invite={invite}
          />
        ) : round?.kind === 'training' ? (
          <TrainingGame
            key={round.id}
            round={round}
            finish={assisted => updateBook(previous => ({
              ...previous,
              solved: [...new Set([...previous.solved, round.position.id])],
              unaided: assisted ? previous.unaided : [...new Set([...previous.unaided, round.position.id])],
              days: round.day === undefined ? previous.days : [...new Set([...previous.days, round.day])],
            }))}
            again={() => beginTraining(round.position, round.day)}
            menu={menu}
          />
        ) : (
          <PracticeMenu
            book={book}
            setup={setup}
            setSetup={setSetup}
            beginBot={beginBot}
            beginTraining={beginTraining}
            day={day}
            invite={invite}
          />
        )}
      </div>
    </section>
  )
}

function PracticeMenu({
  book, setup, setSetup, beginBot, beginTraining, day, invite,
}: {
  book: Book
  setup: Setup
  setSetup: (value: Setup) => void
  beginBot: () => void
  beginTraining: (position: TrainingPosition, day?: number) => void
  day: number
  invite?: () => void
}) {
  const dailySolved = book.days.includes(day)
  const badges = [
    { name: 'First win', value: book.win, target: 1 },
    { name: 'Tactician', value: tactics.filter(position => book.unaided.includes(position.id)).length, target: tactics.length },
    { name: 'Mate finder', value: mateDrills.filter(position => book.unaided.includes(position.id)).length, target: mateDrills.length },
    { name: 'Daily regular', value: book.days.length, target: 3 },
    { name: 'Grandmaster win', value: book.bestLevel, target: levels.length },
  ]
  return (
    <div className="cp-menu">
      <div className="cp-hero">
        <div className="cp-hero__copy">
          <h1>Chess</h1>
          <p>Play against a bot, solve tactical puzzles, or practice finishing with checkmate.</p>
          {invite && <button className="ac-btn ac-btn--ghost" onClick={invite}>Challenge a friend</button>}
        </div>
        <img src="/covers/blitz-chess.webp" alt="" className="cp-hero__art" />
      </div>

      <div className="cp-menu__grid">
        <section className="cp-bot-setup" aria-labelledby="cp-play-heading">
          <h2 id="cp-play-heading">Play the bot</h2>
          <fieldset>
            <legend>Difficulty</legend>
            <div className="cp-levels">
              {levels.map((level, index) => (
                <label key={level} className="cp-choice">
                  <input type="radio" name="chess-level" checked={setup.level === index + 1}
                    onChange={() => setSetup({ ...setup, level: index + 1 })} />
                  <span><small>{index + 1}</small>{level}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="cp-options">
            <fieldset>
              <legend>Play as</legend>
              <div className="cp-colors">
                {(['w', 'b', 'random'] as const).map(color => (
                  <label key={color} className="cp-choice">
                    <input type="radio" name="chess-color" checked={setup.color === color}
                      onChange={() => setSetup({ ...setup, color })} />
                    <span><i className={`cp-side cp-side--${color}`} aria-hidden />{color === 'random' ? 'Random' : chessColor(color)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="cp-clock">
              <span>Time per side</span>
              <select value={setup.minutes} onChange={event => setSetup({ ...setup, minutes: Number(event.target.value) })}>
                {clockOptions.map(minutes => <option key={minutes} value={minutes}>{timeControl(minutes)}</option>)}
              </select>
            </label>
          </div>
          <button className="ac-btn ac-btn--primary cp-play" onClick={beginBot}><PlayIcon />Play chess</button>
        </section>

        <section className="cp-training-picker" aria-labelledby="cp-train-heading">
          <h2 id="cp-train-heading">Train</h2>
          <button className="cp-row cp-row--daily" onClick={() => {
            const today = utcChessDay()
            beginTraining(dailyChessPosition(today), today)
          }}>
            <BoltIcon />
            <span><strong>Daily challenge</strong><small>{chessDailyLabel(day)} · {dailySolved ? 'Solved' : 'Resets at 00:00 UTC'}</small></span>
            {dailySolved ? <CheckIcon /> : <ChevronRightIcon />}
          </button>
          <TrainingPicker title="Tactical puzzles" positions={tactics} book={book} start={beginTraining} />
          <TrainingPicker title="Checkmate drills" positions={mateDrills} book={book} start={beginTraining} />
        </section>
      </div>

      <section className="cp-progress" aria-labelledby="cp-progress-heading">
        <h2 id="cp-progress-heading"><TrophyIcon size={20} />Your progress</h2>
        <dl>
          <div><dt>Bot wins</dt><dd>{book.win}</dd></div>
          <div><dt>Draws</dt><dd>{book.draw}</dd></div>
          <div><dt>Losses</dt><dd>{book.loss}</dd></div>
          <div><dt>Positions solved</dt><dd>{book.solved.length}/{positionIds.size}</dd></div>
          <div><dt>Daily solves</dt><dd>{book.days.length}</dd></div>
        </dl>
        <details>
          <summary>Achievements <span>{badges.filter(badge => badge.value >= badge.target).length}/{badges.length}</span></summary>
          <p>Hints and takebacks count toward practice totals. Tactical, mate, and Grandmaster achievements require unaided play.</p>
          <ul>
            {badges.map(badge => (
              <li key={badge.name}>{badge.name}<span>{badge.value >= badge.target ? 'Unlocked' : `${badge.value}/${badge.target}`}</span></li>
            ))}
          </ul>
        </details>
      </section>
      <footer className="cp-engine-credit"><ChessCredit /></footer>
    </div>
  )
}

function TrainingPicker({ title, positions, book, start }: {
  title: string
  positions: TrainingPosition[]
  book: Book
  start: (position: TrainingPosition) => void
}) {
  return (
    <details className="cp-drill-list">
      <summary><span>{title}</span><small>{positions.filter(position => book.solved.includes(position.id)).length}/{positions.length}</small></summary>
      <ul>
        {positions.map(position => (
          <li key={position.id}>
            <button className="cp-row" onClick={() => start(position)}>
              <span>{position.title}</span>
              {book.solved.includes(position.id) ? <CheckIcon /> : <ChevronRightIcon />}
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}

type Bank = Record<Color, number>
type GameState = {
  moves: string[]
  bank: Bank
  restore: Bank[]
  since: number | null
  assisted: boolean
  result?: Result
}

function activeBank(state: GameState, turn: Color, now: number): Bank {
  if (state.since === null) return state.bank
  return { ...state.bank, [turn]: Math.max(0, state.bank[turn] - Math.max(0, now - state.since)) }
}

function positionResult(chess: Chess): Result | undefined {
  if (chess.isCheckmate()) return { winner: opposite(chess.turn()), reason: 'Checkmate' }
  if (chess.isStalemate()) return { winner: null, reason: 'Stalemate' }
  if (chess.isInsufficientMaterial()) return { winner: null, reason: 'Insufficient material' }
  if (chess.isThreefoldRepetition()) return { winner: null, reason: 'Threefold repetition' }
  if (chess.isDrawByFiftyMoves()) return { winner: null, reason: 'Fifty-move rule' }
}

function flagResult(chess: Chess): Result {
  const other = opposite(chess.turn())
  return hasMatingMaterial(chess, other)
    ? { winner: other, reason: `${chessColor(chess.turn())} ran out of time` }
    : { winner: null, reason: 'Time expired with insufficient mating material' }
}

function BotGame({ config, onFinish, again, menu, invite }: {
  config: BotRound
  onFinish: (outcome: Outcome, assisted: boolean) => void
  again: () => void
  menu: () => void
  invite?: () => void
}) {
  const [fallback, setFallback] = useState(false)
  const timed = config.minutes > 0
  const bot = levels[config.level - 1] + ' bot'
  const white = config.color === 'w' ? 'You' : bot
  const black = config.color === 'b' ? 'You' : bot
  const [state, setState] = useState<GameState>(() => {
    const ms = config.minutes * 60_000
    return { moves: [], bank: { w: ms, b: ms }, restore: [], since: performance.now(), assisted: false }
  })
  const live = useRef(state)
  const [hint, setHint] = useState<ChessInput>()
  const [hintPending, setHintPending] = useState(false)
  const [hintFailed, setHintFailed] = useState(false)
  const hintJob = useRef<AbortController | null>(null)
  const [now, setNow] = useState(() => performance.now())
  const chess = useMemo(() => chessAt(state.moves), [state.moves])
  const turn = chess.turn()
  const fen = chess.fen()
  const playerTurn = turn === config.color
  const paused = state.since === null
  const result = state.result

  const save = useCallback((next: GameState) => {
    live.current = next
    setState(next)
  }, [])

  const clearHint = useCallback(() => {
    hintJob.current?.abort()
    hintJob.current = null
    setHint(undefined)
    setHintPending(false)
    setHintFailed(false)
  }, [])

  const finish = useCallback((current: GameState, result: Result, bank: Bank) => {
    clearHint()
    save({ ...current, bank, since: null, result })
    onFinish(result.winner === null ? 'draw' : result.winner === config.color ? 'win' : 'loss', current.assisted)
  }, [clearHint, config.color, onFinish, save])

  // Async engine and timer completions always re-check the current position.
  const apply = useCallback((input: ChessInput, position: string, engine: boolean) => {
    const current = live.current
    if (current.result || current.since === null) return
    const game = chessAt(current.moves)
    const expectedTurn = engine ? opposite(config.color) : config.color
    if (game.turn() !== expectedTurn || game.fen() !== position) return
    const at = performance.now()
    const bank = activeBank(current, expectedTurn, at)
    if (timed && bank[expectedTurn] === 0) {
      finish(current, flagResult(game), bank)
      return
    }
    let san: string
    try {
      san = game.move(input).san
    } catch {
      if (!engine) return
      const fallback = game.moves()[0]
      if (!fallback) return
      san = game.move(fallback).san
    }
    const next = {
      ...current, bank, since: at, moves: [...current.moves, san], restore: [...current.restore, current.bank],
    }
    const result = positionResult(game)
    if (result) finish(next, result, bank)
    else {
      clearHint()
      save(next)
    }
  }, [clearHint, config.color, finish, save, timed])

  useEffect(() => {
    if (!timed || paused || result) return
    const timer = window.setInterval(() => {
      const current = live.current
      if (current.result || current.since === null) return
      const at = performance.now()
      setNow(at)
      const activeTurn = current.moves.length % 2 === 0 ? 'w' : 'b'
      const bank = activeBank(current, activeTurn, at)
      if (bank[activeTurn] === 0) finish(current, flagResult(chessAt(current.moves)), bank)
    }, 100)
    return () => window.clearInterval(timer)
  }, [finish, paused, result, timed])

  useEffect(() => {
    if (playerTurn || paused || result) return
    const controller = new AbortController()
    const clock = window.setTimeout(() => {
      void analyzeChess(fen, config.level, controller.signal).then(
        move => {
          if (!controller.signal.aborted) {
            setFallback(move.engine === 'Basic fallback')
            apply(move, fen, true)
          }
        },
        () => {
          if (!controller.signal.aborted) {
            const fallback = new Chess(fen).moves({ verbose: true })[0]
            if (fallback) apply(fallback, fen, true)
          }
        },
      )
    }, 220)
    return () => {
      window.clearTimeout(clock)
      controller.abort()
    }
  }, [apply, config.level, fen, paused, playerTurn, result])

  useEffect(() => () => hintJob.current?.abort(), [])

  function togglePause() {
    const current = live.current
    if (current.result) return
    const at = performance.now()
    const bank = activeBank(current, turn, at)
    if (timed && bank[turn] === 0) {
      finish(current, flagResult(chess), bank)
      return
    }
    clearHint()
    setNow(at)
    save({ ...current, bank, since: current.since === null ? at : null })
  }

  function takeBack() {
    const current = live.current
    if (current.result) return
    const previousPly = current.moves.length - (playerTurn ? 2 : 1)
    const bank = current.restore[previousPly]
    if (!bank) return
    const at = performance.now()
    const currentBank = activeBank(current, turn, at)
    if (timed && currentBank[turn] === 0) {
      finish(current, flagResult(chess), currentBank)
      return
    }
    clearHint()
    setNow(at)
    save({
      ...current, bank, assisted: true, since: current.since === null ? null : at,
      moves: current.moves.slice(0, previousPly), restore: current.restore.slice(0, previousPly),
    })
  }

  function requestHint() {
    if (hintJob.current || !playerTurn || paused || result) return
    const controller = new AbortController()
    hintJob.current = controller
    setHintPending(true)
    setHintFailed(false)
    void analyzeChess(fen, levels.length, controller.signal).then(
      next => {
        if (controller.signal.aborted) return
        save({ ...live.current, assisted: true })
        setFallback(next.engine === 'Basic fallback')
        setHint(next)
      },
      () => {
        if (!controller.signal.aborted) setHintFailed(true)
      },
    ).finally(() => {
      if (hintJob.current !== controller) return
      hintJob.current = null
      setHintPending(false)
    })
  }

  if (result) {
    return <ChessReview
      moves={state.moves} white={white} black={black}
      result={result.winner === 'w' ? '1-0' : result.winner === 'b' ? '0-1' : '1/2-1/2'}
      reason={result.reason} timeControl={timed ? config.minutes + '+0' : 'Untimed'}
      actions={<div className="cp-actions">
        <button className="ac-btn ac-btn--primary" onClick={again}>Play again</button>
        <button className="ac-btn ac-btn--ghost" onClick={menu}>Practice menu</button>
        {invite && <button className="ac-btn ac-btn--ghost" onClick={invite}>Challenge a friend</button>}
      </div>}
    />
  }

  const bank = activeBank(state, turn, now)
  const status = paused ? 'Paused' : playerTurn ? 'Your move' : `${bot} thinking…`
  return (
    <ChessTable
      fen={fen} moves={state.moves} side={config.color} white={white} black={black}
      whiteMs={timed ? bank.w : null} blackMs={timed ? bank.b : null}
      timeControl={timeControl(config.minutes)} status={status} disabled={paused} hint={hint}
      onMove={move => apply(move, fen, false)} premoves
      actions={<div className="cp-actions">
        <button className="ac-btn ac-btn--ghost" onClick={requestHint} disabled={!playerTurn || paused || hintPending || !!hint}>
          <BoltIcon />{hintPending ? 'Finding hint…' : 'Hint'}
        </button>
        <button className="ac-btn ac-btn--ghost" onClick={takeBack} disabled={state.moves.length < (playerTurn ? 2 : 1)}>
          <HistoryIcon />Take back
        </button>
        <button className="ac-btn ac-btn--ghost" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
      </div>}
    >
      {paused && <button className="ac-btn ac-btn--ghost" onClick={() => {
        if (live.current.since === null && !live.current.result) {
          finish(live.current, { winner: opposite(config.color), reason: 'Resignation' }, live.current.bank)
        }
      }}>Resign and review</button>}
      {fallback && <p className="cp-table-note" role="status">Stockfish unavailable. Using the basic bot.</p>}
      {hintFailed && <p className="cp-table-note" role="status">Hint unavailable. You can try again.</p>}
    </ChessTable>
  )
}

function TrainingGame({ round, finish, again, menu }: {
  round: TrainingRound
  finish: (assisted: boolean) => void
  again: () => void
  menu: () => void
}) {
  const { position, day } = round
  const [moves, setMoves] = useState<string[]>([])
  const [hint, setHint] = useState<ChessInput>()
  const [assisted, setAssisted] = useState(false)
  const [solved, setSolved] = useState(false)
  const [feedback, setFeedback] = useState('')
  const side = chessAt([], position.fen).turn()
  const fen = chessAt(moves, position.fen).fen()
  const context = day !== undefined ? 'Daily challenge' : position.kind === 'tactic' ? 'Tactical puzzle' : 'Checkmate drill'
  const objective = position.kind === 'mate' && moves.length > 0 ? 'Find the final checkmate.' : position.prompt

  function move(input: ChessInput) {
    if (solved) return
    const step = trainingStep(position, moves, input)
    if (!step) {
      setFeedback(position.kind === 'mate' ? 'That move does not force mate in time. Try again.' : 'That move misses the tactic. Try again.')
      return
    }
    setHint(undefined)
    setMoves(step.moves)
    if (step.solved) {
      setSolved(true)
      setFeedback('Solved')
      finish(assisted)
    } else setFeedback('Correct. Find the follow-up.')
  }

  function revealHint() {
    const next = trainingMoves(position, moves)[0]
    if (!next) return
    setAssisted(true)
    setHint(next)
    setFeedback('The board highlights a move that works.')
  }

  return (
    <>
      <div className="cp-position-heading">
        <p>{context}{day !== undefined && ` · ${chessDailyLabel(day)}`}</p>
        <h1>{position.title}</h1>
        <p>{chessColor(side)} to play. {position.prompt}</p>
      </div>
      <ChessTable
        fen={fen} moves={moves} side={side}
        white={side === 'w' ? 'You' : 'White'} black={side === 'b' ? 'You' : 'Black'}
        whiteMs={null} blackMs={null} timeControl="Untimed"
        onMove={move} hint={hint} finished={solved} disabled={solved}
        status={solved ? 'Solved' : objective}
        actions={<div className="cp-actions">
          {solved ? <>
            <button className="ac-btn ac-btn--primary" onClick={again}>Try again</button>
            <button className="ac-btn ac-btn--ghost" onClick={menu}>Practice menu</button>
          </> : <button className="ac-btn ac-btn--ghost" onClick={revealHint} disabled={!!hint}><BoltIcon />Hint</button>}
        </div>}
      >
        <p className="cp-table-note" role="status">{solved ? position.explanation : feedback}</p>
      </ChessTable>
    </>
  )
}

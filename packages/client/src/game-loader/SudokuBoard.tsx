import { SUDOKU_PENALTY_MS } from '@derasarium/shared'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { BoltIcon, CheckIcon, HistoryIcon, LogOutIcon, UsersIcon } from '../components/icons'
import { formatElapsedClock } from '../matchmaking/lobbyState'
import './sudoku.css'

type SudokuBoardProps = {
  givens: number[]
  board: number[]
  mistakes: number
  elapsedMs: number
  durationMs: number | null
  solvedMs: number | null
  opponent?: { name: string; filled: number; mistakes: number; solvedMs: number | null }
  locked: boolean
  onEntry: (cell: number, digit: number) => void
  onExit?: () => void
  onNewPuzzle?: () => void
  onInvite?: () => void
}

const DIGITS = [1, 2, 3, 4, 5, 6]
const SIZE = DIGITS.length
const CELLS = SIZE * SIZE
const PENALTY_LABEL = `${SUDOKU_PENALTY_MS / 1000}s`
const ARROW_STEPS = new Map([
  ['ArrowUp', [-1, 0]], ['ArrowDown', [1, 0]],
  ['ArrowLeft', [0, -1]], ['ArrowRight', [0, 1]],
])

const rowOf = (cell: number) => Math.floor(cell / SIZE)
const columnOf = (cell: number) => cell % SIZE
const bandOf = (row: number) => Math.floor(row / 2)
const stackOf = (column: number) => Math.floor(column / 3)
const noteBit = (digit: number) => 1 << (digit - 1)

function shareUnit(a: number, b: number): boolean {
  const row = rowOf(a)
  const column = columnOf(a)
  const otherRow = rowOf(b)
  const otherColumn = columnOf(b)
  return row === otherRow || column === otherColumn
    || (bandOf(row) === bandOf(otherRow) && stackOf(column) === stackOf(otherColumn))
}

function visibleNotes(cell: number, notes: number, board: number[]): number {
  if (notes === 0 || board[cell] !== 0) return 0
  return board.reduce((mask, digit, peer) => digit && shareUnit(cell, peer) ? mask & ~noteBit(digit) : mask, notes)
}

function formatTime(ms: number, exact = false): string {
  const clock = formatElapsedClock(ms)
  return exact ? `${clock}.${String(Math.floor(ms % 1000)).padStart(3, '0')}` : clock
}

function Progress({ name, placed, total, mistakes, finish, rival = false, ended = false }: {
  name: string
  placed: number
  total: number
  mistakes: number
  finish: number | null
  rival?: boolean
  ended?: boolean
}) {
  const penalty = mistakes === 0 ? '' : ` · +${mistakes * SUDOKU_PENALTY_MS / 1000}s`
  return (
    <div className="sudoku__progress" data-rival={rival}>
      <div className="sudoku__progress-heading">
        <strong title={name}>{name}</strong>
        <span>{placed}/{total} placed</span>
      </div>
      <progress aria-label={`${name} cells placed`} value={placed} max={total} />
      <div className="sudoku__progress-detail">
        <span>{mistakes} {mistakes === 1 ? 'mistake' : 'mistakes'}{penalty}</span>
        {rival && <span>{finish === null ? (ended ? 'Unsolved' : 'Solving') : `Solved · ${formatTime(finish + mistakes * SUDOKU_PENALTY_MS, true)} adjusted`}</span>}
      </div>
    </div>
  )
}

export function SudokuBoard({ givens, board, mistakes, elapsedMs, durationMs, solvedMs, opponent, locked, onEntry, onExit, onNewPuzzle, onInvite }: SudokuBoardProps) {
  const titleId = useId()
  const instructionsId = useId()
  const [selected, setSelected] = useState(() => Math.max(0, board.indexOf(0)))
  const [pencil, setPencil] = useState(false)
  const [notes, setNotes] = useState<number[]>(() => Array<number>(CELLS).fill(0))
  const [feedback, setFeedback] = useState<{ cell: number | null; mistakes: number } | null>(null)
  const cells = useRef<Array<HTMLButtonElement | null>>([])
  const lastEntry = useRef<number | null>(null)
  const previousMistakes = useRef(mistakes)

  useEffect(() => {
    const increased = mistakes > previousMistakes.current
    previousMistakes.current = mistakes
    if (!increased) return
    setFeedback({ cell: lastEntry.current, mistakes })
    const timeout = window.setTimeout(() => setFeedback(null), 1800)
    return () => window.clearTimeout(timeout)
  }, [mistakes])

  const leftMs = durationMs === null ? null : Math.max(0, durationMs - elapsedMs)
  const timeExpired = leftMs === 0
  const readOnly = locked || solvedMs !== null || timeExpired
  const editable = !readOnly && givens[selected] === 0 && board[selected] === 0
  const elapsed = solvedMs ?? elapsedMs
  const adjustedMs = elapsed + mistakes * SUDOKU_PENALTY_MS
  const remaining = givens.filter((value) => value === 0).length
  const clueCount = CELLS - remaining
  const placed = board.filter((value) => value !== 0).length - clueCount
  const selectedNotes = visibleNotes(selected, notes[selected], board)
  const activity = solvedMs !== null ? 'Solved' : timeExpired ? 'Time expired' : locked ? 'Board locked' : null

  function focusCell(cell: number) {
    setSelected(cell)
    cells.current[cell]?.focus({ preventScroll: true })
  }

  function pressDigit(digit: number) {
    if (!editable) return
    if (pencil) {
      const bit = noteBit(digit)
      setNotes((previous) => previous.map((mask, cell) => cell === selected ? visibleNotes(cell, mask ^ bit, board) : mask))
      return
    }
    lastEntry.current = selected
    onEntry(selected, digit)
  }

  function clearNotes() {
    if (editable && selectedNotes !== 0) {
      setNotes((previous) => previous.map((mask, cell) => cell === selected ? 0 : mask))
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
    const step = ARROW_STEPS.get(event.key)
    if (step) {
      event.preventDefault()
      const row = Math.min(SIZE - 1, Math.max(0, rowOf(selected) + step[0]))
      const column = Math.min(SIZE - 1, Math.max(0, columnOf(selected) + step[1]))
      if (row !== rowOf(selected) || column !== columnOf(selected)) focusCell(row * SIZE + column)
      return
    }
    const digit = Number(event.key)
    const isDigit = DIGITS.includes(digit)
    const isPencil = event.key.toLowerCase() === 'p'
    const isClear = event.key === 'Backspace' || event.key === 'Delete'
    if (isDigit || isPencil || isClear || (event.repeat && (event.key === 'Enter' || event.key === ' '))) {
      event.preventDefault()
      if (event.repeat || readOnly) return
      if (isDigit) pressDigit(digit)
      if (isPencil) setPencil((active) => !active)
      if (isClear) clearNotes()
    }
  }

  return (
    <section className="sudoku" aria-labelledby={titleId}>
      <div className="sudoku__layout">
        <header className="sudoku__header">
          <div>
            <p className="sudoku__mode">{opponent || durationMs !== null ? 'Head-to-head' : 'Solo practice'}</p>
            <h1 id={titleId}>Competitive Sudoku</h1>
            <p id={instructionsId}>Use 1–6 once in each row, column, and 2×3 region.</p>
          </div>
        </header>

        <div className="sudoku__workbench" onKeyDown={handleKeyDown}>
          <div className="sudoku__score">
            <dl className="sudoku__clocks">
              <div>
                <dt>{solvedMs !== null ? 'Solve time' : leftMs === null ? 'Elapsed' : 'Time left'}</dt>
                <dd>{leftMs !== null && solvedMs === null ? formatTime(Math.ceil(leftMs / 1000) * 1000) : formatTime(elapsed, solvedMs !== null)}</dd>
              </div>
              <div>
                <dt>Adjusted time</dt>
                <dd>{formatTime(adjustedMs, solvedMs !== null)}</dd>
              </div>
            </dl>
            <div className="sudoku__progress-list">
              <Progress name="You" total={remaining} placed={placed} mistakes={mistakes} finish={solvedMs} />
              {opponent && <Progress name={opponent.name} total={remaining} placed={opponent.filled - clueCount} mistakes={opponent.mistakes} finish={opponent.solvedMs} rival ended={timeExpired || (locked && solvedMs === null)} />}
            </div>
          </div>

          <div className="sudoku__table">
            <div className="sudoku__grid" role="grid" aria-label="Six by six Sudoku" aria-describedby={instructionsId} aria-readonly={readOnly}>
              {DIGITS.map((rowNumber, row) => (
                <div className="sudoku__row" role="row" key={rowNumber}>
                  {DIGITS.map((columnNumber, column) => {
                    const cell = row * SIZE + column
                    const given = givens[cell] !== 0
                    const value = board[cell]
                    const marks = visibleNotes(cell, notes[cell], board)
                    const candidates = DIGITS.filter((digit) => (marks & noteBit(digit)) !== 0)
                    const description = given ? `clue ${value}` : value ? `placed ${value}` : candidates.length ? `notes ${candidates.join(', ')}` : 'empty'
                    return (
                      <button
                        key={columnNumber}
                        type="button"
                        role="gridcell"
                        ref={(element) => { cells.current[cell] = element }}
                        className="sudoku__cell"
                        aria-label={`Row ${rowNumber}, column ${columnNumber}, ${description}`}
                        aria-selected={cell === selected}
                        aria-readonly={readOnly || value !== 0}
                        tabIndex={cell === selected ? 0 : -1}
                        data-tone={(bandOf(row) + stackOf(column)) % 2}
                        data-kind={given ? 'clue' : value ? 'placed' : 'open'}
                        data-peer={shareUnit(cell, selected)}
                        data-match={value !== 0 && value === board[selected]}
                        data-error={value === 0 && feedback?.cell === cell}
                        onFocus={() => setSelected(cell)}
                        onClick={() => focusCell(cell)}
                      >
                        {value !== 0 ? value : candidates.length > 0 && (
                          <span className="sudoku__notes" aria-hidden="true">
                            {DIGITS.map((digit) => <span key={digit}>{candidates.includes(digit) ? digit : ''}</span>)}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
            <div className="sudoku__table-footer">
              <span className="sudoku__legend"><span>Clue</span><span>Placed</span></span>
              <div className="sudoku__status" role="status">
                {feedback && <span key={feedback.mistakes} className="sudoku__warning"><BoltIcon size={13} />Incorrect · +{PENALTY_LABEL}</span>}
                {!feedback && activity && <span>{solvedMs !== null && <CheckIcon />}{activity}</span>}
              </div>
            </div>
          </div>

          <div className="sudoku__tools">
            <div className="sudoku__modes">
              <button className="sudoku__mode-button" type="button" aria-keyshortcuts="P" aria-pressed={pencil} disabled={readOnly} onClick={() => setPencil((active) => !active)}>
                <span>Pencil</span><kbd aria-hidden="true">P</kbd>
              </button>
              <button className="sudoku__mode-button" type="button" aria-keyshortcuts="Backspace Delete" disabled={!editable || selectedNotes === 0} onClick={clearNotes}>Clear notes</button>
            </div>
            <div className="sudoku__digits" role="group" aria-label={pencil ? 'Pencil digits' : 'Entry digits'}>
              {DIGITS.map((digit) => (
                <button
                  className="sudoku__digit"
                  key={digit}
                  type="button"
                  aria-label={`${pencil ? 'Pencil in' : 'Enter'} ${digit}`}
                  aria-pressed={pencil ? (selectedNotes & noteBit(digit)) !== 0 : undefined}
                  disabled={!editable}
                  onClick={() => pressDigit(digit)}
                >{digit}</button>
              ))}
            </div>
            <p className="sudoku__penalty"><BoltIcon size={15} /> <span>Each mistake adds {SUDOKU_PENALTY_MS / 1000} seconds to adjusted time{durationMs !== null ? '. The round clock is unchanged.' : '.'}</span></p>
            <p className="sudoku__keys">Arrow keys move · 1–6 enter · P toggles pencil · Backspace clears notes</p>
          </div>
        </div>
        {(onExit || onNewPuzzle || onInvite) && (
          <div className="sudoku__actions">
            {onExit && <button type="button" className="ac-btn ac-btn--secondary" onClick={onExit}><LogOutIcon /> Exit practice</button>}
            {onNewPuzzle && <button type="button" className="ac-btn ac-btn--secondary" onClick={onNewPuzzle}><HistoryIcon /> New puzzle</button>}
            {onInvite && <button type="button" className="ac-btn ac-btn--primary" onClick={onInvite}><UsersIcon /> Challenge a friend</button>}
          </div>
        )}
      </div>
    </section>
  )
}

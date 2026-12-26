import { SUDOKU_DURATION_MS, SUDOKU_PENALTY_MS, type AuthoritySnapshot, type SudokuSnapshot } from '@derasarium/shared'
import { SudokuBoard } from './SudokuBoard'

export function SudokuMatch({ frame, send, locked }: {
  frame: AuthoritySnapshot
  send: (frame: AuthoritySnapshot, cell: number, digit: number) => void
  locked: boolean
}) {
  if (!frame.sudoku) return <p role="status">Waiting for the starting grid…</p>
  return (
    <SudokuBoard
      {...frame.sudoku}
      durationMs={SUDOKU_DURATION_MS}
      locked={locked || frame.state !== 'ACTIVE'}
      onEntry={(cell, digit) => send(frame, cell, digit)}
    />
  )
}

function seconds(ms: number) {
  return (ms / 1000).toFixed(3) + 's'
}

export function SudokuTime({ solvedMs, mistakes }: Pick<SudokuSnapshot, 'solvedMs' | 'mistakes'>) {
  const penalty = mistakes * SUDOKU_PENALTY_MS
  return (
    <div style={{ fontVariantNumeric: 'tabular-nums' }}>
      <strong style={{ fontSize: 'var(--font-size-xl)' }}>
        {solvedMs === null ? 'Unsolved' : seconds(solvedMs + penalty)}
      </strong>
      <div className="ac-text-muted">
        {solvedMs !== null && seconds(solvedMs) + ' + '}{penalty / 1000}s penalty
      </div>
    </div>
  )
}

export function SudokuReport({ state }: { state: SudokuSnapshot }) {
  return (
    <section aria-label="Sudoku times" style={{ marginBottom: 'var(--space-5)' }}>
      <p>{state.solvedMs === null && state.opponent.solvedMs === null
        ? 'Neither player solved the grid in five minutes.'
        : 'Each mistake added five seconds to the solve time.'}</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-3)', overflowWrap: 'anywhere' }}>
        <div>You<SudokuTime {...state} /></div>
        <div>{state.opponent.name}<SudokuTime {...state.opponent} /></div>
      </div>
    </section>
  )
}

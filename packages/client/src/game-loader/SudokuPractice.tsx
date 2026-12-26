import { useEffect, useRef, useState } from 'react'
import createSudoku from '@derasarium/games/competitive-sudoku'
import { SudokuBoard } from './SudokuBoard'
import { SudokuTime } from './SudokuMatch'
import { usePracticeActivity } from './usePracticeActivity'

type Props = { exit: () => void; invite?: () => void }
const nextSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

export default function SudokuPractice({ exit, invite }: Props) {
  const [seed, setSeed] = useState(nextSeed)
  const [model] = useState(createSudoku)
  const [grid, setGrid] = useState(() => model.snapshot())
  const container = useRef<HTMLElement>(null)
  const { start, end } = usePracticeActivity('competitive-sudoku')

  useEffect(() => {
    model.init(container.current!, 'practice', null, seed)
    model.start()
    start()
    const refresh = () => setGrid(model.snapshot())
    refresh()
    const timer = window.setInterval(refresh, 100)
    const finish = () => {
      window.clearInterval(timer)
      end(true)
    }
    model.addEventListener('gameOver', finish)
    return () => {
      window.clearInterval(timer)
      model.removeEventListener('gameOver', finish)
      model.destroy()
    }
  }, [model, seed, start, end])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') exit()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [exit])

  function newPuzzle() {
    end(false)
    setGrid(null)
    setSeed(nextSeed())
  }

  return (
    <main ref={container} style={{ height: '100dvh', overflow: 'auto' }}>
      {grid && (grid.solvedMs !== null ? (
        <section className="ac-fullscreen-center" style={{ flexDirection: 'column', gap: 'var(--space-4)', textAlign: 'center' }}>
          <h1>Grid solved</h1>
          <SudokuTime {...grid} />
          <button type="button" className="ac-btn ac-btn--primary" onClick={newPuzzle}>New puzzle</button>
          {invite && <button type="button" className="ac-btn ac-btn--secondary" onClick={invite}>Challenge a friend</button>}
          <button type="button" className="ac-btn ac-btn--ghost" onClick={exit}>Exit practice</button>
        </section>
      ) : (
        <SudokuBoard key={seed} {...grid} locked={false} durationMs={null}
          onExit={exit} onNewPuzzle={newPuzzle} onInvite={invite}
          onEntry={(cell, digit) => {
            model.enter(cell, digit)
            setGrid(model.snapshot())
          }}
        />
      ))}
    </main>
  )
}

import { useEffect, useState } from 'react'
import type { GameOverPayload } from '@derasarium/shared'
import { ProgressReceipt } from '../components/ProgressActivity'
import './prism-academy.css'

const lessons = [
  ['Move', 'Slide the crystal one column left to line up with the gap.', '←', 'ArrowLeft'],
  ['Rotate', 'Turn the bar upright. The outline shows exactly where it will land.', '↻', 'ArrowUp'],
  ['Hard drop', 'Drop the bar into the outline to clear four lines at once.', 'Drop', 'Space'],
  ['Hold', 'Save the square for later. Hold becomes available again after a placement.', 'Hold', 'KeyC'],
  ['Chain', 'Drop the next bar. Clearing on consecutive placements builds Resonance.', 'Drop', 'Space'],
]
export type PrismMode = 'blitz' | 'unlimited'
export function PrismAcademy({ play, best }: { play: (mode: PrismMode) => void; best: number }) {
  const [step, setStep] = useState(-1)
  const lesson = lessons[step]
  useEffect(() => {
    if (!lesson) return
    function onKey(e: KeyboardEvent) {
      if (
        !e.repeat &&
        e.code === lesson[3] &&
        !(e.target instanceof HTMLButtonElement && e.code === 'Space' && e.target.textContent !== lesson[2])
      ) {
        e.preventDefault()
        setStep((n) => n + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lesson])
  return (
    <section className="pd-academy">
      <div className="pd-guide">
        <div className="pd-cover">
          <span>Prism Drop</span>
        </div>
        <div className="pd-lesson">
          {lesson ? (
            <>
              <div className="pd-kicker">Training · {step + 1} / 5</div>
              <h2>{lesson[0]}</h2>
              <div className="pd-drill" aria-hidden="true">
                {Array.from({ length: 80 }, (_, i) => {
                  const x = i % 10,
                    y = Math.floor(i / 10)
                  const bar = step === 2 || step === 4
                  const active = bar
                    ? x === 5 && y < 4
                    : step === 3
                      ? (x === 4 || x === 5) && y < 2
                      : y === 1 && x >= (step === 0 ? 4 : 3) && x < (step === 0 ? 8 : 7)
                  const filled = y >= (step < 3 ? 4 : 7) && x !== 5
                  return (
                    <i
                      key={i}
                      className={active ? 'on' : filled ? 'stack' : bar && x === 5 && y >= 4 ? 'ghost' : ''}
                    />
                  )
                })}
              </div>
              <p aria-live="polite">{lesson[1]}</p>
              <button className="ac-btn ac-btn--primary" onClick={() => setStep(step + 1)}>
                {lesson[2]}
              </button>
              <button className="ac-btn ac-btn--ghost" onClick={() => setStep(-1)}>
                Skip lesson
              </button>
            </>
          ) : (
            <>
              <div className="pd-kicker">
                {step === 5 ? 'Combo ×2 · Training complete' : 'Solo practice'}
              </div>
              <h2>Clear lines. Build a chain.</h2>
              <p>
                Fill a row to clear it. Keep the stack below the top. In Blitz, earn as many points as you
                can in two minutes.
              </p>
              {best > 0 && <strong>Blitz best · {best.toLocaleString('en-US')}</strong>}
              <button className="ac-btn ac-btn--primary" onClick={() => play('blitz')}>
                Start Blitz · 2 min
              </button>
              <button className="ac-btn ac-btn--secondary" onClick={() => play('unlimited')}>
                Unlimited practice
              </button>
              <button className="ac-btn ac-btn--ghost" onClick={() => setStep(0)}>
                Learn to play
              </button>
              <details>
                <summary>Controls and scoring</summary>
                <p>
                  ← → or A / D to move, ↑ / W / X to rotate right, Z to rotate left. ↓ / S soft drops, Space
                  hard drops, C / Shift holds.
                </p>
                <p>
                  Clear 1 / 2 / 3 / 4 rows for 100 / 300 / 500 / 800 points. Consecutive placements that
                  clear add 50 more each time. Consecutive Quads without smaller clears earn 1.5× base
                  points. Empty the board for 1,500 extra.
                </p>
                <p>
                  Rotate a T into a pocket with three blocked corners and clear immediately for 200 extra
                  per line in practice and casual duels. Certified tournaments use classic scoring.
                </p>
                <p>
                  Every 10 lines raises your level up to 15. The new level multiplies clear points right
                  away. Soft and hard drops add 1 and 2 points per row.
                </p>
              </details>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

export function PrismReport({
  result,
  mode,
  best,
  retry,
  again,
  menu,
  exit,
  invite,
}: {
  result: GameOverPayload
  mode: PrismMode
  best: number
  retry: () => void
  again: () => void
  menu: () => void
  exit: () => void
  invite?: () => void
}) {
  const s = result.practiceOutcome
  if (s?.game !== 'prism-drop') return null
  const rows = [
    ['Lines', s.linesCleared],
    ['Level', s.level],
    ['Pieces', s.piecesPlaced],
    ['Best chain', s.bestCombo],
    ['Quads', s.quads],
    ['Twists', s.twists],
    ['Perfect clears', s.perfectClears],
    ['Pieces / sec', (((s.piecesPlaced ?? 0) * 1000) / Math.max(1, result.durationMs)).toFixed(2)],
    ['Active time', (result.durationMs / 1000).toFixed(1) + ' s'],
    ['Drop points', s.dropPoints],
    ['Clear points', result.score - (s.dropPoints ?? 0)],
  ]
  return (
    <div className="practice-result pd-academy">
      <section className="pd-report ac-panel">
        <div className="pd-kicker">
          {mode} · {s.cause === 'time' ? 'Time up' : 'Stack reached the top'}
        </div>
        <h2>{result.score.toLocaleString('en-US')}</h2>
        <p>
          {result.score > best ? 'New personal best' : 'Personal best'} ·{' '}
          {Math.max(best, result.score).toLocaleString('en-US')}
          {result.score > best && best > 0 && <small> · Previous {best.toLocaleString('en-US')}</small>}
        </p>
        <dl>
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <ProgressReceipt gameId="prism-drop" />
        <button className="ac-btn ac-btn--primary" onClick={again}>
          Play again
        </button>
        <button className="ac-btn ac-btn--secondary" onClick={retry}>
          Retry same sequence
        </button>
        {invite && (
          <button
            data-testid="practice-invite-friend-cta"
            className="ac-btn ac-btn--ghost"
            onClick={invite}
          >
            Play with a friend
          </button>
        )}
        <div>
          <button className="ac-btn ac-btn--ghost" onClick={menu}>
            Change mode
          </button>
          <button className="ac-btn ac-btn--ghost" onClick={exit}>
            Exit
          </button>
        </div>
      </section>
    </div>
  )
}

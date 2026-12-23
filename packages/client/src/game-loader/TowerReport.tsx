import type { AuthoritySnapshot, TowerSnapshot } from '@derasarium/shared'
import { useState } from 'react'
import { towerBook, towerBadges } from '../lib/towerProgress'
import './tower.css'
const modes = [
  ['Endless', 'Build as high as you can.'],
  ['Blitz', 'Race the 90-second clock.'],
  ['Tutorial', 'Learn both axes in five guided drops.'],
  ['Precision', 'Practice timing at 70% speed.'],
] as const
export function TowerMenu({ prefix, play }: { prefix: string; play: (name: string) => void }) {
  const book = towerBook(prefix),
    badges = towerBadges(book)
  return (
    <div className="st-menu">
      <div className="st-box">
        <span>STACK TOWER　/　PRACTICE</span>
        <h2>Build above the clouds</h2>
        <p>
          Tap or press Space to drop. Movement switches between X and Z. Match the edges to keep your
          footprint.
        </p>
        <div className="st-grid">
          {modes.map(([name, hint]) => {
            const best = book.bests[name]
            return (
              <button key={name} onClick={() => play(name)}>
                <strong>{name}</strong>
                {hint}
                <small>
                  {best
                    ? 'Best · ' + best.height + ' floors / ' + best.score + ' pts'
                    : name === 'Tutorial' || name === 'Precision'
                      ? 'Training · no records'
                      : 'Set a personal best'}
                </small>
              </button>
            )
          })}
        </div>
        <details>
          <summary>Scoring & controls</summary>
          <p>
            Tap the scene or Drop, or use Space, Enter or ↓. P pauses practice. Overhangs fall away. Less than
            24 units of support ends the run unless the block snaps into place within 6% of center.
          </p>
          <p>
            Each floor earns 100. Perfect adds 50, plus 25 per extra perfect up to 200. Seven in a row restore
            15 units when there’s room. Every tenth floor adds 250 and every fiftieth adds another 500. Free
            duels end after 20 seconds without a drop for that player. Tournaments use Classic single-axis
            rules.
          </p>
        </details>
        <details>
          <summary>
            Achievements · {badges.filter(([, v, t]) => v >= t).length}/{badges.length}
          </summary>
          {badges.map(([name, v, t]) => (
            <p key={name}>
              {name} · {v >= t ? '✓' : v + ' / ' + t}
            </p>
          ))}
        </details>
      </div>
    </div>
  )
}
export function TowerReport({
  s,
  mode,
  best,
  replay,
}: {
  s: TowerSnapshot
  mode: string
  best: number
  replay: TowerSnapshot[]
}) {
  const [step, setStep] = useState(replay.length - 1)
  const shot = replay[step],
    last = shot?.last
  const top = s.blocks.at(-1)!
  const record = best < top.level && ['Endless', 'Blitz'].includes(mode)
  const below = shot?.blocks.at(last?.grade === 'miss' ? -1 : -2)
  const size = below && (last?.axis === 'x' ? below.w : below.d)
  return (
    <>
      <span>
        {mode} ·{' '}
        {s.last?.grade === 'miss'
          ? 'Missed ' + (s.last.early ? 'early' : 'late')
          : mode === 'Blitz'
            ? 'Time up'
            : 'Complete'}
      </span>
      <h2>
        {record ? 'New best · ' : ''}
        {top.level} floors · {s.score.toLocaleString('en-US')} pts
      </h2>
      <p>
        {s.perfects} perfect · Best streak {s.best} · {s.recoveries} restored
      </p>
      <p>
        {Math.round(100 * s.accuracy)}% aligned · Mean error {s.meanError.toFixed(1)} units ·{' '}
        {Math.round((top.w * top.d) / 900)}% area left
      </p>
      {last && size && (
        <div className="st-analysis">
          <label>
            Drop review · Floor {last.block.level} · {last.axis.toUpperCase()} · {last.grade} +{last.points}
            <div className="st-track">
              <i style={{ left: 50 + last.offset / 10 + '%', width: size / 10 + '%' }} />
              <i style={{ width: size / 10 + '%' }} />
            </div>
            {Math.abs(last.offset).toFixed(1)} units {last.early ? 'early' : 'late'} · {step + 1}/
            {replay.length}
            <input
              type="range"
              aria-label="Review drop"
              min="0"
              max={replay.length - 1}
              value={step}
              onChange={(e) => setStep(+e.target.value)}
            />
          </label>
        </div>
      )}
    </>
  )
}
export function TowerDuelReport({ frame }: { frame: AuthoritySnapshot }) {
  const s = frame.stack,
    r = frame.stackRival
  if (!s || !r) return null
  return (
    <div className="st-comparison">
      <strong>You {s.score.toLocaleString('en-US')} pts · {r.name} {r.score.toLocaleString('en-US')} pts</strong>
      <p>Floors · Perfects · Best streak · Alignment</p>
      <p>
        You　{s.blocks.at(-1)!.level} · {s.perfects} · {s.best} · {Math.round(s.accuracy * 100)}%
      </p>
      <p>
        {r.name}　{r.height} · {r.perfects} · {r.best} · {Math.round(r.accuracy * 100)}%
      </p>
      <p>
        {s.last?.grade === 'miss'
          ? 'Missed ' + (s.last.early ? 'early' : 'late')
          : s.over && frame.ticksRemaining
            ? 'No drop for 20 seconds'
            : !frame.ticksRemaining
              ? 'Time up'
              : ''}
      </p>
    </div>
  )
}

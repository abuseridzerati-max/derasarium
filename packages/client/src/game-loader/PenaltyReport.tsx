import { useEffect, useRef, useState } from 'react'
import type {
  PenaltyClashKickRecord as Kick,
  PenaltyClashSeat as Seat,
  PenaltyClashEndedPayload,
} from '@derasarium/shared'
import type { Training } from '@derasarium/games/penalty-clash/engine'
import { sampleShotPosition } from '@derasarium/games/penalty-clash/rules'
import { penaltyProgress } from '../lib/penaltyProgress'
import { progressPrefix } from '../lib/playerProgress'
import './penalty.css'
export function PenaltyMenu({
  play,
  identity,
}: {
  play: (m: Training, d: number) => void
  identity: string | null
}) {
  const [level, set] = useState(1)
  const records = identity ? penaltyProgress(progressPrefix(identity)) : []
  const choices: [Training, string][] = [
    ['Shootout', 'Quick shootout'],
    ['Tutorial', 'Learn to play'],
    ['Pressure', 'Pressure training'],
    ['Shooting', 'Shooting drills'],
    ['Goalkeeping', 'Keeper drills'],
  ]
  return (
    <div className="pc-menu">
      <article>
        <small>Training ground</small>
        <h2>Penalty Clash</h2>
        <p>Five kicks each. Take turns in goal. Tied? Win a pair in sudden death.</p>
        <p>
          Aim with the arrows or tap the goal. Hold for power, release, then tap when the meter reaches gold.
          In goal, swipe or tap to dive.
        </p>
        <label>
          Opponent
          <select value={level} onChange={(e) => set(+e.target.value)}>
            {['Beginner', 'Amateur', 'Professional', 'Elite'].map((v, i) => (
              <option value={i} key={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div className="pc-tiles">
          {choices.map(([m, t]) => (
            <button
              key={m}
              className={m === 'Shootout' ? 'pc-primary' : ''}
              onClick={() => play(m, m === 'Tutorial' ? 0 : level)}
            >
              {t}
            </button>
          ))}
        </div>
        <p>● Goal · ◆ Saved · × Miss. Drills · Get three of five. Pressure · One pair, then sudden death.</p>
        <small>
          {records[9]?.value ?? 0} wins · Best saves {records[4]?.value ?? 0} ·{' '}
          {records.filter((a) => a.value >= a.target).length}/10 badges
        </small>
      </article>
    </div>
  )
}
function Replay({ k }: { k: Kick }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let dead = false,
      id = 0,
      close: (() => void) | undefined
    void import('@derasarium/games/penalty-clash/scene').then(({ Stadium }) => {
      if (dead || !ref.current) return
      const scene = new Stadium(ref.current),
        start = performance.now()
      close = () => scene.dispose()
      const draw = (ts: number) => {
        const t = Math.min(1, (ts - start) / 2600)
        const ball = sampleShotPosition(k.trajectory, Math.min(1, t * 1.14))
        scene.draw({
          phase: 'replay',
          keeper: false,
          stance: k.keeperStartX,
          aim: null,
          power: k.trajectory.power,
          run: 1,
          ball,
          dive: {
            x: k.diveReachX,
            y: k.diveReachY,
            t: Math.max(
              0,
              Math.min(
                1,
                (ball.t * k.trajectory.flightMs - k.diveElapsedMs) /
                  Math.max(1, Math.min(350, k.trajectory.flightMs - k.diveElapsedMs)),
              ),
            ),
          },
          record: k,
          replay: t,
          reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          won: false,
          home: k.shooter === 'p1',
        })
        if (t < 1) id = requestAnimationFrame(draw)
      }
      id = requestAnimationFrame(draw)
    })
    return () => {
      dead = true
      cancelAnimationFrame(id)
      close?.()
    }
  }, [k])
  return <div className="pc-highlight" ref={ref} />
}
export function LiveReport({ ended, seat }: { ended: PenaltyClashEndedPayload; seat: Seat }) {
  return (
    <PenaltyReport
      history={ended.history}
      seat={seat}
      won={ended.winnerSeat === seat}
      title={!ended.winnerSeat ? 'Draw' : undefined}
      opponent={seat === 'p1' ? ended.p2.username : ended.p1.username}
      reason={ended.reason}
    />
  )
}
export function PenaltyReport({
  history,
  seat,
  won,
  title,
  opponent = 'Opponent',
  reason,
}: {
  history: Kick[]
  seat: Seat
  won: boolean
  title?: string
  opponent?: string
  reason?: string | null
}) {
  const [pick, set] = useState<Kick>()
  const own = history.filter((k) => k.shooter === seat),
    other = history.filter((k) => k.shooter !== seat)
  const goals = (a: Kick[]) => a.filter((k) => k.scored).length
  const saves = (a: Kick[]) => a.filter((k) => k.outcome.includes('save')).length
  const perfect = (a: Kick[]) => a.filter((k) => !k.timedOut && k.trajectory.timingGrade === 'perfect').length
  const accuracy = (a: Kick[]) =>
    a.length ? Math.round(((goals(a) + saves(a)) * 100) / a.length) + '%' : '—'
  const last = history.at(-1)
  const best = (a: Kick[]) => [...a].sort((a, b) => Number(b.dramatic) - Number(a.dramatic))[0]
  const goal = best(history.filter((k) => k.scored)),
    save = best(history.filter((k) => k.outcome.includes('save')))
  const decisive = reason !== 'forfeit' && reason !== 'disconnect' && !title
  return (
    <article className="pc-report">
      <small>
        {title ?? (won ? 'Victory' : 'Defeat')} · {reason?.replaceAll('_', ' ') ?? 'Training'}
      </small>
      <h2>
        {goals(own)} – {goals(other)}
      </h2>
      <table>
        <thead>
          <tr>
            <th>You</th>
            <th>Match stats</th>
            <th>{opponent}</th>
          </tr>
        </thead>
        <tbody>
          {[
            [goals(own), 'Goals', goals(other)],
            [saves(other), 'Saves', saves(own)],
            [accuracy(own), 'On target', accuracy(other)],
            [perfect(own), 'Perfect kicks', perfect(other)],
          ].map((r) => (
            <tr key={r[1]}>
              {r.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!history.length ? null : pick && !pick.timedOut ? (
        <Replay k={pick} />
      ) : (
        <div className="pc-map">
          {history
            .filter((k) => !k.timedOut)
            .map((k) => (
              <button
                key={k.kickIndex}
                data-goal={k.scored}
                onClick={() => set(k)}
                style={{
                  left: Math.min(108, Math.max(-8, (k.trajectory.targetX + 1) * 50)) + '%',

                  top: Math.max(-9, (1 - k.trajectory.targetY) * 100) + '%',
                }}
              >
                {k.kickIndex + 1}
              </button>
            ))}
        </div>
      )}
      <p>
        {pick
          ? 'Kick ' +
            (pick.kickIndex + 1) +
            ' · ' +
            (pick.shooter === seat ? 'You' : opponent) +
            ' · ' +
            (pick.timedOut
              ? 'Timed out'
              : pick.outcome.replaceAll('_', ' ') + ' · ' + pick.trajectory.timingGrade)
          : history.length ? 'Select a kick to review it · Green marks goals' : 'Match ended before the first kick'}
      </p>
      <div className="pc-actions">
        {pick && <button onClick={() => set(undefined)}>Shot map</button>}
        {goal && <button onClick={() => set(goal)}>Best goal</button>}
        {save && <button onClick={() => set(save)}>Best save</button>}
        {last && decisive && <button onClick={() => set(last)}>Decisive kick</button>}
      </div>
      <div className="pc-actions">
        {history.map((k) => (
          <button key={k.kickIndex} onClick={() => set(k)}>
            {k.kickIndex + 1} · {k.timedOut ? 'Time' : k.outcome.replaceAll('_', ' ')}
          </button>
        ))}
      </div>
    </article>
  )
}

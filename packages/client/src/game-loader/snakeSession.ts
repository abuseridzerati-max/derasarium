import { NeonSnakeEngine, type SnakeDirection } from '@derasarium/games/neon-snake/engine'
import type { Tape, RecordRun } from '../lib/snakeProgress'
import type { AuthoritySnapshot } from '@derasarium/shared'
export const lessons = [
  ['First turn', 'Turn up or down with arrows, WASD, swipe or the pad.'],
  ['First bite', 'Follow the red apple. Each one adds a segment and 100 points.'],
  ['Wall escape', 'Turn before the edge and survive for 4 seconds.'],
  ['Tight corner', 'Steer up then left around the coil to reach the apple.'],
  ['Double turn', 'Queue Up then Left before the next step. Head left within 3 steps.'],
  ['Follow the tail', 'Turn up into the gap where your tail is moving away.'],
  ['Gold rush', 'Chase the gold apple for 300 points before the ring runs out.'],
  ['High speed', 'Steer at full speed for 10 seconds.'],
  ['Temple trial', 'Survive a complete two-minute round.'],
]
export function initial(t: Tape) {
  const g = new NeonSnakeEngine(t.seed, t)
  const i = t.lesson
  if (i === undefined || i === 8) return g
  if (i === 1) g.food = { x: 10, y: 5 }
  if (i === 2) {
    g.snake = g.snake.map((p) => ({ ...p, x: p.x + 16 }))
    g.food = { x: 25, y: 4 }
  }
  if (i === 3 || i === 5) {
    g.snake = [
      [10, 9],
      [9, 9],
      [8, 9],
      [8, 10],
      [9, 10],
      [10, 10],
      [11, 10],
      [11, 9],
      [11, 8],
      [11, 7],
      [10, 7],
      [9, 7],
      [8, 7],
      [8, 8],
      [9, 8],
    ].map(([x, y]) => ({ x, y }))
    if (i === 5) g.snake.push({ x: 10, y: 8 })
    g.food = { x: 6, y: 8 }
  }
  if (i === 6) {
    g.food = { x: 1, y: 2 }
    g.bonusFood = { x: 10, y: 4 }
    g.bonusFoodTicks = 360
  }
  return g
}
export function lessonState(g: NeonSnakeEngine, t: Tape) {
  if (t.lesson === undefined) return ''
  if (g.gameOver) return g.endCause === 'time' ? 'Lesson complete' : 'Try again'
  const i = t.lesson
  if (
    [
      g.direction !== 'right',
      g.orbsEaten > 0,
      g.tickCount >= 240,
      g.orbsEaten > 0,
      // The lesson starts on the first accepted turn. Both commands must
      // arrive before that turn executes, even if the route looks identical.
      g.direction === 'left' &&
        t.events[0]?.dir === 'up' &&
        t.events[1]?.dir === 'left' &&
        t.events[1].tick < g.stepIntervalTicks,
      g.snake[0].y === 8,
      g.bonusEaten > 0,
      g.tickCount >= 600,
      false,
    ][i]
  )
    return 'Lesson complete'
  return (i === 4 && g.tickCount >= 3 * g.stepIntervalTicks) || (i === 6 && !g.bonusFood) ? 'Try again' : ''
}
export function playback(t: Tape) {
  let g = initial(t),
    i = 0
  function seek(to: number) {
    if (g.tickCount > to) {
      g = initial(t)
      i = 0
    }
    while (g.tickCount < to && !g.gameOver) {
      while (t.events[i] && t.events[i].tick <= g.tickCount) g.queueTurn(t.events[i++].dir)
      g.update(1 / 60, {})
    }
    // A pause can save commands between ticks, before their first update.
    while (!g.gameOver && t.events[i]?.tick === g.tickCount) g.queueTurn(t.events[i++].dir)
    return g
  }
  return seek
}
export function markers(t: Tape) {
  const seek = playback(t),
    marks: { tick: number; text: string }[] = []
  let score = 0,
    speed = seek(0).stepIntervalTicks
  for (let n = 1; n <= t.ticks; n++) {
    const g = seek(n)
    if (g.score > score) marks.push({ tick: n, text: g.score - score === 300 ? 'Gold' : 'Apple' })
    if (speed !== g.stepIntervalTicks) marks.push({ tick: n, text: 'Speed up' })
    score = g.score
    speed = g.stepIntervalTicks
    if (g.gameOver) {
      marks.push({ tick: n, text: reason(g.endCause) })
      break
    }
  }
  return marks
}
export function reason(c?: string | null) {
  return (
    (
      {
        wall: 'Hit the wall',
        body: 'Hit your body',
        time: 'Time complete',
        no_space: 'Temple filled',
      } as Record<string, string>
    )[c ?? ''] ??
    c ??
    'Finished'
  )
}
export function duelRecord(f: AuthoritySnapshot, outcome: string): RecordRun | undefined {
  if (!f.snakeHistory || f.snakeSeed === undefined || !f.snakeDurationMs) return
  return {
    id: f.sessionId,
    mode: 'Duel',
    score: f.score,
    apples: f.orbsEaten ?? 0,
    gold: f.bonusEaten ?? 0,
    speed: 60 / (f.stepIntervalTicks ?? 9),
    cause: f.snakeEndCause ?? 'Finished',
    outcome,
    tape: {
      seed: f.snakeSeed,
      events: f.snakeHistory,
      ticks: f.tickCount,
      durationSec: f.snakeDurationMs / 1000,
    },
  }
}
export const keys: Record<string, SnakeDirection> = {
  ArrowUp: 'up',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowDown: 'down',
  KeyA: 'left',
  KeyS: 'down',
  KeyD: 'right',
  KeyW: 'up',
}

import { createSeededRandom, type TowerBlock, type TowerPlacement, type TowerSnapshot } from '@derasarium/shared'

const BASE_SIZE = 300
const MIN_SIZE = 24
const BLOCK_WINDOW = 32
const RECOVERY_SIZE = 15

type Axis = TowerSnapshot['axis']
const dimension = (axis: Axis) => axis === 'x' ? 'w' : 'd'
const travel = (size: number) => Math.min(BASE_SIZE, size + 36)

interface Motion {
  active: TowerBlock
  axis: Axis
  velocity: number
  tick: number
}

function projectMotion(motion: Motion, top: TowerBlock, tick: number): Motion {
  const { axis, active, velocity } = motion
  const limit = travel(top[dimension(axis)])
  const length = 2 * limit
  const offset = active[axis] - top[axis] + limit
  const phase = (velocity > 0 ? offset : 2 * length - offset) + Math.abs(velocity) * (tick - motion.tick)
  const wrapped = ((phase % (2 * length)) + 2 * length) % (2 * length)
  const forward = wrapped < length
  const position = (forward ? wrapped : 2 * length - wrapped) - limit
  return {
    active: { ...active, [axis]: top[axis] + position },
    axis,
    velocity: Math.abs(velocity) * (forward ? 1 : -1),
    tick,
  }
}

/** The active block moves along its current axis, reflecting at the ends of its lane. */
export function projectBlock(snapshot: TowerSnapshot, tick: number): TowerBlock {
  if (snapshot.over || tick === snapshot.tick) return { ...snapshot.active }
  return projectMotion(snapshot, snapshot.blocks.at(-1)!, tick).active
}

export class TowerRun {
  private readonly speedScale: number
  private readonly recovery: boolean
  private readonly random: () => number
  private readonly blocks: TowerBlock[] = [{ x: 0, z: 0, w: BASE_SIZE, d: BASE_SIZE, level: 0 }]
  private motion: Motion
  private tick = 0
  private score = 0
  private perfects = 0
  private streak = 0
  private best = 0
  private recoveries = 0
  private errorSum = 0
  private relativeErrorSum = 0
  private finished = false
  private last?: TowerPlacement

  constructor(seed: number, speedScale = 1, recovery = true) {
    this.speedScale = Number.isFinite(speedScale) && speedScale > 0 ? speedScale : 1
    this.recovery = recovery
    this.random = createSeededRandom(seed).stream('stack-tower-v2')
    this.motion = this.spawn()
  }

  private get top() { return this.blocks.at(-1)! }
  get level() { return this.motion.active.level }
  get over() { return this.finished }

  private spawn(): Motion {
    const top = this.top
    const level = top.level + 1
    const axis = level % 2 === 1 ? 'x' : 'z'
    const size = top[dimension(axis)]
    const direction = this.random() < 0.5 ? 1 : -1
    const pace = 5.5 + 4 * (1 - Math.exp(-(level - 1) / 35))
    // Keep the center window reachable at 60 Hz even after repeated trims.
    const speed = Math.min(pace * this.speedScale, size * Math.min(1, this.speedScale) / 10)
    return {
      active: { ...top, [axis]: top[axis] - direction * travel(size), level },
      axis,
      velocity: direction * speed,
      tick: this.tick,
    }
  }

  step(drop = false): void {
    if (this.finished) return
    if (drop) this.placeAt(this.tick)
    if (!this.finished) this.tick++
  }

  end(): void { this.finished = true }

  /** Resolve a drop on this block. The duel validates the accepted tick first. */
  placeAt(tick: number): boolean {
    if (this.finished || !Number.isSafeInteger(tick) || tick < this.motion.tick || tick > this.tick) return false
    const { active, axis, velocity } = projectMotion(this.motion, this.top, tick)
    const sizeKey = dimension(axis)
    const size = this.top[sizeKey]
    const offset = active[axis] - this.top[axis]
    const error = Math.abs(offset)
    const ratio = error / size
    const early = offset * velocity < 0
    if (size - error < MIN_SIZE && ratio > 0.06) {
      this.last = { block: active, offset, early, axis, grade: 'miss', points: 0, recovered: false }
      this.motion = { active, axis, velocity: 0, tick: this.tick }
      this.streak = 0
      this.end()
      return true
    }
    const perfect = ratio <= 0.06
    const grade = perfect ? 'perfect' : ratio <= 0.15 ? 'excellent' : ratio <= 0.32 ? 'good' : ratio <= 0.58 ? 'close' : 'critical'
    const block = { ...this.top, level: active.level }
    let trim: TowerBlock | undefined
    if (perfect) {
      this.perfects++
      this.streak++
      this.best = Math.max(this.best, this.streak)
    } else {
      this.streak = 0
      block[axis] += offset / 2
      block[sizeKey] -= error
      trim = { ...active, [axis]: block[axis] + Math.sign(offset) * size / 2, [sizeKey]: error }
    }
    const recoveryDimension = block.w <= block.d ? 'w' : 'd'
    const recovered = this.recovery && this.streak > 0 && this.streak % 7 === 0 &&
      block[recoveryDimension] <= BASE_SIZE - RECOVERY_SIZE
    if (recovered) {
      block[recoveryDimension] += RECOVERY_SIZE
      this.recoveries++
    }
    let points = 100
    if (perfect) points += 50 + Math.min(200, 25 * (this.streak - 1))
    if (block.level % 10 === 0) points += 250
    if (block.level % 50 === 0) points += 500
    this.errorSum += error
    this.relativeErrorSum += ratio
    this.score += points
    this.last = { block, offset, grade, points, axis, trim, early, recovered }
    this.blocks.push(block)
    if (this.blocks.length > BLOCK_WINDOW) this.blocks.shift()
    this.motion = this.spawn()
    return true
  }

  snapshot(): TowerSnapshot {
    const { active, axis, velocity } = this.finished && this.last?.grade === 'miss'
      ? this.motion
      : projectMotion(this.motion, this.top, this.tick)
    return {
      blocks: this.blocks.map(block => ({ ...block })),
      active: { ...active },
      axis, velocity, tick: this.tick,
      score: this.score, perfects: this.perfects, streak: this.streak, best: this.best,
      recoveries: this.recoveries, accuracy: this.top.level ? 1 - this.relativeErrorSum / this.top.level : 0,
      meanError: this.top.level ? this.errorSum / this.top.level : 0,
      over: this.finished,
      last: this.last && { ...this.last, block: { ...this.last.block }, trim: this.last.trim && { ...this.last.trim } },
    }
  }
}


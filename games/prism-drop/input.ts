import type { PrismDropInput } from './engine'

export type PrismCommand = Exclude<keyof PrismDropInput, 'softDropTap'>
type HorizontalCommand = 'moveLeft' | 'moveRight'

export const PRISM_DAS_TICKS = 9
export const PRISM_ARR_TICKS = 3
export const PRISM_QUEUE_LIMIT = 24

function horizontal(command: PrismCommand): command is HorizontalCommand {
  return command === 'moveLeft' || command === 'moveRight'
}

/** Consumes one ordered command per simulation tick or network packet. */
export class PrismDropControls {
  private readonly queue: PrismCommand[] = []
  private readonly sources = new Map<string, PrismCommand>()
  private direction: HorizontalCommand | undefined
  steady = false
  private tick = 0
  private repeatAt = 0

  tap(command: PrismCommand) {
    if (this.queue.length < PRISM_QUEUE_LIMIT) this.queue.push(command)
  }

  press(source: string, command: PrismCommand) {
    if (this.sources.has(source)) return
    const alreadySoftDropping = command === 'softDrop' && this.softDropping
    this.sources.set(source, command)
    if (horizontal(command)) {
      if (this.direction !== command) this.switchDirection(command)
    } else if (!alreadySoftDropping) {
      this.tap(command)
    }
  }

  release(source: string) {
    const command = this.sources.get(source)
    if (command === undefined) return
    this.sources.delete(source)
    if (command !== this.direction) return
    const remaining = [...this.sources.values()].find(value => value === command)
    if (remaining) return
    this.switchDirection([...this.sources.values()].reverse().find(horizontal))
  }

  private switchDirection(direction?: HorizontalCommand) {
    this.direction = direction
    this.repeatAt = this.tick + (this.steady ? 13 : PRISM_DAS_TICKS)
    if (direction) this.tap(direction)
  }

  advance(tick: number) {
    if (tick <= this.tick) return
    this.tick = tick
    if (this.direction && tick >= this.repeatAt) {
      // Avoid building a backlog of repeats after stalling or while discrete actions wait.
      if (this.queue.length === 0) this.tap(this.direction)
      const interval = this.steady ? 5 : PRISM_ARR_TICKS
      this.repeatAt += (1 + Math.floor((tick - this.repeatAt) / interval)) * interval
    }
  }

  take(): PrismCommand | undefined {
    return this.queue.shift()
  }

  get softDropping() {
    return [...this.sources.values()].includes('softDrop')
  }

  frame(command = this.take()): PrismDropInput {
    return {
      softDrop: this.softDropping,
      ...(command ? { [command === 'softDrop' ? 'softDropTap' : command]: true } : {}),
    }
  }

  clear() {
    this.queue.length = 0
    this.sources.clear()
    this.direction = undefined
    this.repeatAt = 0
  }
}

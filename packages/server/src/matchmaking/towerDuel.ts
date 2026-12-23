import { TowerRun } from '@derasarium/games/stack-tower/rules'
import { STACK_DUEL_VERSION, type AuthorityControls, type AuthoritySnapshot } from '@derasarium/shared'

const TICKS_PER_SECOND = 60
const READY_TIMEOUT_MS = 15_000
const COUNTDOWN_MS = 3_000
const FRAME_INTERVAL_MS = 48
const FRAME_LIFETIME_MS = 500
const INACTIVE_TICKS = 20 * TICKS_PER_SECOND
const MAX_TAP_LAG_TICKS = 12
const CONTROL_KEYS = new Set([
  'sessionId', 'instanceId', 'matchId', 'gameId', 'version', 'nonce',
  'epoch', 'seq', 'snapshot', 'drop', 'stackLevel', 'stackTick',
])

interface CitedFrame {
  sentAt: number
  tick: number
  level: number
  active: boolean
}

function makeSeat(seed: number) {
  return {
    run: new TowerRun(seed),
    frames: new Map<number, CitedFrame>(),
    ready: false,
    epoch: 1,
    lastSeq: 0,
    lastActionTick: 0,
    ack: undefined as number | undefined,
  }
}

export class TowerDuel {
  private readonly seats: ReturnType<typeof makeSeat>[]
  private readonly id: string
  private readonly names: string[]
  private readonly created: number
  private readonly finishGraceTicks: number
  private start: number | null = null
  private tick = 0
  private endTick: number
  private firstFinish = false
  private frameSeq = 0
  private lastFrame = -Infinity
  private frameDirty = false
  private done = false

  constructor(
    id: string,
    seed: number,
    names: string[],
    created = performance.now(),
    finishGraceSec?: number,
    durationSec = 90,
  ) {
    this.id = id
    this.names = names
    this.created = created
    this.seats = [makeSeat(seed), makeSeat(seed)]
    this.endTick = durationSec * TICKS_PER_SECOND
    this.finishGraceTicks = (finishGraceSec ?? durationSec) * TICKS_PER_SECOND
  }

  rebind(i: number): void {
    const seat = this.seats[i]
    if (!seat || this.done) return
    seat.epoch++
    seat.frames.clear()
    seat.lastSeq = 0
    if (!seat.run.over) seat.ack = undefined
    if (this.start === null) seat.ready = false
    this.frameDirty = true
  }

  accept(i: number, p: AuthorityControls, now = performance.now()): void {
    const seat = this.seats[i]
    if (!seat || !p || this.done || seat.run.over ||
      p.matchId !== this.id || p.sessionId !== this.id || p.instanceId !== this.id ||
      p.version !== STACK_DUEL_VERSION || p.gameId !== 'stack-tower' || p.nonce !== '' ||
      p.epoch !== seat.epoch || !Number.isSafeInteger(p.seq) || p.seq <= seat.lastSeq ||
      !Number.isSafeInteger(p.snapshot) || Object.keys(p).some(key => !CONTROL_KEYS.has(key))) return
    const cited = seat.frames.get(p.snapshot)
    if (!cited || now < cited.sentAt || now - cited.sentAt > FRAME_LIFETIME_MS) return

    if (p.drop === undefined || p.drop === false) {
      if (this.start !== null || now - this.created >= READY_TIMEOUT_MS ||
        p.stackLevel !== undefined || p.stackTick !== undefined) return
      seat.lastSeq = p.seq
      seat.ready = true
      return
    }
    if (p.drop !== true || this.start === null || now < this.start ||
      !cited.active || p.stackLevel !== cited.level || p.stackLevel !== seat.run.level) return

    const receivedTick = this.tickAt(now)
    const tapTick = p.stackTick
    if (tapTick === undefined || !Number.isSafeInteger(tapTick) ||
      tapTick < cited.tick || tapTick < receivedTick - MAX_TAP_LAG_TICKS ||
      tapTick > receivedTick || receivedTick >= this.endTick) return

    this.sync(receivedTick)
    if (!seat.run.placeAt(tapTick)) return
    seat.lastSeq = p.seq
    seat.lastActionTick = this.tick
    seat.ack = p.seq
    this.frameDirty = true
    this.handleFinish()
  }

  private tickAt(now: number): number {
    return Math.max(0, Math.floor(((now - this.start!) * TICKS_PER_SECOND) / 1000))
  }

  private handleFinish(): void {
    if (this.firstFinish || !this.seats.some(seat => seat.run.over)) return
    this.firstFinish = true
    this.endTick = Math.min(this.endTick, this.tick + this.finishGraceTicks)
    this.frameDirty = true
  }

  private sync(target: number): void {
    if (this.seats.every(seat => seat.run.over)) return
    while (this.tick < target && this.tick < this.endTick) {
      this.tick++
      for (const seat of this.seats) {
        if (!seat.run.over) {
          seat.run.step()
          if (this.tick - seat.lastActionTick >= INACTIVE_TICKS) seat.run.end()
        }
      }
      this.handleFinish()
      if (this.seats.every(seat => seat.run.over)) return
    }
    if (this.tick >= this.endTick) {
      for (const seat of this.seats) seat.run.end()
    }
  }

  advance(now = performance.now()) {
    if (this.done) return
    if (this.start === null) {
      if (this.seats.every(seat => seat.ready)) this.start = now + COUNTDOWN_MS
      else if (now - this.created >= READY_TIMEOUT_MS) {
        this.done = true
        return { timeout: true as const }
      }
    }
    const playing = this.start !== null && now >= this.start
    if (playing) this.sync(this.tickAt(now))
    this.done = this.seats.every(seat => seat.run.over)
    if (!this.done && !this.frameDirty && now - this.lastFrame < FRAME_INTERVAL_MS) return
    this.lastFrame = now
    this.frameDirty = false
    const seq = ++this.frameSeq
    const wall = Date.now()
    const startAt = this.start === null ? null : Math.round(wall + this.start - now)
    const ticksRemaining = this.endTick - this.tick
    const stacks = this.seats.map(seat => seat.run.snapshot())
    const frames = this.seats.map((seat, i): AuthoritySnapshot => {
      const stack = stacks[i]
      const rival = stacks[1 - i]
      const active = playing && !stack.over
      seat.frames.set(seq, { sentAt: now, tick: stack.tick, level: stack.active.level, active })
      for (const [key, cited] of seat.frames) {
        if (now - cited.sentAt > FRAME_LIFETIME_MS) seat.frames.delete(key)
      }
      return {
        sessionId: this.id, epoch: seat.epoch, createdAt: Math.round(wall + this.created - now),
        emittedAt: wall, serverTime: wall, seq, startAt,
        deadline: startAt === null ? null : startAt + Math.round(this.endTick * 1000 / TICKS_PER_SECOND),
        state: stack.over ? 'COMPLETED' : playing ? 'ACTIVE' : 'READY',
        tickCount: this.tick, score: stack.score, gameOver: stack.over, ticksRemaining,
        stack, stackAck: seat.ack,
        stackRival: {
          name: this.names[1 - i], score: rival.score, height: rival.blocks.at(-1)!.level,
          finished: rival.over, blocks: rival.blocks.map(block => ({ ...block })),
          perfects: rival.perfects, best: rival.best, accuracy: rival.accuracy,
        },
      }
    })
    return { frames, done: this.done }
  }
}


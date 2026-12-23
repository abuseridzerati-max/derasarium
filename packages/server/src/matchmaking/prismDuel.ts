import { PRISM_DUEL_VERSION, type AuthorityControls, type AuthoritySnapshot } from '@derasarium/shared'
import { getServerGamePlugin } from '../games/registry'

const plugin = getServerGamePlugin('prism-drop')!

// Both seats use the competition plugin. Only the locked grid and public
// counters cross seats. Never forward the opponent's binding or queue.
export function prismRival(
  name: string,
  state: ReturnType<typeof plugin.createState>,
): AuthoritySnapshot['pdRival'] {
  const { engine } = state
  return {
    name,
    score: engine.score,
    lines: engine.linesCleared,
    finished: engine.gameOver,
    board: engine.board.slice(),
  }
}

function seat(seed: number) {
  const state = plugin.createState(seed)
  state.engine.twistBonus = true
  return { state, times: new Map<number, number>(), ready: false, epoch: 1 }
}

export class PrismDuel {
  private seats
  private start: number | null = null
  private ticks = 0
  private endTick = 120 * 60
  private firstFinish = false
  private seq = 0
  private lastFrame = -Infinity
  private done = false
  constructor(
    private id: string,
    seed: number,
    private names: string[],
    private created = performance.now(),
    private finishGraceSec = 120,
  ) {
    this.seats = [seat(seed), seat(seed)]
  }

  rebind(i: number) {
    const s = this.seats[i]
    s.epoch++
    s.times.clear()
    plugin.resetControls(s.state, true)
  }

  accept(i: number, p: AuthorityControls, now = performance.now()) {
    const s = this.seats[i]
    if (
      this.done ||
      p.matchId !== this.id ||
      p.version !== PRISM_DUEL_VERSION ||
      p.epoch !== s.epoch ||
      !s.times.has(p.snapshot) ||
      Object.keys(p).some((k) => !plugin.allowedControlKeys.includes(k))
    )
      return
    if (s.state.engine.gameOver) return
    try {
      plugin.applyInput(s.state, p, now, s.times)
    } catch {
      return
    }
    s.ready = true
    if (this.start === null || now < this.start) plugin.resetControls(s.state)
  }

  advance(now = performance.now()) {
    if (this.done) return
    if (this.start === null) {
      if (this.seats.every((s) => s.ready)) this.start = now + 3000
      else if (now - this.created > 15000) {
        this.done = true
        return { timeout: true as const }
      }
    }
    const playing = this.start !== null && now >= this.start
    const target = playing ? Math.min(7200, Math.floor(((now - this.start!) * 60) / 1000)) : 0
    let finishedNow = false
    while (this.ticks < target && this.ticks < this.endTick) {
      this.ticks++
      for (const s of this.seats) if (!s.state.engine.gameOver) plugin.tick(s.state, 1 / 60, now)
      // Finish grace starts on the first top-out. A longer grace never
      // extends Blitz. Both scores are server-owned at the effective deadline.
      if (!this.firstFinish && this.seats.some(s => s.state.engine.gameOver)) {
        this.firstFinish = finishedNow = true
        this.endTick = Math.min(this.endTick, this.ticks + this.finishGraceSec * 60)
        for (const seat of this.seats) {
          if (!seat.state.engine.gameOver) seat.state.engine.ticksRemaining = this.endTick - this.ticks
        }
      }
      if (this.seats.every(s => s.state.engine.gameOver)) break
    }
    this.done = this.seats.every((s) => s.state.engine.gameOver)
    if (!this.done && !finishedNow && now - this.lastFrame < 48) return
    this.lastFrame = now
    const seq = ++this.seq
    const wall = Date.now()
    const startAt = this.start === null ? null : Math.round(wall + this.start - now)
    const frames = this.seats.map((s, i) => {
      s.times.set(seq, now)
      for (const [n, t] of s.times) if (now - t > 500) s.times.delete(n)
      const frame = plugin.serializeSnapshot(s.state, {
        sessionId: this.id,
        epoch: s.epoch,
        createdAt: wall,
        emittedAt: wall,
        seq,
        serverTime: wall,
        startAt,
        deadline: startAt === null ? null : startAt + Math.round(this.endTick * 1000 / 60),
        state: s.state.engine.gameOver ? 'COMPLETED' : playing ? 'ACTIVE' : 'READY',
        tickCount: this.ticks,
        score: 0,
        gameOver: false,
        pdRival: prismRival(this.names[1 - i], this.seats[1 - i].state),
      })
      // Spectators see the clock of the seat still playing.
      frame.ticksRemaining = this.endTick - this.ticks
      return frame
    })
    return { frames, done: this.done }
  }
}

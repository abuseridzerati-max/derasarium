import type { GameModule, GameMode, GameModuleFactory, GameOverPayload } from '@derasarium/shared'
import { PenaltyClashEngine, type Training } from './engine'
import type { arena } from './pitch'
export class PenaltyClashModule extends EventTarget implements GameModule {
  private engine!: PenaltyClashEngine
  private host!: HTMLElement
  private canvas!: HTMLCanvasElement
  private observer?: ResizeObserver
  private timer?: ReturnType<typeof setTimeout>
  private raf = 0
  private view?: ReturnType<typeof arena>
  private dead = false
  private paused = false
  private last = 0
  private time = 0
  private intro = 1800
  init(container: HTMLElement, _mode: GameMode, _socket: WebSocket | null, seed: number) {
    this.host = container
    this.engine = new PenaltyClashEngine(
      seed,
      (container.dataset?.training as Training) || 'Shootout',
      Number(container.dataset?.difficulty ?? 1),
    )
    this.canvas = document.createElement('canvas')
    this.canvas.width = 1280
    this.canvas.height = 720
    this.canvas.style.cssText = 'width:100%;height:100%;object-fit:contain'
    container.appendChild(this.canvas)
    this.engine.resize(1280, 720)
    this.observer = new ResizeObserver((entries) => {
      if (entries.some((e) => e.contentRect.width && e.contentRect.height)) this.engine.resize(1280, 720)
    })
    this.observer.observe(container)
  }
  start() {
    if (this.dead || this.timer !== undefined) return
    this.timer = setTimeout(async () => {
      if (this.dead) return
      const ctx = this.canvas.getContext('2d')
      if (ctx) this.engine.render(ctx)
      const { arena } = await import('./pitch')
      if (this.dead) return
      this.canvas.remove()
      this.view = arena(
        this.host,
        (a, x, y) => this.engine.act(a, x, y),
        this.engine.mode,
        () => this.pause(),
      )
      this.engine.state.phase = 'countdown'
      this.engine.state.phaseDeadlineMs = this.intro
      this.last = performance.now()
      this.raf = requestAnimationFrame(this.frame)
      document.addEventListener('visibilitychange', this.visibility)
    }, 0)
  }
  private visibility = () => {
    if (document.hidden && !this.paused) this.pause()
  }
  private frame = (now: number) => {
    if (this.dead || this.paused) return
    this.time += Math.min(100, now - this.last)
    this.last = now
    const e = this.engine
    while (this.time >= 1000 / 60) {
      this.time -= 1000 / 60
      if (e.state.phase === 'countdown') {
        e.state.serverTimeMs += 1000 / 60
        if (e.state.serverTimeMs >= this.intro) e.reset()
      } else e.update(1 / 60)
    }
    this.view?.draw(e.state)
    if (!e.gameOver) {
      this.raf = requestAnimationFrame(this.frame)
      return
    }
    const s = e.state
    const detail: GameOverPayload = {
      reason: 'completed',
      durationMs: Math.round(s.serverTimeMs),
      seed: e.seed,
      score: e.score,
      practiceOutcome: {
        game: 'penalty-clash',
        won: s.winnerSeat === 'p1',
        goals: e.p1Goals,
        opponentGoals: e.p2Goals,
        saves: s.you.saves,
        cause: s.endReason,
        history: e.history,
      },
    }
    this.dispatchEvent(new CustomEvent('gameOver', { detail }))
  }
  pause() {
    if (!this.view || this.dead || this.engine.gameOver) return
    this.paused = !this.paused
    this.view.pause(this.paused)
    if (this.paused) cancelAnimationFrame(this.raf)
    else {
      this.last = performance.now()
      this.raf = requestAnimationFrame(this.frame)
    }
  }
  destroy() {
    this.dead = true
    if (this.timer !== undefined) clearTimeout(this.timer)
    if (this.raf) cancelAnimationFrame(this.raf)
    document.removeEventListener('visibilitychange', this.visibility)
    this.observer?.disconnect()
    this.canvas?.remove()
    this.view?.destroy()
  }
}
const create: GameModuleFactory = () => new PenaltyClashModule()
export default create
export async function loadArena() {
  return (await import('./pitch')).arena
}

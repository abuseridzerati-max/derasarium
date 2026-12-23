import type {
  AuthoritySnapshot,
  BlitzDir,
  BlitzEvent,
  BlitzState,
  GameMode,
  GameModule,
  GameModuleFactory,
  GameOverPayload,
} from '@derasarium/shared'
import { Blitz2048Engine } from './engine'
import { BlitzRun } from './rules'
import { directions, hint, lessonBoard, lessons, solved } from './tutorial'
import type { BlitzArena } from './arena'
export { BlitzRun } from './rules'
export { drills, lessons } from './tutorial'
export const preloadBlitz = () => import('./arena')
type Tape = { seed: number; events: BlitzEvent[]; duration: number; elapsed: number; initial?: number[] }
type Options = {
  mode: string
  duration: number
  best: number
  lesson?: number
  initial?: number[]
  resume?: Tape
  save?: (tape: Tape | null) => void
  done?: (state: BlitzState, tape: Tape, times: Record<string, number>) => void
  menu?: () => void
}
type Send = (frame: AuthoritySnapshot, dir: BlitzDir) => number
export class Blitz2048Module extends EventTarget implements GameModule {
  private host!: HTMLElement
  private canvas!: HTMLCanvasElement
  private preview!: Blitz2048Engine
  private observer?: ResizeObserver
  private timer?: ReturnType<typeof setTimeout>
  private raf = 0
  private dead = false
  private options: Options = { mode: 'Blitz', duration: 120000, best: 0 }
  private seed = 0
  private run!: BlitzRun
  private arena?: BlitzArena
  private send?: Send
  private frame?: AuthoritySnapshot
  private lastFrameAt = 0
  private pending: { seq: number; at: number }[] = []
  private held?: HTMLElement
  private active = false
  private started = 0
  private offset = 0
  private events: BlitzEvent[] = []
  private times: Record<string, number> = {}
  private lesson = 0
  private used = new Set<BlitzDir>()
  private finishing = false
  private lastSecond = -1
  private abort = new AbortController()
  private dirty = false
  configure(options: Options) {
    this.options = options
  }
  connectDuel(send: Send) {
    this.send = send
  }
  result(won: boolean) {
    this.arena?.result(won)
  }
  init(host: HTMLElement, _mode: GameMode, _socket: WebSocket | null, seed: number) {
    this.host = host
    this.seed = seed
    const preview = (this.preview = new Blitz2048Engine(seed))
    this.canvas = document.createElement('canvas')
    this.canvas.width = 1280
    this.canvas.height = 720
    this.canvas.style.cssText = 'width:100%;height:100%;object-fit:contain'
    host.appendChild(this.canvas)
    preview.resize(1280, 720)
    this.observer = new ResizeObserver((entries) => {
      if (entries.some((e) => e.contentRect.width && e.contentRect.height)) preview.resize(1280, 720)
    })
    this.observer.observe(host)
    this.lesson = this.options.lesson ?? 0
    this.reset(this.options.resume)
  }
  private get training() {
    return this.options.mode === 'Training'
  }
  private get tutorial() {
    return this.options.mode === 'Tutorial'
  }
  private get duration() {
    return this.tutorial ? (this.lesson === 8 ? 20000 : 0) : this.options.duration
  }
  private get initial() {
    return this.tutorial ? lessonBoard(this.lesson) : this.options.initial
  }
  private reset(resume?: Tape) {
    this.run = new BlitzRun(this.seed, this.duration, this.initial)
    this.events = resume?.events.slice() ?? []
    this.times = {}
    for (const e of this.events) {
      this.run.move(e.dir, e.ms)
      const s = this.run.snapshot()
      for (const n of [512, 1024, 2048])
        if (s.bestTile >= n && this.times[n] === undefined) this.times[n] = e.ms
    }
    this.run.advance(resume?.elapsed ?? 0)
    this.used.clear()
    this.offset = resume?.elapsed ?? 0
    this.started = performance.now()
    this.lastSecond = -1
  }
  start() {
    if (this.dead || this.timer !== undefined) return
    this.timer = setTimeout(async () => {
      if (this.dead) return
      const ctx = this.canvas.getContext('2d')
      if (ctx) this.preview.render(ctx)
      try {
        const { BlitzArena } = await preloadBlitz()
        if (this.dead) return
        this.canvas.remove()
        this.observer?.disconnect()
        const actions = this.send
          ? {}
          : {
              pause: () => this.pause(),
              restart: () => this.restart(),
              ...(this.training ? { undo: () => this.undo(), hint: () => this.hint() } : {}),
              ...(this.tutorial ? { next: () => this.nextLesson() } : {}),
            }
        this.arena = new BlitzArena(
          this.host,
          this.send ? 'Duel' : this.options.mode,
          { move: this.move, ...actions },
          this.options.best,
        )
        const opts = { signal: this.abort.signal }
        if (this.send) {
          if (this.frame) this.receiveDuel(this.frame)
        } else {
          document.addEventListener(
            'visibilitychange',
            () => {
              if (document.hidden && this.active) this.pause()
            },
            opts,
          )
          window.addEventListener('pagehide', () => this.persist(), opts)
          window.addEventListener('keydown', this.key, opts)
          this.begin()
        }
        this.raf = requestAnimationFrame(this.loop)
      } catch (error) {
        if (!this.dead) {
          this.host.insertAdjacentHTML(
            'beforeend',
            '<p role="alert">Could not load the board. Exit and try again.</p>',
          )
          console.error(error)
        }
      }
    }, 0)
  }
  private key = (e: KeyboardEvent) => {
    if (e.repeat || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey) return
    if (this.host.querySelector('.blitz-settings-overlay:not([hidden])')) return
    if (this.held) {
      if (e.code === 'Escape' || e.code === 'KeyP') this.held.querySelector('button')?.click()
      return
    }
    if (e.code === 'Escape' || e.code === 'KeyP') this.pause()
    if (e.code === 'KeyR') this.restart()
    if (this.training && e.code === 'KeyZ') this.undo()
    if (this.training && e.code === 'KeyH') this.hint()
  }
  private begin() {
    this.closePanel()
    if (this.finishing) return
    this.active = true
    this.started = performance.now()
    this.paint()
    if (this.tutorial) this.arena?.note(this.lesson + 1 + '/9 · ' + lessons[this.lesson][1])
    else if (this.training) this.arena?.note('H for a hint · Z to undo')
    if (document.hidden) this.pause()
  }
  private get ms() {
    return this.offset + (this.active ? Math.max(0, Math.floor(performance.now() - this.started)) : 0)
  }
  private tape(): Tape {
    return {
      seed: this.seed,
      duration: this.duration,
      events: this.events.slice(),
      initial: this.initial,
      elapsed: this.run.snapshot().elapsed,
    }
  }
  private persist() {
    if (!this.finishing && this.options.save && this.dirty) {
      this.options.save(this.tape())
      this.dirty = false
    }
  }
  private loop = () => {
    if (this.dead || this.finishing) return
    if (this.send) {
      if (this.frame && performance.now() - this.lastFrameAt > 1500)
        this.arena?.note('Waiting for the server…')
    } else if (this.active) this.tick()
    if (!this.dead && !this.finishing) this.raf = requestAnimationFrame(this.loop)
  }
  private tick() {
    const ms = this.ms
    this.run.advance(ms)
    if (this.run.over && !this.training) {
      this.finish()
      return
    }
    const sec = Math.floor(ms / 1000)
    if (sec !== this.lastSecond) {
      this.lastSecond = sec
      this.paint()
      if (sec % 3 === 0) this.persist()
    }
  }
  private paint() {
    const s = this.run.snapshot()
    this.arena?.draw(s, this.duration ? Math.max(0, this.duration - s.elapsed) : null, this.duration)
  }
  private move = (dir: BlitzDir) => {
    if (this.dead || this.held || this.finishing || document.hidden) return
    if (this.send) {
      const f = this.frame
      if (!f?.blitz || f.gameOver || f.state !== 'ACTIVE' || performance.now() - this.lastFrameAt > 450)
        return
      this.pending = this.pending.filter((p) => performance.now() - p.at < 850)
      if (this.pending.length >= 12) {
        this.arena?.note('Waiting for moves to sync…')
        return
      }
      const seq = this.send(f, dir)
      if (seq) this.pending.push({ seq, at: performance.now() })
      return
    }
    if (!this.active) return
    const ms = this.ms
    if (this.duration && ms >= this.duration) {
      this.tick()
      return
    }
    const changed = this.run.move(dir, ms)
    this.events.push({ dir, ms })
    this.dirty = true
    const s = this.run.snapshot()
    for (const n of [512, 1024, 2048]) if (s.bestTile >= n && this.times[n] === undefined) this.times[n] = ms
    this.arena?.highlight([])
    this.paint()
    if (this.tutorial) {
      if (changed) this.used.add(dir)
      if (changed && solved(this.lesson, s, this.used, dir)) {
        this.panel(
          'Lesson complete',
          this.lesson === 8 ? 'You scored ' + s.score + ' points.' : 'Next · ' + lessons[this.lesson + 1][0],
          [
            [this.lesson === 8 ? 'Finish' : 'Continue', () => this.nextLesson()],
            ['Repeat', () => this.repeat()],
            ['Practice menu', () => this.options.menu?.()],
          ],
        )
      } else if (this.lesson === 0)
        this.arena?.note(
          'Try ' +
            directions.filter((d) => !this.used.has(d)).join(', ') +
            '. Only slides that move tiles count.',
        )
      else if (this.lesson < 8 && changed)
        this.panel('Try again', lessons[this.lesson][1], [
          ['Repeat', () => this.repeat()],
          ['Skip lesson', () => this.nextLesson()],
        ])
      else if (this.lesson === 8 && s.over) this.finish()
      return
    }
    if (this.training) {
      this.arena?.note(
        s.over
          ? 'No moves left · Undo or restart'
          : changed
            ? 'Keep your high tile in a corner.'
            : 'Blocked · no tile can move that way.',
      )
      return
    }
    if (s.over) this.finish()
  }
  private hint() {
    if (!this.active) return
    const advice = hint(this.run.snapshot().board)
    this.arena?.highlight(advice.cells)
    this.arena?.note(advice.message)
  }
  private undo() {
    if (!this.active || !this.events.length) return
    const t = this.tape()
    // Rewind to the command before the most recent effective slide.
    const history = new BlitzRun(t.seed, t.duration, t.initial)
    let rewind = 0
    t.events.forEach((e, i) => {
      if (history.move(e.dir, e.ms)) rewind = i
    })
    t.events.length = rewind
    this.reset(t)
    this.arena?.highlight([])
    this.arena?.note('Move undone')
    this.paint()
  }
  private repeat() {
    this.reset()
    this.begin()
  }
  private nextLesson() {
    if (this.lesson === 8) {
      this.options.menu?.()
      return
    }
    this.lesson++
    this.repeat()
  }
  private closePanel() {
    this.held?.remove()
    this.held = undefined
    delete this.host.dataset.blocked
  }
  private panel(title: string, body: string, buttons: [string, () => void][]) {
    if (this.active) {
      this.offset = this.ms
      this.active = false
    }
    this.closePanel()
    this.host.dataset.blocked = 'true'
    const panel = (this.held = document.createElement('div'))
    panel.className = 'bz-pause'
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', title)
    const inner = document.createElement('div')
    const h = document.createElement('h2')
    h.textContent = title
    const p = document.createElement('p')
    p.textContent = body
    inner.append(h, p)
    for (const [name, fn] of buttons) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = name
      b.onclick = fn
      inner.append(b)
    }
    panel.append(inner)
    this.host.append(panel)
    inner.querySelector('button')?.focus()
  }
  private restart() {
    if (this.held || this.finishing || !this.active) return
    if (this.options.mode === 'Daily') {
      this.arena?.note('One recorded attempt · restart after the result for practice.')
      return
    }
    this.panel('Restart this board?', 'This run will be discarded.', [
      ['Keep playing', () => this.begin()],
      [
        'Restart',
        () => {
          this.options.save?.(null)
          this.repeat()
        },
      ],
    ])
  }
  pause() {
    if (!this.active || this.finishing || this.held || this.send) return
    this.tick()
    if (this.finishing || this.held) return
    this.persist()
    const buttons: [string, () => void][] = [['Resume', () => this.begin()]]
    if (this.options.mode !== 'Daily')
      buttons.push([
        'Restart',
        () => {
          this.options.save?.(null)
          this.repeat()
        },
      ])
    if (this.options.menu) buttons.push(['Practice menu', () => this.options.menu?.()])
    this.panel(
      'Paused',
      this.options.mode === 'Classic' ? 'Your board is saved on this device.' : 'The clock is stopped.',
      buttons,
    )
  }
  private finish() {
    if (this.finishing) return
    const s = this.run.snapshot()
    if (this.tutorial) {
      this.panel('Try the sprint again', 'Earn 20 points in 20 seconds.', [
        ['Retry', () => this.repeat()],
        ['Practice menu', () => this.options.menu?.()],
      ])
      return
    }
    this.active = false
    this.finishing = true
    this.options.save?.(null)
    this.paint()
    this.arena?.result(s.score > this.options.best)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.dead) return
      this.options.done?.(s, this.tape(), this.times)
      const detail: GameOverPayload = {
        reason: 'collision',
        seed: this.seed,
        score: s.score,
        durationMs: s.elapsed,
        practiceOutcome: { game: '2048-blitz', bestTile: s.bestTile, cause: s.cause ?? 'no_moves' },
      }
      this.dispatchEvent(new CustomEvent('gameOver', { detail }))
    }, 700)
  }
  receiveDuel(frame: AuthoritySnapshot) {
    if (!frame.blitz || this.dead) return
    const previous = this.frame
    if (previous?.epoch !== frame.epoch) this.pending = []
    this.frame = frame
    this.lastFrameAt = performance.now()
    this.pending = this.pending.filter((p) => p.seq > (frame.blitzAck ?? 0))
    const duration = frame.blitzDurationMs ?? 120000
    this.arena?.draw(
      frame.blitz,
      Math.max(0, (frame.deadline ?? frame.serverTime + duration) - frame.serverTime),
      duration,
      frame.blitzRival,
    )
    this.arena?.note(
      frame.gameOver
        ? 'Board locked · watching opponent'
        : this.pending.length && performance.now() - this.pending[0].at > 800
          ? 'Move unconfirmed · try again'
          : '',
    )
  }
  destroy() {
    this.dead = true
    this.persist()
    this.abort.abort()
    clearTimeout(this.timer)
    if (this.raf) cancelAnimationFrame(this.raf)

    this.observer?.disconnect()
    this.canvas?.remove()
    this.arena?.dispose()
    this.held?.remove()
    if (this.host?.dataset) delete this.host.dataset.blocked
  }
}
const create: GameModuleFactory = () => new Blitz2048Module()
export default create

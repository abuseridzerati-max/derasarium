import {
  createFixedTimestepLoop,
  FIXED_TIMESTEP_SEC,
  VIRTUAL_VIEWPORT,
  type FixedTimestepLoop,
  type GameMode,
  type GameModule,
  type GameModuleFactory,
  type GameOverPayload,
  type PracticeOutcome,
} from '@derasarium/shared'
import { PrismDropEngine, type PrismDropInput, type PrismDropSnapshotLike } from './engine'
import { PrismDropAudio } from './audio'
import { PrismDropControls } from './input'
import { mountPrismControls, resizePrismCanvas } from './controls-ui'

const COUNTDOWN_STEPS = ['3', '2', '1', 'GO']
const COUNTDOWN_STEP_MS = 700

type ModuleState = 'idle' | 'countdown' | 'waiting' | 'running' | 'paused' | 'ended'

export class PrismDropModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private countdownEl: HTMLDivElement | null = null
  private pauseOverlay: HTMLDivElement | null = null
  private resumeButton: HTMLButtonElement | null = null
  private ui: ReturnType<typeof mountPrismControls> | null = null

  private engine!: PrismDropEngine
  private readonly audio = new PrismDropAudio()
  private readonly controls = new PrismDropControls()
  private resizeObserver: ResizeObserver | null = null

  private state: ModuleState = 'idle'
  private fixedLoop: FixedTimestepLoop | null = null
  private countdownTimeoutId: ReturnType<typeof setTimeout> | null = null
  private countdownIndex = 0
  private pausedCountdown = false
  private inputTick = 0
  private sendDuelInput: ((input: PrismDropInput) => void) | null = null
  private lastDuelSoftDrop = false

  private seed = 0
  private mode: GameMode = 'practice'

  connectDuel(send: (input: PrismDropInput) => void): void {
    this.sendDuelInput = send
  }

  receiveDuel(snapshot: PrismDropSnapshotLike, active = !snapshot.gameOver): void {
    if (!this.sendDuelInput || !this.engine) return
    this.engine.hydrateFromSnapshot(snapshot)
    if (active && this.state === 'waiting') {
      this.state = 'running'
      this.ui?.setEnabled(true)
      if (document.activeElement === document.body) this.ui?.focusCanvas()
      this.audio.start()
      this.startLoop()
    } else if (!active && this.state === 'running') {
      this.state = 'waiting'
      this.ui?.setEnabled(false)
      this.fixedLoop?.stop()
      this.audio.pause()
    }
    if (active || snapshot.gameOver) this.audio.observe(this.engine)
    this.render()
  }

  private syncCanvasResolution = () => {
    if (!this.canvas) return
    resizePrismCanvas(this.canvas)
    this.engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height)
    this.render()
  }

  private handleVisibilityChange = () => {
    if (this.sendDuelInput) {
      if (document.hidden) {
        this.clearInputs()
        this.audio.pause()
      } else if (this.state === 'running') {
        this.audio.start()
      }
      return
    }
    if (!document.hidden) return
    this.clearInputs()
    if (this.state !== 'running' && this.state !== 'countdown') return
    if (this.mode === 'match') {
      this.endRun('backgrounded')
      this.dispatchEvent(new CustomEvent('visibilityHidden', { detail: { matchForfeited: true } }))
    } else {
      this.pause()
    }
  }

  init(container: HTMLElement, mode: GameMode, _opponentSocket: WebSocket | null, seed: number): void {
    this.seed = seed
    this.mode = mode
    this.engine = new PrismDropEngine(seed)
    this.engine.unlimited = mode === 'practice' && container.dataset?.prismMode === 'unlimited'

    this.root = document.createElement('div')
    this.root.className = 'prism-drop-root ac-game-surface'
    const viewport = document.createElement('div')
    viewport.className = 'prism-drop__viewport'

    this.canvas = document.createElement('canvas')
    this.canvas.className = 'prism-drop__canvas'
    this.canvas.style.cssText = 'object-fit:contain'
    this.canvas.setAttribute?.('aria-label', 'Prism Drop board')
    this.ctx = this.canvas.getContext('2d')

    this.countdownEl = document.createElement('div')
    this.countdownEl.className = 'prism-drop__countdown'
    this.countdownEl.style.display = 'none'
    this.countdownEl.setAttribute?.('role', 'status')

    this.pauseOverlay = document.createElement('div')
    this.pauseOverlay.className = 'prism-drop__pause'
    this.pauseOverlay.style.display = 'none'
    const pauseTitle = document.createElement('h2')
    pauseTitle.textContent = 'Paused'
    this.pauseOverlay.appendChild(pauseTitle)
    this.resumeButton = document.createElement('button')
    this.resumeButton.type = 'button'
    this.resumeButton.textContent = 'Resume'
    this.resumeButton.className = 'ac-btn ac-btn--primary'
    this.resumeButton.addEventListener('click', () => this.resume())
    this.pauseOverlay.appendChild(this.resumeButton)

    viewport.appendChild(this.canvas)
    viewport.appendChild(this.countdownEl)
    viewport.appendChild(this.pauseOverlay)
    this.root.appendChild(viewport)
    this.ui = mountPrismControls({
      host: this.root,
      canvas: this.canvas,
      controls: this.controls,
      onSettings: settings => {
        this.audio.configure(settings)
        this.engine.setPresentation({
          reducedMotion: settings.reducedMotion || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
          bestScore: this.mode === 'practice' ? Number(container.dataset?.prismBest) || 0 : undefined,
        })
        this.render()
      },
      onGesture: () => this.audio.unlock(),
      onPause: mode === 'practice' ? () => this.state === 'paused' ? this.resume() : this.pause() : undefined,
    })
    container.appendChild(this.root)

    this.syncCanvasResolution()
    this.resizeObserver = new ResizeObserver(entries => {
      if (entries.some(({ contentRect }) => contentRect.width > 0 && contentRect.height > 0)) {
        this.syncCanvasResolution()
      }
    })
    this.resizeObserver.observe(this.canvas)
    window.addEventListener('resize', this.syncCanvasResolution)
    document.addEventListener('visibilitychange', this.handleVisibilityChange)
  }

  start(): void {
    if (this.state !== 'idle') return
    if (this.sendDuelInput) {
      this.state = 'waiting'
      return
    }
    this.state = 'countdown'
    this.ui?.focusCanvas()
    this.runCountdown(0)
  }

  private runCountdown(index: number) {
    this.countdownTimeoutId = null
    if (!this.countdownEl) return
    this.countdownIndex = index
    if (index >= COUNTDOWN_STEPS.length) {
      this.countdownEl.style.display = 'none'
      this.beginRun()
      return
    }
    this.countdownEl.style.display = 'grid'
    this.countdownEl.textContent = COUNTDOWN_STEPS[index]
    this.countdownTimeoutId = setTimeout(() => this.runCountdown(index + 1), COUNTDOWN_STEP_MS)
  }

  private clearCountdown() {
    if (this.countdownTimeoutId !== null) clearTimeout(this.countdownTimeoutId)
    this.countdownTimeoutId = null
  }

  private clearInputs() {
    this.ui?.clear()
    this.controls.clear()
  }

  private beginRun() {
    this.state = 'running'
    this.engine.reset()
    this.ui?.setEnabled(true)
    this.audio.start()
    this.startLoop()
  }

  private startLoop() {
    this.fixedLoop ??= createFixedTimestepLoop({
      update: tick => this.tick(tick),
      render: () => { if (!this.sendDuelInput) this.render() },
    })
    this.fixedLoop.start()
  }

  private tick(tick: number) {
    this.controls.advance(++this.inputTick)
    if (this.sendDuelInput) {
      if (document.hidden) return
      const command = this.controls.take()
      const frame = this.controls.frame(command)
      const softDrop = frame.softDrop === true
      if (command || softDrop !== this.lastDuelSoftDrop || tick % 3 === 0) {
        this.lastDuelSoftDrop = softDrop
        this.sendDuelInput(frame)
      }
      return
    }
    const frame = this.controls.frame()
    const result = this.engine.update(FIXED_TIMESTEP_SEC, frame)
    this.audio.observe(this.engine, frame)
    if (result === 'collision') {
      this.endRun('collision', {
        game: 'prism-drop',
        cause: !this.engine.unlimited && this.engine.ticksRemaining <= 0 ? 'time' : 'top_out',
        linesCleared: this.engine.linesCleared,
        ...this.engine.statistics(),
      })
    }
  }

  private render() {
    if (this.ctx) this.engine.render(this.ctx)
  }

  private resume() {
    if (this.state !== 'paused') return
    if (this.pauseOverlay) this.pauseOverlay.style.display = 'none'
    this.ui?.focusCanvas()
    if (this.pausedCountdown) {
      this.state = 'countdown'
      this.runCountdown(this.countdownIndex)
      return
    }
    this.state = 'running'
    this.ui?.setEnabled(true)
    this.audio.start()
    this.fixedLoop?.start()
  }

  pause(): void {
    if (this.mode !== 'practice' || (this.state !== 'running' && this.state !== 'countdown')) return
    this.pausedCountdown = this.state === 'countdown'
    this.state = 'paused'
    this.clearCountdown()
    this.clearInputs()
    this.ui?.setEnabled(false)
    this.fixedLoop?.stop()
    this.audio.pause()
    if (this.countdownEl) this.countdownEl.style.display = 'none'
    if (this.pauseOverlay) this.pauseOverlay.style.display = 'flex'
    this.resumeButton?.focus?.({ preventScroll: true })
  }

  private endRun(reason: 'collision' | 'quit' | 'backgrounded', practiceOutcome?: PracticeOutcome) {
    this.state = 'ended'
    this.clearCountdown()
    this.ui?.setEnabled(false)
    this.fixedLoop?.stop()
    if (practiceOutcome?.game==='prism-drop') this.audio.finish(practiceOutcome.cause==='time' ? 'win' : 'loss')
    else this.audio.pause()
    if (this.pauseOverlay) this.pauseOverlay.style.display = 'none'
    if (this.countdownEl) this.countdownEl.style.display = 'none'

    const payload: GameOverPayload = {
      score: this.engine.score,
      reason,
      ...(this.mode === 'practice' && practiceOutcome ? { practiceOutcome } : {}),
      durationMs: Math.round(this.engine.tickCount * FIXED_TIMESTEP_SEC * 1000),
      seed: this.seed,
    }
    this.dispatchEvent(new CustomEvent('gameOver', { detail: payload }))
  }

  destroy(): void {
    this.fixedLoop?.stop()
    this.fixedLoop = null
    this.clearCountdown()
    this.ui?.destroy()
    this.ui = null
    this.audio.dispose()
    this.resizeObserver?.disconnect()
    window.removeEventListener('resize', this.syncCanvasResolution)
    document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    this.root?.remove()
  }
}

const createPrismDropModule: GameModuleFactory = () => new PrismDropModule()
export default createPrismDropModule

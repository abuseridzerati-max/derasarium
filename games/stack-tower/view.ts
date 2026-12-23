import type { AuthoritySnapshot, GameOverPayload, TowerSnapshot } from '@derasarium/shared'
import { TowerScene } from './scene'
import { TowerAudio } from './audio'
import { TowerRun, projectBlock } from './rules'
export type SendDrop = (frame: AuthoritySnapshot, tick: number) => number
const floors = [10, 25, 50, 75, 100, 150, 200]
const height = (s: TowerSnapshot) => s.blocks.at(-1)!.level
function text(el: HTMLElement, value: string) {
  if (el.textContent !== value) el.textContent = value
}
export class TowerView {
  private root = document.createElement('div')
  private audio = new TowerAudio()
  private scene: TowerScene
  private run: TowerRun
  private mode: string
  private raf = 0
  private stopped = false
  private paused = false
  private elapsed = 0
  private previous = performance.now()
  private ended = 0
  private lock = 0
  private lastLevel = 0
  private best: number
  private feedbackUntil = 0
  private abort = new AbortController()
  private frame?: AuthoritySnapshot
  private displayed?: AuthoritySnapshot
  private displayedTick = 0
  private received = 0
  private lastDropTick = 0
  private pending = 0
  private sentAt = 0
  private replay: TowerSnapshot[] = []
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private haptic = false
  private settings = false
  private at = (name: string) => this.root.querySelector<HTMLElement>('.st-' + name)!
  private seed: number
  private finish: (p: GameOverPayload) => void
  private send?: SendDrop
  constructor(host: HTMLElement, seed: number, finish: (p: GameOverPayload) => void, send?: SendDrop) {
    this.seed = seed
    this.finish = finish
    this.send = send
    this.mode = send ? 'Duel' : host.dataset.towerMode || 'Endless'
    this.best = Number(host.dataset.towerBest || 0)
    this.run = new TowerRun(seed, this.speed)
    this.root.className = 'st-world'
    this.root.innerHTML = `
 <div class="st-art"></div>
 <div class="st-top">
 <div><span class="st-mode"></span><strong class="st-height"></strong><span class="st-goal"></span></div>
 <div><span>Score</span><strong class="st-score"></strong><span class="st-chain"></span></div>
 <button class="st-options" aria-label="Sound and motion settings">⚙</button>
 ${send ? '' : '<button class="st-pause" aria-label="Pause">Ⅱ</button>'}
 </div>
 <div class="st-rival" hidden><canvas width="100" height="130"></canvas><span></span></div>
 <div class="st-grade" role="status"></div>
 <div class="st-base"><span class="st-hint"></span><button class="st-drop">Drop</button></div>
 <div class="st-panel" hidden><div>
 <strong class="st-heading"></strong>
 <div class="st-prefs">
 <label>Music <input aria-label="Music" type="range" max="100" value="25"></label>
 <label>Effects <input aria-label="Effects" type="range" max="100" value="75"></label>
 <label>Reduce motion <input type="checkbox"></label>
 <label>Vibrate <input type="checkbox"></label>
 </div>
 <button class="st-back">Resume</button>
 ${send ? '' : '<button class="st-reset">Restart</button>'}
 </div></div>`
    host.appendChild(this.root)
    this.scene = new TowerScene(this.at('art'))
    const opts = { signal: this.abort.signal }
    const inputs = Array.from(this.root.querySelectorAll('input'))
    inputs[2].checked = this.reduced
    try {
      const value = JSON.parse(localStorage.getItem('derasarium.stack.settings') || 'null')
      if (Array.isArray(value) && value.length === 4)
        inputs.forEach((el, i) => {
          if (i < 2) el.value = value[i]
          else el.checked = !!value[i]
        })
    } catch {
      /* device defaults */
    }
    const apply = () => {
      this.audio.volume(+inputs[0].value / 100, +inputs[1].value / 100)
      this.reduced = inputs[2].checked
      this.haptic = inputs[3].checked
    }
    apply()
    for (const el of inputs)
      el.oninput = () => {
        this.audio.unlock()
        apply()
        try {
          localStorage.setItem(
            'derasarium.stack.settings',
            JSON.stringify(inputs.map((e, i) => (i < 2 ? e.value : e.checked))),
          )
        } catch {
          /* session only */
        }
      }
    this.at('options').onclick = () => {
      if (!this.ended || this.send) this.panel(true, true)
    }
    this.at('back').onclick = () => this.panel(false)
    if (!send) {
      this.at('pause').onclick = () => this.pause()
      this.at('reset').onclick = () => {
        this.run = new TowerRun(seed, this.speed)
        this.elapsed = this.lastLevel = this.feedbackUntil = this.lock = 0
        this.replay = []
        this.panel(false)
      }
    }
    this.root.addEventListener(
      'pointerdown',
      (e) => {
        if (
          !e.isPrimary ||
          e.button !== 0 ||
          !(e.target instanceof Element) ||
          e.target.closest('button:not(.st-drop),.st-panel')
        )
          return
        e.preventDefault()
        this.at('drop').focus({ preventScroll: true })
        this.drop()
      },
      opts,
    )
    this.at('drop').onclick = (e) => {
      if (!e.detail) this.drop()
    }
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
        if (e.code === 'Escape' && this.settings) {
          this.panel(false)
          return
        }
        if (this.paused && e.code === 'KeyP' && !e.repeat) {
          this.panel(false)
          return
        }
        if (
          this.settings ||
          (e.target instanceof Element &&
            e.target.closest('input,select,textarea,[contenteditable=true],button:not(.st-drop)'))
        )
          return
        if (['Space', 'Enter', 'ArrowDown'].includes(e.code)) {
          e.preventDefault()
          if (!e.repeat) this.drop()
        }
        if (e.code === 'KeyP' && !e.repeat) this.pause()
      },
      opts,
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden && !this.paused) this.pause()
      },
      opts,
    )
    this.at('drop').focus({ preventScroll: true })
    this.raf = requestAnimationFrame(this.draw)
  }
  private get speed() {
    return this.mode === 'Tutorial' ? 0.5 : this.mode === 'Precision' ? 0.7 : 1
  }
  private panel(open: boolean, prefs = false) {
    this.settings = open
    this.paused = open && !this.send
    this.previous = performance.now()
    this.at('panel').hidden = !open
    this.at('prefs').hidden = !prefs
    text(this.at('heading'), this.send ? 'Live duel · clock running' : prefs ? 'Sound & motion' : 'Paused')
    text(this.at('back'), this.send ? 'Close' : 'Resume')
    this.at(open ? 'back' : 'drop').focus({ preventScroll: true })
  }
  pause() {
    if (!this.send && !this.ended && !this.stopped) this.panel(!this.paused)
  }
  receive(frame: AuthoritySnapshot) {
    if (!frame.stack) return
    if (
      frame.epoch !== this.frame?.epoch ||
      frame.stack.active.level !== this.frame?.stack?.active.level ||
      (frame.stackAck ?? 0) >= this.pending
    )
      this.pending = 0
    this.frame = frame
    this.received = performance.now()
  }
  private drop() {
    const now = performance.now()
    if (this.stopped || this.settings || document.hidden || this.lock > now) return
    if (this.ended) {
      this.complete()
      return
    }
    if (this.send) {
      const frame = this.displayed
      if (
        !frame?.stack ||
        frame.gameOver ||
        frame.state !== 'ACTIVE' ||
        this.pending ||
        frame.stack.active.level !== this.frame?.stack?.active.level
      )
        return
      this.pending = this.send(frame, this.displayedTick)
      this.sentAt = now
      this.audio.unlock()
    } else {
      this.audio.unlock()
      if (this.run.over || this.run.level !== this.lastLevel + 1) return
      const s = this.run.snapshot()
      if (this.mode === 'Tutorial' && Math.abs(s.active[s.axis] - s.blocks.at(-1)![s.axis]) > 24) {
        text(this.at('grade'), 'Wait for the edges to line up')
        this.feedbackUntil = now + 850
        return
      }
      this.run.placeAt(s.tick)
    }
    this.lock = now + 145
  }
  private complete() {
    if (this.stopped || this.send) return
    this.stopped = true
    cancelAnimationFrame(this.raf)
    const stats = this.run.snapshot()
    this.destroy()
    this.finish({
      score: stats.score,
      seed: this.seed,
      reason: stats.last?.grade === 'miss' ? 'collision' : 'completed',
      durationMs: Math.round((stats.tick * 1000) / 60),
      practiceOutcome: {
        game: 'stack-tower',
        blocksPlaced: height(stats),
        maxStreak: stats.best,
        stats,
        replay: this.replay,
      },
    })
  }

  private draw = (now: number) => {
    if (this.stopped) return
    this.raf = requestAnimationFrame(this.draw)
    if (this.paused) return
    if (this.send && !this.frame) return
    if (!this.send && !this.ended) {
      this.elapsed += Math.max(0, now - this.previous)
      let remaining = Math.floor(this.elapsed * 0.06) - this.run.snapshot().tick
      while (!this.run.over && remaining-- > 0) {
        this.run.step()
        if (this.mode === 'Blitz' && this.elapsed >= 90000 && this.run.snapshot().tick >= 5400) this.run.end()
      }
      if (this.mode === 'Tutorial' && this.run.level > 5) this.run.end()
    }
    this.previous = now
    const frame = this.frame
    const s = frame?.stack ?? this.run.snapshot()
    const n = height(s)
    const age = now - this.received
    if (frame) {
      this.displayed = frame
      this.displayedTick = s.tick + Math.min(9, Math.max(0, Math.floor(age * 0.06)))
      if (this.pending && now - this.sentAt > 800 && !s.over) {
        this.pending = 0
        text(this.at('grade'), 'Drop unconfirmed · tap again')
        this.feedbackUntil = now + 1200
      }
    }
    const last = s.last
    if (last && (n !== this.lastLevel || (last.grade === 'miss' && !this.ended))) {
      this.lastDropTick = s.tick
      this.lastLevel = n
      this.audio.place(s)
      if (this.haptic && navigator.vibrate) navigator.vibrate(last.grade === 'miss' ? 55 : 12)
      if (!frame) {
        this.replay.push(s)
        if (this.replay.length > 12) this.replay.shift()
      }
      const record = n === this.best + 1 && this.best > 0 && !frame && this.speed === 1
      if (record) this.audio.record()
      const msg =
        last.grade === 'miss'
          ? 'Miss'
          : last.recovered
            ? 'Recovered +15'
            : record
              ? 'New best'
              : last.grade === 'perfect'
                ? 'Perfect ×' + s.streak
                : last.grade + ' · ' + (last.early ? 'early' : 'late')
      text(this.at('grade'), msg + (last.points ? '  +' + last.points : ''))
      this.feedbackUntil = now + 800
    }
    if (s.over && !this.ended) this.ended = now
    if (!s.over && now > this.feedbackUntil) text(this.at('grade'), '')
    const outro = this.ended ? Math.min(1, (now - this.ended) / 1550) : 0
    if (!frame && outro >= 1) {
      this.complete()
      return
    }
    this.scene.draw(
      frame ? { ...s, active: projectBlock(s, this.displayedTick) } : s,
      this.reduced,
      outro,
      this.best,
    )
    const time = frame?.ticksRemaining ?? 5400 - s.tick
    text(
      this.at('mode'),
      frame || this.mode === 'Blitz'
        ? this.mode + ' · ' + Math.max(0, Math.ceil(time / 60)) + 's'
        : this.mode,
    )
    text(this.at('height'), n + (n === 1 ? ' floor' : ' floors'))
    const goal = floors.find((v) => v > n) ?? (Math.floor(n / 50) + 1) * 50
    text(
      this.at('goal'),
      this.mode === 'Tutorial' ? 'Goal · 5' : (this.best ? 'Best ' + this.best + ' · ' : '') + 'Next ' + goal,
    )
    text(this.at('score'), s.score.toLocaleString('en-US'))
    text(this.at('chain'), s.streak ? 'Perfect ×' + s.streak : Math.round(s.accuracy * 100) + '% aligned')
    const rival = frame?.stackRival
    if (rival) {
      const card = this.at('rival')
      card.hidden = false
      const lead = s.score - rival.score
      text(
        card.querySelector('span')!,
        rival.name +
          '\n' +
          rival.height +
          ' floors · ' +
          rival.score +
          '\n' +
          (rival.finished
            ? 'Finished'
            : lead > 0
              ? 'You lead by ' + lead
              : lead < 0
                ? 'Behind by ' + -lead
                : 'Tied'),
      )
      const c = card.querySelector('canvas')!.getContext('2d')
      if (c) {
        c.clearRect(0, 0, 100, 130)
        rival.blocks
          .slice(-14)
          .reverse()
          .forEach((b, i) => {
            c.fillStyle = i % 2 ? '#c9f4ff' : '#ffcd68'
            c.fillRect(50 + (b.x - b.w / 2) * 0.15, 6 + i * 9, b.w * 0.15, 8)
          })
      }
    }
    const hint =
      this.mode === 'Tutorial'
        ? [
            'Tap when the edges align',
            'Now watch the other axis',
            'Keep both sides wide',
            'Perfect drops build a streak',
            'One more to finish',
          ][n]
        : this.mode === 'Precision' && last
          ? (last.early ? 'Early' : 'Late') + ' by ' + Math.round(Math.abs(last.offset)) + ' units'
          : undefined
    text(
      this.at('hint'),
      s.over
        ? frame
          ? 'Run finished · watching rival'
          : last?.grade === 'miss'
            ? last.early
              ? 'Too early'
              : 'Too late'
            : 'Complete'
        : frame && age > 600
          ? 'Reconnecting…'
          : frame && s.tick - this.lastDropTick >= 900
            ? 'Drop in ' + Math.max(1, Math.ceil(20 - (s.tick - this.lastDropTick) / 60)) + 's'
            : hint || (s.axis === 'x' ? 'X' : 'Z') + ' axis · Tap or Space',
    )
    text(this.at('drop'), s.over ? (frame ? 'Watching' : 'Results') : this.pending ? 'Sent' : 'Drop')
  }
  destroy() {
    this.stopped = true
    cancelAnimationFrame(this.raf)
    this.abort.abort()
    this.scene.dispose()
    this.audio.dispose()
    this.root.remove()
  }
}

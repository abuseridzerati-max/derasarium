import {
  createSeededRandom,
  PENALTY_CLASH_PREP_MS,
  PENALTY_CLASH_REPLAY_MS,
  type PenaltyClashKickRecord as Kick,
  type PenaltyClashStatePayload as State,
  type PenaltyClashDiveInput as Dive,
  type PenaltyClashPlayerSummary as Player,
  type PenaltyClashTrajectory as Shot,
  type PenaltyClashSeat as Seat,
} from '@derasarium/shared'
import {
  diveMotion,
  computeShotTrajectory,
  evaluateShootoutStatus,
  resolveKickOutcome,
  sampleShotPosition,
} from './rules'
import { clamp } from './constants'
export * from './rules'

export type Training = 'Shootout' | 'Shooting' | 'Goalkeeping' | 'Pressure' | 'Tutorial'
export type Action = 'charge' | 'release' | 'strike' | 'dive' | 'stance' | 'skip'
type Input = {
  chargeHeld?: boolean
  timingTap?: boolean
  aimRight?: boolean
  aimUp?: boolean
  diveTrigger?: boolean
  diveX?: number
  diveY?: number
  skipReplay?: boolean
}
function player(seat: Seat, username: string): Player {
  return {
    seat,
    userId: seat,
    username,
    goals: 0,
    kicksTaken: 0,
    saves: 0,
    perfectShots: 0,
    results: [],
    forfeited: false,
  }
}
export class PenaltyClashEngine {
  seed: number
  mode: Training
  difficulty: number
  state!: State
  history: Kick[] = []
  shot?: Shot
  dive?: Dive
  private rng!: () => number
  private delay = 0
  private target = 0
  private readAt = 0
  private width = 1280
  private height = 720
  private x = 0
  private y = 0.48
  constructor(seed: number, mode: Training = 'Shootout', difficulty = 1) {
    this.seed = seed
    this.difficulty = difficulty
    this.mode = mode
    this.reset()
  }
  get gameOver() {
    return this.state.phase === 'ended'
  }
  get p1Goals() {
    return this.state.you.goals
  }
  get p2Goals() {
    return this.state.opponent.goals
  }
  get score() {
    return this.p1Goals * 100 + this.state.you.saves * 10 + this.state.you.perfectShots
  }
  get kickIndex() {
    return this.state.kickIndex
  }
  resize(w: number, h: number) {
    this.width = w
    this.height = h
  }
  // Lightweight loading view while the stadium chunk starts.
  render(c: CanvasRenderingContext2D) {
    const w = this.width,
      h = this.height
    c.fillStyle = '#081922'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#105846'
    c.fillRect(0, h * 0.6, w, h * 0.4)
    c.strokeStyle = '#c8f7e7'
    c.lineWidth = 5
    c.strokeRect(w * 0.25, h * 0.3, w * 0.5, h * 0.3)
    c.fillStyle = '#fff'
    c.beginPath()
    c.arc(w / 2, h * 0.83, 14, 0, Math.PI * 2)
    c.fill()
  }
  reset() {
    this.rng = createSeededRandom(this.seed).stream('practice')
    this.history = []
    const you = player('p1', 'You'),
      opponent = player('p2', ['Beginner', 'Amateur', 'Professional', 'Elite'][this.difficulty]!)
    const pressure = this.mode === 'Pressure'
    this.state = {
      matchId: 'practice',
      seed: this.seed,
      yourSeat: 'p1',
      phase: 'aiming',
      regulationKicks: pressure || this.mode === 'Tutorial' ? 1 : 5,
      kickIndex: 0,
      roundNumber: 1,
      suddenDeath: false,
      shooterSeat: 'p1',
      keeperSeat: 'p2',
      keeperStanceX: 0,
      phaseStartedAtMs: 0,
      phaseDeadlineMs: 0,
      serverTimeMs: 0,
      activeLaunch: null,
      yourDiveLocked: false,
      lastKick: null,
      replayActive: false,
      replaySkippedByYou: false,
      you,
      opponent,
      winnerSeat: null,
      endReason: null,
    }
    this.next()
  }
  private phase(phase: State['phase'], ms: number) {
    const s = this.state
    s.phase = phase
    s.phaseStartedAtMs = s.serverTimeMs
    s.phaseDeadlineMs = s.serverTimeMs + ms
    s.replayActive = phase === 'replay'
  }
  private next() {
    const s = this.state
    s.kickIndex = this.history.length
    const shoot = this.mode === 'Shooting' || (this.mode !== 'Goalkeeping' && s.kickIndex % 2 === 0)
    s.shooterSeat = shoot ? 'p1' : 'p2'
    s.keeperSeat = shoot ? 'p2' : 'p1'
    s.roundNumber = this.drill ? s.kickIndex + 1 : 1 + Math.floor(s.kickIndex / 2)
    s.suddenDeath = !this.drill && s.roundNumber > s.regulationKicks
    s.keeperStanceX = 0
    s.yourDiveLocked = false
    s.chargeAtMs = null
    s.releaseAtMs = null
    this.shot = undefined
    this.dive = undefined
    delete s.keeperMotion
    delete s.ball
    this.x = 0
    this.y = 0.48
    this.delay = (this.mode === 'Tutorial' ? 6000 : 2000) + this.rng() * 1200
    this.target = (this.rng() - 0.5) * 0.54
    this.readAt = 420 - 65 * this.difficulty + this.rng() * 100
    this.phase('aiming', this.mode === 'Tutorial' ? 60000 : PENALTY_CLASH_PREP_MS)
  }
  private get drill() {
    return this.mode === 'Shooting' || this.mode === 'Goalkeeping'
  }
  act(action: Action, x = 0, y = 0.48) {
    const s = this.state,
      now = s.serverTimeMs
    if (action === 'skip' && s.phase === 'replay') {
      s.phaseDeadlineMs = now
      return
    }
    if (s.keeperSeat === 'p1' && !this.dive) {
      if (action === 'stance' && s.phase === 'aiming') s.keeperStanceX = clamp(x, -0.65, 0.65)
      if (action === 'dive' && (s.phase === 'aiming' || s.phase === 'flight')) {
        s.yourDiveLocked = true
        this.dive = {
          diveX: x,
          diveY: y,
          diveElapsedMs: s.phase === 'aiming' ? 0 : now - s.phaseStartedAtMs,
          preCommitted: s.phase === 'aiming',
        }
      }
    }
    if (s.phase !== 'aiming' || s.shooterSeat !== 'p1') return
    if (action === 'charge' && s.chargeAtMs == null) s.chargeAtMs = now
    if (action === 'release' && s.chargeAtMs != null && s.releaseAtMs == null) {
      s.releaseAtMs = now
      this.x = x
      this.y = y
    }
    if (action === 'strike' && s.releaseAtMs != null && s.chargeAtMs != null) {
      this.launch(
        this.x,
        this.y,
        clamp((s.releaseAtMs - s.chargeAtMs) / 1100, 0.15, 1),
        clamp((now - s.releaseAtMs - 600) / 400, -1, 1),
      )
    }
  }
  private launch(aimX: number, aimY: number, power: number, timingOffset: number) {
    this.shot = computeShotTrajectory({ aimX, aimY, power, timingOffset }, this.seed, this.kickIndex)
    this.phase('flight', this.shot.flightMs)
    this.state.ball = sampleShotPosition(this.shot, 0)
  }
  private resolve(timeout = false) {
    const s = this.state,
      shot = this.shot!
    const shooter = s.shooterSeat === 'p1' ? s.you : s.opponent,
      keeper = shooter === s.you ? s.opponent : s.you
    const k = resolveKickOutcome({
      kickIndex: s.kickIndex,
      roundNumber: s.roundNumber,
      suddenDeath: s.suddenDeath,
      shooter: s.shooterSeat,
      keeper: s.keeperSeat,
      keeperStartX: s.keeperStanceX,
      trajectory: shot,
      dive: this.dive ?? { diveX: s.keeperStanceX, diveY: 0.34, diveElapsedMs: shot.flightMs },
      isClutchWinner: false,
    })
    if (timeout)
      Object.assign(k, {
        timedOut: true,
        outcome: 'wide',
        scored: false,
        dramatic: false,
        highlightTag: null,
      })
    shooter.kicksTaken++
    shooter.results.push(k.scored ? 'goal' : 'miss')
    if (k.scored) shooter.goals++
    if (!timeout && shot.timingGrade === 'perfect') shooter.perfectShots++
    if (k.outcome === 'saved' || k.outcome === 'fingertip_save') keeper.saves++
    this.history.push(k)
    s.lastKick = k
    delete s.ball
    if (this.drill || this.mode === 'Tutorial') {
      if (this.history.length === (this.mode === 'Tutorial' ? 2 : 5)) {
        s.winnerSeat = s.you.goals + s.you.saves >= (this.mode === 'Tutorial' ? 1 : 3) ? 'p1' : 'p2'
        s.endReason = 'regulation_win'
      }
    } else {
      const result = evaluateShootoutStatus({
        p1Goals: this.p1Goals,
        p2Goals: this.p2Goals,
        p1Kicks: s.you.kicksTaken,
        p2Kicks: s.opponent.kicksTaken,
        regulationKicks: s.regulationKicks,
      })
      if (result.ended) {
        s.winnerSeat = result.winner
        s.endReason = result.reason
        if (k.scored) {
          k.dramatic = true
          k.highlightTag = 'CLUTCH WINNER'
        }
      }
    }
    this.phase('result', 1500)
  }
  update(dt: number, input: Input = {}) {
    const s = this.state
    if (this.gameOver) return
    s.serverTimeMs += dt * 1000
    const elapsed = s.serverTimeMs - s.phaseStartedAtMs
    if (input.aimRight) this.x = Math.min(1, this.x + dt)
    if (input.aimUp) this.y = Math.min(1, this.y + dt)
    if (input.chargeHeld) this.act('charge')
    else if (input.chargeHeld === false) this.act('release', this.x, this.y)
    if (input.timingTap) this.act('strike')
    if (input.diveTrigger) this.act('dive', input.diveX, input.diveY)
    if (input.skipReplay) this.act('skip')
    if (s.phase === 'aiming') {
      if (s.shooterSeat === 'p2') s.releaseAtMs = s.phaseStartedAtMs + this.delay - 600
      if (s.shooterSeat === 'p1') {
        s.keeperStanceX = this.target * Math.sin(elapsed / 630)
        if (s.serverTimeMs >= s.phaseDeadlineMs) {
          this.launch(0, 0.25, 0.15, 1)
          this.resolve(true)
        }
      } else if (elapsed >= this.delay) {
        const side = this.rng() < 0.68 ? (s.keeperStanceX > 0 ? -1 : 1) : this.rng() < 0.5 ? -1 : 1
        this.launch(
          side * (0.36 + this.rng() * 0.5),
          0.12 + this.rng() * 0.72,
          0.48 + this.difficulty * 0.09 + this.rng() * 0.22,
          (this.rng() - 0.5) * (1.5 - this.difficulty * 0.36),
        )
      }
    } else if (s.phase === 'flight') {
      const t = Math.min(1, elapsed / this.shot!.flightMs)
      const b = (s.ball = sampleShotPosition(this.shot!, t))
      // The AI sees only the current ball sample and its own stance.
      if (s.keeperSeat === 'p2' && !this.dive && elapsed >= this.readAt) {
        const miss = 0.82 - 0.2 * this.difficulty
        this.dive = {
          diveX: clamp(b.x / Math.max(0.2, t) + (this.rng() - 0.5) * miss, -1, 1),
          diveY: clamp(b.y + (this.rng() - 0.5) * miss, 0, 1),
          diveElapsedMs: elapsed,
        }
      }
      if (this.dive) s.keeperMotion = diveMotion(this.shot!, this.dive, s.keeperStanceX, elapsed)
      if (t >= 1) this.resolve()
    } else if (s.serverTimeMs >= s.phaseDeadlineMs) {
      if (s.phase === 'result' && s.lastKick?.dramatic) this.phase('replay', PENALTY_CLASH_REPLAY_MS)
      else if (s.winnerSeat) this.phase('ended', 0)
      else this.next()
    }
  }
}

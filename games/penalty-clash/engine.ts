import {
  createSeededRandom,
  PENALTY_CLASH_INTERMISSION_MS,
  PENALTY_CLASH_KEEPER_STANCE_MAX,
  PENALTY_CLASH_MAX_FLIGHT_MS,
  PENALTY_CLASH_MIN_FLIGHT_MS,
  PENALTY_CLASH_PREP_MS,
  PENALTY_CLASH_REGULATION_KICKS,
  PENALTY_CLASH_REPLAY_MS,
  type PenaltyClashActiveLaunch,
  type PenaltyClashDiveInput,
  type PenaltyClashEndReason,
  type PenaltyClashHighlightTag,
  type PenaltyClashKickOutcome,
  type PenaltyClashKickRecord,
  type PenaltyClashPhase,
  type PenaltyClashPlayerSummary,
  type PenaltyClashSeat,
  type PenaltyClashShotInput,
  type PenaltyClashStatePayload,
  type PenaltyClashTimingGrade,
  type PenaltyClashTrajectory,
  type RandomFn,
} from "@derasarium/shared";
import {
  BALL_END_RADIUS,
  BALL_START_RADIUS,
  clamp,
  GOAL_BOTTOM_Y,
  GOAL_HEIGHT,
  GOAL_LEFT_X,
  GOAL_POST_RADIUS,
  GOAL_RIGHT_X,
  GOAL_TOP_Y,
  GOAL_WIDTH,
  GOOD_TIMING_THRESHOLD,
  goalNormalizedToCanvas,
  HORIZON_Y,
  OVERPOWER_THRESHOLD,
  PENALTY_SPOT_X,
  PENALTY_SPOT_Y,
  PERFECT_TIMING_THRESHOLD,
  REPLAY_SPEED_FACTOR,
  STADIUM_COLORS,
  VIRTUAL_HEIGHT,
  VIRTUAL_WIDTH,
} from "./constants";

export type PenaltyClashLocalInput = {
  aimLeft?: boolean;
  aimRight?: boolean;
  aimUp?: boolean;
  aimDown?: boolean;
  pointerGoalX?: number;
  pointerGoalY?: number;
  chargeHeld?: boolean;
  timingTap?: boolean;
  diveX?: number;
  diveY?: number;
  diveTrigger?: boolean;
  skipReplay?: boolean;
  replayLast?: boolean;
};

// ---------------------------------------------------------------------------
// 1. Pure Deterministic Mechanical Physics (Shared by Practice AI & Server PvP)
// ---------------------------------------------------------------------------

export function classifyTimingGrade(timingOffset: number): PenaltyClashTimingGrade {
  const abs = Math.abs(clamp(timingOffset, -1, 1));
  if (abs <= PERFECT_TIMING_THRESHOLD) return "perfect";
  if (abs <= GOOD_TIMING_THRESHOLD) return "good";
  return "poor";
}

export function computeShotTrajectory(
  input: PenaltyClashShotInput,
  seed: number,
  kickIndex: number,
): PenaltyClashTrajectory {
  const aimX = clamp(input.aimX, -1, 1);
  const aimY = clamp(input.aimY, 0, 1);
  const power = clamp(input.power, 0, 1);
  const timingOffset = clamp(input.timingOffset, -1, 1);
  const timingGrade = classifyTimingGrade(timingOffset);

  const mixedSeed = (Math.imul(seed ^ 0x51f15e5, 2654435761) ^ Math.imul(kickIndex + 1, 0x9e3779b1)) >>> 0;
  const rng = createSeededRandom(mixedSeed).stream("shot");
  const jitterX = rng() * 2 - 1; // [-1, 1]
  const jitterY = rng() * 2 - 1; // [-1, 1]

  // Readable ball flight duration scaled smoothly by power and timing
  let flightMs = PENALTY_CLASH_MAX_FLIGHT_MS - power * (PENALTY_CLASH_MAX_FLIGHT_MS - PENALTY_CLASH_MIN_FLIGHT_MS);
  if (timingGrade === "perfect") flightMs -= 24;
  else if (timingGrade === "poor") flightMs += 36;
  flightMs = Math.round(clamp(flightMs, PENALTY_CLASH_MIN_FLIGHT_MS, PENALTY_CLASH_MAX_FLIGHT_MS));

  // Mechanical dispersion: perfect timing locks accuracy; overpower + poor timing risks wide/bar
  const overpowerExcess = Math.max(0, power - OVERPOWER_THRESHOLD) / (1 - OVERPOWER_THRESHOLD);
  let spreadX: number;
  let spreadY: number;
  let pullX = 0;
  let liftY = 0;

  if (timingGrade === "perfect") {
    spreadX = 0.028 + overpowerExcess * 0.02;
    spreadY = 0.025 + overpowerExcess * 0.025;
  } else if (timingGrade === "good") {
    spreadX = 0.085 + overpowerExcess * 0.11;
    spreadY = 0.075 + overpowerExcess * 0.13;
    pullX = timingOffset * 0.06;
    liftY = overpowerExcess * 0.08;
  } else {
    spreadX = 0.17 + overpowerExcess * 0.22;
    spreadY = 0.15 + overpowerExcess * 0.26;
    pullX = timingOffset * 0.22;
    liftY = 0.12 + overpowerExcess * 0.24;
  }

  let targetX = clamp(aimX + jitterX * spreadX + pullX, -1.32, 1.32);
  let targetY = clamp(aimY + jitterY * spreadY + liftY, 0.03, 1.32);

  // Subtle realistic inside/outside curl
  const curveX = clamp(aimX * (0.12 + power * 0.15) - timingOffset * 0.05, -0.32, 0.32);

  // Woodwork & goal frame interaction
  let woodworkHit: "none" | "post" | "crossbar" | "woodwork_in" = "none";
  const nearPost = Math.abs(targetX) >= 0.94 && Math.abs(targetX) <= 1.07 && targetY <= 1.05;
  const nearBar = targetY >= 0.94 && targetY <= 1.08 && Math.abs(targetX) <= 1.04;

  if (nearPost || nearBar) {
    // Perfect timing near the inside edge kisses the woodwork and goes IN!
    const insideEdge = Math.abs(targetX) <= 1.005 && targetY <= 1.005;
    if (timingGrade === "perfect" && insideEdge) {
      woodworkHit = "woodwork_in";
      targetX = clamp(targetX, -0.95, 0.95);
      targetY = clamp(targetY, 0.05, 0.95);
    } else if (nearBar && (!nearPost || targetY >= Math.abs(targetX))) {
      woodworkHit = "crossbar";
      targetY = 1.01;
    } else {
      woodworkHit = "post";
      targetX = Math.sign(targetX || 1) * 1.01;
    }
  }

  return {
    aimX,
    aimY,
    power,
    timingOffset,
    timingGrade,
    targetX,
    targetY,
    curveX,
    flightMs,
    woodworkHit,
  };
}

export function resolveKickOutcome(params: {
  kickIndex: number;
  roundNumber: number;
  suddenDeath: boolean;
  shooter: PenaltyClashSeat;
  keeper: PenaltyClashSeat;
  keeperStartX: number;
  trajectory: PenaltyClashTrajectory;
  dive: PenaltyClashDiveInput;
  isClutchWinner?: boolean;
}): PenaltyClashKickRecord {
  const { kickIndex, roundNumber, suddenDeath, shooter, keeper, trajectory } = params;
  const keeperStartX = clamp(params.keeperStartX, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
  const diveX = clamp(params.dive.diveX, -1, 1);
  const diveY = clamp(params.dive.diveY, 0, 1);
  const preCommitted = Boolean(params.dive.preCommitted);
  const diveElapsedMs = preCommitted ? 0 : clamp(params.dive.diveElapsedMs, 0, trajectory.flightMs);

  // Compute mechanical dive reach from starting stance + reaction latency
  const remainingMs = Math.max(0, trajectory.flightMs - diveElapsedMs);
  const travelFrac = preCommitted ? 1.0 : clamp(remainingMs / 340, 0.1, 1.0);

  // Horizontal max reach from starting stance is 0.78 normalized goal-half units
  const maxDx = 0.78 * travelFrac;
  const rawDx = diveX - keeperStartX;
  const actualDx = clamp(rawDx, -maxDx, maxDx);
  const diveReachX = clamp(keeperStartX + actualDx, -1.02, 1.02);

  // Vertical reach from ready stance (0.34)
  const readyY = 0.34;
  const maxDy = 0.68 * travelFrac;
  const rawDy = diveY - readyY;
  const actualDy = clamp(rawDy, -maxDy, maxDy);
  const diveReachY = clamp(readyY + actualDy, 0.04, 1.02);

  let outcome: PenaltyClashKickOutcome;
  let scored = false;

  if (trajectory.woodworkHit === "crossbar") {
    outcome = "crossbar";
  } else if (trajectory.woodworkHit === "post") {
    outcome = "post";
  } else if (Math.abs(trajectory.targetX) > 1.03 || trajectory.targetY > 1.03) {
    outcome = "wide";
  } else {
    // Ball is on target — compare ball position on goal plane against goalkeeper glove envelope
    const dx = trajectory.targetX - diveReachX;
    const dy = trajectory.targetY - diveReachY;

    // Slight reach bonus if keeper dove smoothly into the ball's corridor
    const cleanRx = 0.25;
    const cleanRy = 0.24;
    const normDist = Math.hypot(dx / cleanRx, dy / cleanRy);

    // High-power perfect top-corner strikes slightly shrink fingertip window
    const rocketPenalty = trajectory.timingGrade === "perfect" && trajectory.power >= 0.8 ? 0.14 : 0;
    const cleanThreshold = 1.0 - rocketPenalty * 0.5;
    const fingertipThreshold = 1.32 - rocketPenalty;

    if (normDist <= cleanThreshold) {
      outcome = "saved";
      scored = false;
    } else if (normDist <= fingertipThreshold) {
      outcome = "fingertip_save";
      scored = false;
    } else {
      outcome = "goal";
      scored = true;
    }
  }

  // Classify dramatic highlight & slow-motion replay tag deterministically
  let dramatic = false;
  let highlightTag: PenaltyClashHighlightTag = null;

  if (params.isClutchWinner && scored) {
    dramatic = true;
    highlightTag = "CLUTCH WINNER";
  } else if (outcome === "fingertip_save") {
    dramatic = true;
    highlightTag = "FINGERTIP SAVE";
  } else if (outcome === "saved") {
    const stretchDist = Math.hypot(diveReachX - keeperStartX, diveReachY - readyY);
    if (stretchDist >= 0.42 || diveReachY >= 0.68 || Math.abs(trajectory.targetX) >= 0.6) {
      dramatic = true;
      highlightTag = "FULL-STRETCH SAVE";
    }
  } else if (outcome === "goal") {
    if (trajectory.woodworkHit === "woodwork_in") {
      dramatic = true;
      highlightTag = "WOODWORK IN";
    } else if (Math.abs(trajectory.targetX) >= 0.64 && trajectory.targetY >= 0.66) {
      dramatic = true;
      highlightTag = "TOP BINS";
    } else if (trajectory.timingGrade === "perfect" && trajectory.power >= 0.76) {
      dramatic = true;
      highlightTag = "PERFECT ROCKET";
    }
  } else if (outcome === "crossbar") {
    dramatic = true;
    highlightTag = "OFF THE BAR";
  } else if (outcome === "post") {
    dramatic = true;
    highlightTag = "OFF THE POST";
  }

  return {
    kickIndex,
    roundNumber,
    suddenDeath,
    shooter,
    keeper,
    keeperStartX,
    diveX,
    diveY,
    diveElapsedMs,
    diveReachX,
    diveReachY,
    preCommitted,
    trajectory,
    outcome,
    scored,
    dramatic,
    highlightTag,
  };
}

export function evaluateShootoutStatus(params: {
  p1Goals: number;
  p2Goals: number;
  p1Kicks: number;
  p2Kicks: number;
  regulationKicks: number;
}): {
  ended: boolean;
  winner: PenaltyClashSeat | null;
  reason: PenaltyClashEndReason | null;
  suddenDeath: boolean;
} {
  const { p1Goals, p2Goals, p1Kicks, p2Kicks, regulationKicks } = params;

  // Regulation phase (kicks 1..regulationKicks per player)
  if (p1Kicks <= regulationKicks && p2Kicks <= regulationKicks) {
    const p1Remaining = regulationKicks - p1Kicks;
    const p2Remaining = regulationKicks - p2Kicks;

    if (p1Goals > p2Goals + p2Remaining) {
      const early = p1Kicks < regulationKicks || p2Kicks < regulationKicks;
      return {
        ended: true,
        winner: "p1",
        reason: early ? "early_clinch" : "regulation_win",
        suddenDeath: false,
      };
    }
    if (p2Goals > p1Goals + p1Remaining) {
      const early = p1Kicks < regulationKicks || p2Kicks < regulationKicks;
      return {
        ended: true,
        winner: "p2",
        reason: early ? "early_clinch" : "regulation_win",
        suddenDeath: false,
      };
    }

    if (p1Kicks === regulationKicks && p2Kicks === regulationKicks) {
      if (p1Goals === p2Goals) {
        return { ended: false, winner: null, reason: null, suddenDeath: true };
      }
      return {
        ended: true,
        winner: p1Goals > p2Goals ? "p1" : "p2",
        reason: "regulation_win",
        suddenDeath: false,
      };
    }

    return { ended: false, winner: null, reason: null, suddenDeath: false };
  }

  // Sudden death (pair-by-pair: only resolve once both players have taken equal kicks)
  if (p1Kicks === p2Kicks && p1Goals !== p2Goals) {
    return {
      ended: true,
      winner: p1Goals > p2Goals ? "p1" : "p2",
      reason: "sudden_death_win",
      suddenDeath: true,
    };
  }

  return { ended: false, winner: null, reason: null, suddenDeath: true };
}

// ---------------------------------------------------------------------------
// 2. PenaltyClashEngine (Practice vs Deterministic AI + PvP Canvas Renderer)
// ---------------------------------------------------------------------------

type ShootSubStage = "aim_power" | "timing_bar";

export class PenaltyClashEngine {
  public score = 0;
  public tickCount = 0;
  public gameOver = false;

  public regulationKicks = PENALTY_CLASH_REGULATION_KICKS;
  public kickIndex = 0;
  public roundNumber = 1;
  public suddenDeath = false;
  public phase: PenaltyClashPhase = "aiming";

  public p1Goals = 0;
  public p2Goals = 0;
  public p1Kicks = 0;
  public p2Kicks = 0;
  public p1Saves = 0;
  public p2Saves = 0;
  public p1Perfects = 0;
  public p2Perfects = 0;
  public p1Results: Array<"goal" | "miss"> = [];
  public p2Results: Array<"goal" | "miss"> = [];
  public p1Name = "You";
  public p2Name = "Striker AI";
  public winnerSeat: PenaltyClashSeat | null = null;
  public endReason: PenaltyClashEndReason | null = null;
  public history: PenaltyClashKickRecord[] = [];

  // Active kick state (Practice vs AI)
  public shooterSeat: PenaltyClashSeat = "p1";
  public keeperSeat: PenaltyClashSeat = "p2";
  public yourSeat: PenaltyClashSeat = "p1";

  public aimX = 0.0;
  public aimY = 0.48;
  public power = 0.0;
  public powerCharging = false;
  public shootSubStage: ShootSubStage = "aim_power";
  public timingPos = -1; // sweeps -1 -> +1 -> -1
  public timingDir: 1 | -1 = 1;
  public timingLockedOffset = 0;

  public keeperStanceX = 0;
  public keeperTargetX = 0;
  public playerDiveX = 0;
  public playerDiveY = 0.45;
  public playerDiveLocked = false;
  public playerDiveElapsedMs = 0;
  public playerPreCommitted = false;

  public activeLaunch: PenaltyClashActiveLaunch | null = null;
  public lastKick: PenaltyClashKickRecord | null = null;
  public phaseElapsedMs = 0;
  public phaseDurationMs = PENALTY_CLASH_PREP_MS;
  public replayActive = false;
  public replayProgress = 0; // 0..1
  public replayDurationMs = PENALTY_CLASH_REPLAY_MS;
  public replayManualTrigger = false;

  // PvP render-only mirror mode
  public pvpRenderMode = false;
  private pvpLocalClockMs = 0;
  private pvpLaunchElapsedMs = 0;
  private pvpReplayElapsedMs = 0;
  private pvpLastReplayKickIdx = -1;

  // Deterministic AI plan per kick
  private aiShootDelayMs = 1800;
  private aiShotPlan: PenaltyClashShotInput = { aimX: 0.4, aimY: 0.5, power: 0.7, timingOffset: 0.1 };
  private aiKeeperTargetX = 0;
  private aiKeeperDive: PenaltyClashDiveInput = { diveX: 0, diveY: 0.45, diveElapsedMs: 180 };

  private rng!: RandomFn;
  private width = VIRTUAL_WIDTH;
  private height = VIRTUAL_HEIGHT;

  public readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    this.reset();
  }

  public resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  public reset(): void {
    this.rng = createSeededRandom(this.seed).stream("practice-ai");
    this.score = 0;
    this.tickCount = 0;
    this.gameOver = false;
    this.regulationKicks = PENALTY_CLASH_REGULATION_KICKS;
    this.kickIndex = 0;
    this.roundNumber = 1;
    this.suddenDeath = false;
    this.p1Goals = 0;
    this.p2Goals = 0;
    this.p1Kicks = 0;
    this.p2Kicks = 0;
    this.p1Saves = 0;
    this.p2Saves = 0;
    this.p1Perfects = 0;
    this.p2Perfects = 0;
    this.p1Results = [];
    this.p2Results = [];
    this.p1Name = "You";
    this.p2Name = "Striker AI";
    this.winnerSeat = null;
    this.endReason = null;
    this.history = [];
    this.lastKick = null;
    this.activeLaunch = null;
    this.replayActive = false;
    this.replayProgress = 0;
    this.replayManualTrigger = false;
    this.pvpRenderMode = false;

    this.prepareKick(0);
  }

  private prepareKick(idx: number): void {
    this.kickIndex = idx;
    this.roundNumber = Math.floor(idx / 2) + 1;
    this.suddenDeath = this.roundNumber > this.regulationKicks;
    this.shooterSeat = idx % 2 === 0 ? "p1" : "p2";
    this.keeperSeat = this.shooterSeat === "p1" ? "p2" : "p1";

    this.phase = "aiming";
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = PENALTY_CLASH_PREP_MS;
    this.activeLaunch = null;
    this.replayActive = false;
    this.replayProgress = 0;

    this.aimX = 0;
    this.aimY = 0.48;
    this.power = 0;
    this.powerCharging = false;
    this.shootSubStage = "aim_power";
    this.timingPos = -1;
    this.timingDir = 1;

    this.keeperStanceX = 0;
    this.playerDiveX = 0;
    this.playerDiveY = 0.45;
    this.playerDiveLocked = false;
    this.playerDiveElapsedMs = 0;
    this.playerPreCommitted = false;

    // Seeded deterministic AI decisions for this kick
    this.aiKeeperTargetX = (this.rng() * 2 - 1) * 0.42;
    this.aiShootDelayMs = 1350 + Math.round(this.rng() * 1400);

    const cornerSign = this.rng() >= 0.5 ? 1 : -1;
    const aiAimX = cornerSign * (0.35 + this.rng() * 0.54);
    const aiAimY = 0.14 + this.rng() * 0.74;
    const aiPower = 0.46 + this.rng() * 0.44;
    const aiTiming = (this.rng() * 2 - 1) * 0.46;
    this.aiShotPlan = {
      aimX: clamp(aiAimX, -0.92, 0.92),
      aimY: clamp(aiAimY, 0.08, 0.92),
      power: clamp(aiPower, 0.35, 0.94),
      timingOffset: clamp(aiTiming, -0.75, 0.75),
    };
  }

  private planAiDiveForTrajectory(traj: PenaltyClashTrajectory): PenaltyClashDiveInput {
    // AI reads the shot with realistic human-like reaction + occasional misread
    const readRoll = this.rng();
    const reactionMs = 150 + Math.round(this.rng() * 210);
    if (readRoll < 0.58) {
      // Good read toward actual ball quadrant with realistic error
      const errX = (this.rng() * 2 - 1) * 0.34;
      const errY = (this.rng() * 2 - 1) * 0.32;
      return {
        diveX: clamp(traj.targetX + errX, -1, 1),
        diveY: clamp(traj.targetY + errY, 0.06, 0.94),
        diveElapsedMs: reactionMs,
        preCommitted: false,
      };
    }
    // Guessed wrong side or wrong height
    const wrongSide = -Math.sign(traj.targetX || 1) * (0.45 + this.rng() * 0.45);
    return {
      diveX: clamp(wrongSide, -1, 1),
      diveY: clamp(0.2 + this.rng() * 0.55, 0.06, 0.92),
      diveElapsedMs: Math.round(reactionMs * 0.7),
      preCommitted: true,
    };
  }

  private launchPracticeShot(shot: PenaltyClashShotInput): void {
    const traj = computeShotTrajectory(shot, this.seed, this.kickIndex);
    this.activeLaunch = {
      kickIndex: this.kickIndex,
      launchAtMs: this.phaseElapsedMs,
      flightMs: traj.flightMs,
      targetX: traj.targetX,
      targetY: traj.targetY,
      curveX: traj.curveX,
      power: traj.power,
      timingGrade: traj.timingGrade,
      woodworkHit: traj.woodworkHit,
    };
    if (this.shooterSeat === "p1") {
      this.aiKeeperDive = this.planAiDiveForTrajectory(traj);
    }
    this.phase = "flight";
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = traj.flightMs;
  }

  private finalizePracticeKick(): void {
    if (!this.activeLaunch) return;
    const shot: PenaltyClashShotInput =
      this.shooterSeat === "p1"
        ? { aimX: this.aimX, aimY: this.aimY, power: this.power, timingOffset: this.timingLockedOffset }
        : this.aiShotPlan;
    const traj = computeShotTrajectory(shot, this.seed, this.kickIndex);

    const dive: PenaltyClashDiveInput =
      this.keeperSeat === "p1"
        ? this.playerDiveLocked
          ? {
              diveX: this.playerDiveX,
              diveY: this.playerDiveY,
              diveElapsedMs: this.playerDiveElapsedMs,
              preCommitted: this.playerPreCommitted,
            }
          : {
              diveX: this.keeperStanceX,
              diveY: 0.34,
              diveElapsedMs: traj.flightMs,
              preCommitted: false,
            }
        : this.aiKeeperDive;

    // Preview whether scoring would clinch the match to tag CLUTCH WINNER
    const previewP1Goals = this.p1Goals + (this.shooterSeat === "p1" ? 1 : 0);
    const previewP2Goals = this.p2Goals + (this.shooterSeat === "p2" ? 1 : 0);
    const previewStatus = evaluateShootoutStatus({
      p1Goals: previewP1Goals,
      p2Goals: previewP2Goals,
      p1Kicks: this.p1Kicks + (this.shooterSeat === "p1" ? 1 : 0),
      p2Kicks: this.p2Kicks + (this.shooterSeat === "p2" ? 1 : 0),
      regulationKicks: this.regulationKicks,
    });

    const record = resolveKickOutcome({
      kickIndex: this.kickIndex,
      roundNumber: this.roundNumber,
      suddenDeath: this.suddenDeath,
      shooter: this.shooterSeat,
      keeper: this.keeperSeat,
      keeperStartX: this.keeperStanceX,
      trajectory: traj,
      dive,
      isClutchWinner: previewStatus.ended && previewStatus.winner === this.shooterSeat,
    });

    this.history.push(record);
    this.lastKick = record;

    if (this.shooterSeat === "p1") {
      this.p1Kicks++;
      if (record.scored) {
        this.p1Goals++;
        this.p1Results.push("goal");
        this.score += 250 + (record.trajectory.timingGrade === "perfect" ? 100 : 0) + (record.dramatic ? 75 : 0);
      } else {
        this.p1Results.push("miss");
      }
      if (record.trajectory.timingGrade === "perfect") this.p1Perfects++;
      if (record.outcome === "saved" || record.outcome === "fingertip_save") this.p2Saves++;
    } else {
      this.p2Kicks++;
      if (record.scored) {
        this.p2Goals++;
        this.p2Results.push("goal");
      } else {
        this.p2Results.push("miss");
      }
      if (record.trajectory.timingGrade === "perfect") this.p2Perfects++;
      if (record.outcome === "saved" || record.outcome === "fingertip_save") {
        this.p1Saves++;
        this.score += record.outcome === "fingertip_save" ? 300 : 220;
      }
    }

    const status = evaluateShootoutStatus({
      p1Goals: this.p1Goals,
      p2Goals: this.p2Goals,
      p1Kicks: this.p1Kicks,
      p2Kicks: this.p2Kicks,
      regulationKicks: this.regulationKicks,
    });
    this.suddenDeath = status.suddenDeath;
    if (status.ended) {
      this.winnerSeat = status.winner;
      this.endReason = status.reason;
      if (status.winner === "p1") {
        this.score += 500;
      }
    }

    this.phase = "result";
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = PENALTY_CLASH_INTERMISSION_MS;
  }

  public triggerReplayLast(): void {
    if (!this.lastKick || this.phase === "flight") return;
    this.replayActive = true;
    this.replayProgress = 0;
    this.replayManualTrigger = true;
    this.phase = "replay";
    this.phaseElapsedMs = 0;
    this.phaseDurationMs = PENALTY_CLASH_REPLAY_MS;
  }

  public applyPvpState(state: PenaltyClashStatePayload): void {
    this.pvpRenderMode = true;
    this.regulationKicks = state.regulationKicks;
    this.kickIndex = state.kickIndex;
    this.roundNumber = state.roundNumber;
    this.suddenDeath = state.suddenDeath;
    this.yourSeat = state.yourSeat;
    this.shooterSeat = state.shooterSeat;
    this.keeperSeat = state.keeperSeat;
    this.keeperStanceX = state.keeperStanceX;
    this.phase = state.phase;
    this.activeLaunch = state.activeLaunch;
    this.lastKick = state.lastKick;
    this.replayActive = state.replayActive;
    this.winnerSeat = state.winnerSeat;
    this.endReason = state.endReason;
    this.gameOver = state.phase === "ended";
    this.playerDiveLocked = state.yourDiveLocked;

    const p1Summary: PenaltyClashPlayerSummary = state.yourSeat === "p1" ? state.you : state.opponent;
    const p2Summary: PenaltyClashPlayerSummary = state.yourSeat === "p2" ? state.you : state.opponent;
    this.p1Name = p1Summary.username;
    this.p2Name = p2Summary.username;
    this.p1Goals = p1Summary.goals;
    this.p2Goals = p2Summary.goals;
    this.p1Kicks = p1Summary.kicksTaken;
    this.p2Kicks = p2Summary.kicksTaken;
    this.p1Saves = p1Summary.saves;
    this.p2Saves = p2Summary.saves;
    this.p1Perfects = p1Summary.perfectShots;
    this.p2Perfects = p2Summary.perfectShots;
    this.p1Results = [...p1Summary.results];
    this.p2Results = [...p2Summary.results];
    this.score = state.you.goals * 100 + state.you.saves * 10 + state.you.perfectShots;

    const elapsed = Math.max(0, state.serverTimeMs - state.phaseStartedAtMs);
    const total = Math.max(1, state.phaseDeadlineMs - state.phaseStartedAtMs);
    this.phaseElapsedMs = elapsed;
    this.phaseDurationMs = total;
    this.pvpLocalClockMs = 0;

    if (state.phase === "flight" && state.activeLaunch) {
      this.pvpLaunchElapsedMs = Math.max(0, state.serverTimeMs - state.activeLaunch.launchAtMs);
    } else {
      this.pvpLaunchElapsedMs = 0;
    }

    if (state.phase === "replay" && state.lastKick && state.lastKick.kickIndex !== this.pvpLastReplayKickIdx) {
      this.pvpLastReplayKickIdx = state.lastKick.kickIndex;
      this.pvpReplayElapsedMs = elapsed;
    } else if (state.phase !== "replay") {
      this.pvpReplayElapsedMs = 0;
    }
  }

  public advancePvpVisual(dtSec: number): void {
    if (!this.pvpRenderMode) return;
    const dtMs = dtSec * 1000;
    this.tickCount++;
    this.pvpLocalClockMs += dtMs;
    this.phaseElapsedMs += dtMs;
    if (this.phase === "flight") {
      this.pvpLaunchElapsedMs += dtMs;
    }
    if (this.phase === "replay") {
      this.pvpReplayElapsedMs += dtMs;
      this.replayProgress = clamp(this.pvpReplayElapsedMs / Math.max(1, this.phaseDurationMs), 0, 1);
    }
  }

  public update(dtSec: number, input: PenaltyClashLocalInput): "collision" | null {
    if (this.gameOver) return "collision";

    this.tickCount++;
    const dtMs = dtSec * 1000;
    this.phaseElapsedMs += dtMs;

    if (input.replayLast && this.phase === "result" && this.lastKick) {
      this.triggerReplayLast();
      return null;
    }

    if (this.phase === "aiming") {
      if (this.shooterSeat === "p1") {
        // AI goalkeeper actively shifts along the goal line pre-shot
        const diff = this.aiKeeperTargetX - this.keeperStanceX;
        this.keeperStanceX += clamp(diff, -0.8 * dtSec, 0.8 * dtSec);
        if (Math.abs(diff) < 0.04 && this.tickCount % 70 === 0) {
          this.aiKeeperTargetX = (this.rng() * 2 - 1) * 0.48;
        }

        // Player aiming via pointer or keyboard
        if (input.pointerGoalX !== undefined && input.pointerGoalY !== undefined && this.shootSubStage === "aim_power") {
          this.aimX = clamp(input.pointerGoalX, -1, 1);
          this.aimY = clamp(input.pointerGoalY, 0, 1);
        } else if (this.shootSubStage === "aim_power") {
          const aimSpeed = 1.45 * dtSec;
          if (input.aimLeft) this.aimX = clamp(this.aimX - aimSpeed, -1, 1);
          if (input.aimRight) this.aimX = clamp(this.aimX + aimSpeed, -1, 1);
          if (input.aimUp) this.aimY = clamp(this.aimY + aimSpeed * 0.85, 0, 1);
          if (input.aimDown) this.aimY = clamp(this.aimY - aimSpeed * 0.85, 0, 1);
        }

        // Stage A: Hold to charge power -> Release to start Timed-Finishing bar
        if (this.shootSubStage === "aim_power") {
          if (input.chargeHeld) {
            this.powerCharging = true;
            this.power = clamp(this.power + 0.92 * dtSec, 0.08, 1);
            if (this.power >= 1) {
              this.powerCharging = false;
              this.shootSubStage = "timing_bar";
              this.timingPos = -1;
              this.timingDir = 1;
            }
          } else if (this.powerCharging) {
            // Released charge -> enter timed finishing sweet spot bar
            this.powerCharging = false;
            this.shootSubStage = "timing_bar";
            this.timingPos = -1;
            this.timingDir = 1;
          } else if (input.timingTap) {
            // Quick tap shoots at default crisp power & starts timing bar
            this.power = 0.68;
            this.shootSubStage = "timing_bar";
            this.timingPos = -1;
            this.timingDir = 1;
          }
        } else {
          // Stage B: Sweeping timing bar (-1 -> +1 -> -1)
          const sweepSpeed = 2.65 * dtSec;
          this.timingPos += this.timingDir * sweepSpeed;
          if (this.timingPos >= 1) {
            this.timingPos = 1;
            this.timingDir = -1;
          } else if (this.timingPos <= -1) {
            this.timingPos = -1;
            this.timingDir = 1;
          }

          if (input.timingTap) {
            this.timingLockedOffset = clamp(this.timingPos, -1, 1);
            this.launchPracticeShot({
              aimX: this.aimX,
              aimY: this.aimY,
              power: this.power,
              timingOffset: this.timingLockedOffset,
            });
            return null;
          }
        }

        // Prep timer auto-kick fallback
        if (this.phaseElapsedMs >= this.phaseDurationMs) {
          this.power = this.power > 0.1 ? this.power : 0.35;
          this.timingLockedOffset = 0.72;
          this.launchPracticeShot({
            aimX: this.aimX,
            aimY: this.aimY,
            power: this.power,
            timingOffset: this.timingLockedOffset,
          });
        }
      } else {
        // AI is shooting; Player (P1) is Goalkeeper!
        const slideSpeed = 1.35 * dtSec;
        if (input.aimLeft) {
          this.keeperStanceX = clamp(this.keeperStanceX - slideSpeed, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
        }
        if (input.aimRight) {
          this.keeperStanceX = clamp(this.keeperStanceX + slideSpeed, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
        }
        if (input.pointerGoalX !== undefined && !this.playerDiveLocked) {
          const targetStance = clamp(input.pointerGoalX, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
          this.keeperStanceX += clamp(targetStance - this.keeperStanceX, -2.0 * dtSec, 2.0 * dtSec);
        }

        // Optional pre-committed dive before AI shoots
        if (input.diveTrigger && !this.playerDiveLocked) {
          this.playerDiveLocked = true;
          this.playerPreCommitted = true;
          this.playerDiveElapsedMs = 0;
          this.playerDiveX = clamp(input.diveX ?? this.keeperStanceX, -1, 1);
          this.playerDiveY = clamp(input.diveY ?? 0.45, 0, 1);
        }

        if (this.phaseElapsedMs >= this.aiShootDelayMs) {
          this.launchPracticeShot(this.aiShotPlan);
        }
      }
      return null;
    }

    if (this.phase === "flight" && this.activeLaunch) {
      // Goalkeeper live reactive dive during the 430ms-660ms ball flight window!
      if (this.keeperSeat === "p1" && !this.playerDiveLocked && input.diveTrigger) {
        this.playerDiveLocked = true;
        this.playerPreCommitted = false;
        this.playerDiveElapsedMs = clamp(this.phaseElapsedMs, 0, this.activeLaunch.flightMs);
        this.playerDiveX = clamp(input.diveX ?? 0, -1, 1);
        this.playerDiveY = clamp(input.diveY ?? 0.48, 0, 1);
      }

      if (this.phaseElapsedMs >= this.activeLaunch.flightMs) {
        this.finalizePracticeKick();
      }
      return null;
    }

    if (this.phase === "result") {
      if (this.phaseElapsedMs >= this.phaseDurationMs) {
        if (this.lastKick?.dramatic && !this.replayManualTrigger) {
          this.replayActive = true;
          this.replayProgress = 0;
          this.phase = "replay";
          this.phaseElapsedMs = 0;
          this.phaseDurationMs = PENALTY_CLASH_REPLAY_MS;
        } else if (this.winnerSeat !== null) {
          this.phase = "ended";
          this.gameOver = true;
          return "collision";
        } else {
          this.replayManualTrigger = false;
          this.prepareKick(this.kickIndex + 1);
        }
      }
      return null;
    }

    if (this.phase === "replay") {
      this.replayProgress = clamp(this.phaseElapsedMs / Math.max(1, this.phaseDurationMs), 0, 1);
      if (input.skipReplay || this.phaseElapsedMs >= this.phaseDurationMs) {
        this.replayActive = false;
        this.replayManualTrigger = false;
        if (this.winnerSeat !== null) {
          this.phase = "ended";
          this.gameOver = true;
          return "collision";
        }
        this.prepareKick(this.kickIndex + 1);
      }
      return null;
    }

    return this.gameOver ? "collision" : null;
  }

  // -------------------------------------------------------------------------
  // 3. Broadcast-Quality 1280x720 Stadium Canvas Renderer
  //    (Strictly compatible with headless Canvas mock — zero NaN, zero purple)
  // -------------------------------------------------------------------------

  private computeBallState(
    t: number,
    targetX: number,
    targetY: number,
    curveX: number,
    outcome: PenaltyClashKickOutcome | null,
  ): { x: number; y: number; radius: number } {
    const clampedT = clamp(t, 0, 1.35);
    const flightT = Math.min(1, clampedT);
    const goalPt = goalNormalizedToCanvas(targetX, targetY);

    // Quadratic Bezier arc with horizontal curve + parabolic lift
    const ctrlX = (PENALTY_SPOT_X + goalPt.x) / 2 + curveX * (GOAL_WIDTH * 0.42);
    const ctrlY = Math.min(PENALTY_SPOT_Y, goalPt.y) - 62;

    const inv = 1 - flightT;
    let bx = inv * inv * PENALTY_SPOT_X + 2 * inv * flightT * ctrlX + flightT * flightT * goalPt.x;
    let by = inv * inv * PENALTY_SPOT_Y + 2 * inv * flightT * ctrlY + flightT * flightT * goalPt.y;
    let radius = BALL_START_RADIUS + (BALL_END_RADIUS - BALL_START_RADIUS) * flightT;

    // Post-impact rebound/net settle for t > 1
    if (clampedT > 1 && outcome) {
      const after = clampedT - 1;
      if (outcome === "goal") {
        // Settle softly down into the net
        by += after * 42;
        radius = Math.max(9.5, radius - after * 2);
      } else if (outcome === "saved" || outcome === "fingertip_save") {
        // Deflect outward from gloves
        const dir = Math.sign(targetX || 1);
        bx += dir * after * 190;
        by -= after * 65 - after * after * 140;
      } else if (outcome === "post") {
        bx += Math.sign(targetX || 1) * after * 220;
        by += after * 90;
      } else if (outcome === "crossbar") {
        by -= after * 190;
      } else {
        bx += Math.sign(targetX || 1) * after * 120;
        by -= after * 40;
      }
    }

    return { x: bx, y: by, radius };
  }

  private drawStadiumBackground(ctx: CanvasRenderingContext2D): void {
    // Deep night stadium sky
    ctx.fillStyle = STADIUM_COLORS.skyTop;
    ctx.fillRect(0, 0, VIRTUAL_WIDTH, HORIZON_Y);

    // Upper stadium horizon band
    ctx.fillStyle = STADIUM_COLORS.skyHorizon;
    ctx.fillRect(0, 120, VIRTUAL_WIDTH, HORIZON_Y - 120);

    // Twin golden stadium floodlight beams
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = STADIUM_COLORS.goldBright;
    ctx.beginPath();
    ctx.moveTo(150, 56);
    ctx.lineTo(540, HORIZON_Y + 40);
    ctx.lineTo(290, HORIZON_Y + 40);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(1130, 56);
    ctx.lineTo(990, HORIZON_Y + 40);
    ctx.lineTo(740, HORIZON_Y + 40);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Floodlight towers
    for (const fx of [150, 1130]) {
      ctx.fillStyle = "#162235";
      ctx.fillRect(fx - 6, 56, 12, 160);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(fx - 34, 40, 68, 20);
      ctx.fillStyle = STADIUM_COLORS.goldBright;
      for (let i = -24; i <= 24; i += 12) {
        ctx.fillRect(fx + i - 3, 44, 6, 12);
      }
    }

    // Stadium stands & tiered seating silhouette
    ctx.fillStyle = STADIUM_COLORS.crowdBase;
    ctx.fillRect(0, 210, VIRTUAL_WIDTH, HORIZON_Y - 210);
    ctx.fillStyle = STADIUM_COLORS.crowdLight;
    for (let row = 0; row < 5; row++) {
      const sy = 224 + row * 26;
      ctx.fillRect(0, sy, VIRTUAL_WIDTH, 10);
    }

    // Glowing emerald LED pitch perimeter boards
    ctx.fillStyle = "#081c18";
    ctx.fillRect(0, HORIZON_Y - 24, VIRTUAL_WIDTH, 24);
    ctx.fillStyle = STADIUM_COLORS.emerald;
    ctx.fillRect(0, HORIZON_Y - 24, VIRTUAL_WIDTH, 3);
    ctx.fillStyle = "#0f3d2e";
    for (let bx = 24; bx < VIRTUAL_WIDTH; bx += 180) {
      ctx.fillRect(bx, HORIZON_Y - 17, 130, 10);
    }

    // Striped emerald stadium turf (perspective bands)
    ctx.fillStyle = STADIUM_COLORS.pitchDark;
    ctx.fillRect(0, HORIZON_Y, VIRTUAL_WIDTH, VIRTUAL_HEIGHT - HORIZON_Y);

    const bands = [
      { y: HORIZON_Y, h: 34, color: STADIUM_COLORS.pitchLight },
      { y: HORIZON_Y + 68, h: 48, color: STADIUM_COLORS.pitchLight },
      { y: HORIZON_Y + 164, h: 64, color: STADIUM_COLORS.pitchLight },
      { y: HORIZON_Y + 286, h: 70, color: STADIUM_COLORS.pitchStripe },
    ];
    for (const band of bands) {
      ctx.fillStyle = band.color;
      ctx.fillRect(0, band.y, VIRTUAL_WIDTH, band.h);
    }

    // Pitch chalk lines (goal line, penalty box perspective, penalty spot)
    ctx.strokeStyle = STADIUM_COLORS.lineWhite;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, GOAL_BOTTOM_Y);
    ctx.lineTo(VIRTUAL_WIDTH, GOAL_BOTTOM_Y);
    // 6-yard box perspective lines
    ctx.moveTo(295, GOAL_BOTTOM_Y);
    ctx.lineTo(185, 512);
    ctx.lineTo(1095, 512);
    ctx.lineTo(985, GOAL_BOTTOM_Y);
    // 18-yard outer sidelines
    ctx.moveTo(140, GOAL_BOTTOM_Y);
    ctx.lineTo(-40, VIRTUAL_HEIGHT);
    ctx.moveTo(1140, GOAL_BOTTOM_Y);
    ctx.lineTo(1320, VIRTUAL_HEIGHT);
    ctx.stroke();

    // Penalty spot
    ctx.fillStyle = STADIUM_COLORS.lineWhite;
    ctx.beginPath();
    ctx.arc(PENALTY_SPOT_X, PENALTY_SPOT_Y + 14, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawGoalFrameAndNet(ctx: CanvasRenderingContext2D, netRipple: number): void {
    const backInsetX = 28;
    const backInsetY = 18;
    const rippleShift = netRipple > 0 ? Math.sin(this.tickCount * 0.7) * 5 * netRipple : 0;

    // Back dark depth fill inside goal mouth
    ctx.save();
    ctx.fillStyle = "rgba(4, 9, 18, 0.56)";
    ctx.fillRect(GOAL_LEFT_X, GOAL_TOP_Y, GOAL_WIDTH, GOAL_HEIGHT);

    // Goal net mesh lines
    ctx.strokeStyle = STADIUM_COLORS.netLine;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const cols = 20;
    for (let i = 0; i <= cols; i++) {
      const fx = GOAL_LEFT_X + (GOAL_WIDTH * i) / cols;
      const bx = GOAL_LEFT_X + backInsetX + ((GOAL_WIDTH - backInsetX * 2) * i) / cols + rippleShift;
      ctx.moveTo(fx, GOAL_TOP_Y);
      ctx.lineTo(bx, GOAL_TOP_Y + backInsetY);
      ctx.lineTo(bx, GOAL_BOTTOM_Y - 12);
    }
    const rows = 8;
    for (let r = 0; r <= rows; r++) {
      const fy = GOAL_TOP_Y + (GOAL_HEIGHT * r) / rows;
      const by = GOAL_TOP_Y + backInsetY + ((GOAL_HEIGHT - backInsetY - 12) * r) / rows;
      ctx.moveTo(GOAL_LEFT_X, fy);
      ctx.lineTo(GOAL_LEFT_X + backInsetX + rippleShift, by);
      ctx.lineTo(GOAL_RIGHT_X - backInsetX + rippleShift, by);
      ctx.lineTo(GOAL_RIGHT_X, fy);
    }
    ctx.stroke();

    // Metallic white goal posts and crossbar with subtle shadow
    ctx.fillStyle = STADIUM_COLORS.postShadow;
    ctx.fillRect(GOAL_LEFT_X - GOAL_POST_RADIUS + 2, GOAL_TOP_Y - GOAL_POST_RADIUS + 2, GOAL_WIDTH + GOAL_POST_RADIUS * 2, GOAL_POST_RADIUS + 2);

    ctx.fillStyle = STADIUM_COLORS.postMetal;
    // Left post
    ctx.fillRect(GOAL_LEFT_X - GOAL_POST_RADIUS, GOAL_TOP_Y - GOAL_POST_RADIUS, GOAL_POST_RADIUS, GOAL_HEIGHT + GOAL_POST_RADIUS);
    // Right post
    ctx.fillRect(GOAL_RIGHT_X, GOAL_TOP_Y - GOAL_POST_RADIUS, GOAL_POST_RADIUS, GOAL_HEIGHT + GOAL_POST_RADIUS);
    // Crossbar
    ctx.fillRect(GOAL_LEFT_X - GOAL_POST_RADIUS, GOAL_TOP_Y - GOAL_POST_RADIUS, GOAL_WIDTH + GOAL_POST_RADIUS * 2, GOAL_POST_RADIUS);

    ctx.restore();
  }

  private drawGoalkeeper(
    ctx: CanvasRenderingContext2D,
    startXNorm: number,
    reachXNorm: number,
    reachYNorm: number,
    diveProgress: number,
    isDiving: boolean,
  ): void {
    const t = isDiving ? clamp(diveProgress, 0, 1) : 0;
    const ease = 1 - (1 - t) * (1 - t);
    const curXNorm = startXNorm + (reachXNorm - startXNorm) * ease;
    const curYNorm = 0.34 + (reachYNorm - 0.34) * ease;
    const center = goalNormalizedToCanvas(curXNorm, curYNorm);

    ctx.save();
    // Ground shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
    ctx.beginPath();
    ctx.arc(center.x, GOAL_BOTTOM_Y + 4, 24, 0, Math.PI * 2);
    ctx.fill();

    const diveDx = reachXNorm - startXNorm;
    const divingHoriz = isDiving && Math.abs(diveDx) > 0.14;
    const dir = diveDx >= 0 ? 1 : -1;

    if (divingHoriz) {
      // Full-stretch diving athletic pose
      const bodyLen = 58;
      const tailX = center.x - dir * bodyLen * 0.72;
      const tailY = center.y + 18 * (1 - ease * 0.3);
      const gloveX = center.x + dir * 32;
      const gloveY = center.y - 6;

      // Legs / shorts
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(tailX - dir * 18, tailY + 6);
      ctx.lineTo(tailX + dir * 12, tailY - 2);
      ctx.stroke();

      // Torso jersey
      ctx.strokeStyle = STADIUM_COLORS.keeperJersey;
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.moveTo(tailX + dir * 8, tailY - 2);
      ctx.lineTo(center.x + dir * 6, center.y);
      ctx.stroke();

      // Jersey highlight stripe
      ctx.strokeStyle = STADIUM_COLORS.keeperJerseyHi;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(tailX + dir * 12, tailY - 5);
      ctx.lineTo(center.x + dir * 6, center.y - 3);
      ctx.stroke();

      // Head
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(center.x + dir * 12, center.y - 12, 11, 0, Math.PI * 2);
      ctx.fill();

      // Outstretched arms & glowing golden gloves
      ctx.strokeStyle = STADIUM_COLORS.keeperJerseyHi;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(center.x + dir * 4, center.y - 2);
      ctx.lineTo(gloveX, gloveY);
      ctx.stroke();

      ctx.fillStyle = STADIUM_COLORS.keeperGlove;
      ctx.beginPath();
      ctx.arc(gloveX, gloveY, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = STADIUM_COLORS.keeperGloveHi;
      ctx.beginPath();
      ctx.arc(gloveX, gloveY, 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Ready stance (athletic crouch on goal line, swaying slightly)
      const sway = Math.sin(this.tickCount * 0.14) * 3;
      const gx = center.x;
      const feetY = GOAL_BOTTOM_Y + 2;
      const hipY = feetY - 46;
      const shoulderY = hipY - 40 + sway;

      // Legs
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(gx - 12, feetY);
      ctx.lineTo(gx - 8, hipY);
      ctx.moveTo(gx + 12, feetY);
      ctx.lineTo(gx + 8, hipY);
      ctx.stroke();

      // Jersey torso
      ctx.fillStyle = STADIUM_COLORS.keeperJersey;
      ctx.fillRect(gx - 18, shoulderY, 36, 42);
      ctx.fillStyle = STADIUM_COLORS.keeperJerseyHi;
      ctx.fillRect(gx - 18, shoulderY, 36, 9);

      // Head
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(gx, shoulderY - 12, 12, 0, Math.PI * 2);
      ctx.fill();

      // Arms + gloves ready at sides
      ctx.strokeStyle = STADIUM_COLORS.keeperJersey;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(gx - 18, shoulderY + 8);
      ctx.lineTo(gx - 34, shoulderY + 24);
      ctx.moveTo(gx + 18, shoulderY + 8);
      ctx.lineTo(gx + 34, shoulderY + 24);
      ctx.stroke();

      for (const glx of [gx - 36, gx + 36]) {
        ctx.fillStyle = STADIUM_COLORS.keeperGlove;
        ctx.beginPath();
        ctx.arc(glx, shoulderY + 24, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = STADIUM_COLORS.keeperGloveHi;
        ctx.beginPath();
        ctx.arc(glx, shoulderY + 24, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawSoccerBall(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, glowColor?: string): void {
    ctx.save();
    if (glowColor) {
      ctx.fillStyle = glowColor;
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.arc(x, y, radius * 1.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // White sphere
    ctx.fillStyle = STADIUM_COLORS.ballWhite;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();

    // Classic dark pentagon accents
    ctx.fillStyle = STADIUM_COLORS.ballPanel;
    const pR = Math.max(2.5, radius * 0.34);
    ctx.beginPath();
    ctx.arc(x, y, pR, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const ang = (i * Math.PI * 2) / 5 + this.tickCount * 0.04;
      ctx.beginPath();
      ctx.arc(x + Math.cos(ang) * radius * 0.72, y + Math.sin(ang) * radius * 0.72, pR * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawBallTrail(
    ctx: CanvasRenderingContext2D,
    tMax: number,
    targetX: number,
    targetY: number,
    curveX: number,
    grade: PenaltyClashTimingGrade,
  ): void {
    const color =
      grade === "perfect"
        ? STADIUM_COLORS.emeraldBright
        : grade === "good"
          ? STADIUM_COLORS.sky
          : STADIUM_COLORS.gold;
    const steps = 12;
    const endT = Math.min(1, tMax);
    if (endT <= 0.05) return;

    ctx.save();
    for (let i = 1; i <= steps; i++) {
      const st = (endT * i) / steps;
      const pt = this.computeBallState(st, targetX, targetY, curveX, null);
      ctx.globalAlpha = (i / steps) * 0.42;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(3, pt.radius * 0.72), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawTopScoreboard(ctx: CanvasRenderingContext2D): void {
    const barW = 760;
    const barH = 74;
    const barX = Math.round((VIRTUAL_WIDTH - barW) / 2);
    const barY = 14;

    ctx.fillStyle = "rgba(7, 10, 16, 0.88)";
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = STADIUM_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX, barY, barW, barH);

    // Center score pill
    const scoreBoxW = 144;
    const scoreBoxX = VIRTUAL_WIDTH / 2 - scoreBoxW / 2;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(scoreBoxX, barY + 6, scoreBoxW, barH - 12);
    ctx.strokeStyle = this.suddenDeath ? STADIUM_COLORS.gold : STADIUM_COLORS.emerald;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(scoreBoxX, barY + 6, scoreBoxW, barH - 12);

    ctx.fillStyle = STADIUM_COLORS.textPrimary;
    ctx.font = "700 30px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${this.p1Goals} - ${this.p2Goals}`, VIRTUAL_WIDTH / 2, barY + 30);

    const badgeText = this.suddenDeath
      ? `SUDDEN DEATH · R${this.roundNumber}`
      : `KICK ${Math.min(this.roundNumber, this.regulationKicks)} / ${this.regulationKicks}`;
    ctx.fillStyle = this.suddenDeath ? STADIUM_COLORS.goldBright : STADIUM_COLORS.emeraldBright;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.fillText(badgeText, VIRTUAL_WIDTH / 2, barY + 56);

    // Left player (P1)
    ctx.fillStyle = this.shooterSeat === "p1" ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.textPrimary;
    ctx.font = "700 15px 'Space Grotesk', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const p1Tag = this.shooterSeat === "p1" ? "SHOOTING" : "KEEPER";
    ctx.fillText(`${this.p1Name.slice(0, 14)} · ${p1Tag}`, barX + 18, barY + 12);

    // Right player (P2)
    ctx.fillStyle = this.shooterSeat === "p2" ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.textPrimary;
    ctx.textAlign = "right";
    const p2Tag = this.shooterSeat === "p2" ? "SHOOTING" : "KEEPER";
    ctx.fillText(`${p2Tag} · ${this.p2Name.slice(0, 14)}`, barX + barW - 18, barY + 12);

    // Kick history dots for P1 and P2
    const dotSlots = Math.max(this.regulationKicks, this.p1Results.length, this.p2Results.length);
    const dotStep = Math.min(24, Math.floor(240 / Math.max(1, dotSlots)));
    for (let i = 0; i < dotSlots; i++) {
      // P1 dot (left to center)
      const p1x = barX + 26 + i * dotStep;
      const p1y = barY + 50;
      const r1 = this.p1Results[i];
      ctx.fillStyle = r1 === "goal" ? STADIUM_COLORS.emerald : r1 === "miss" ? STADIUM_COLORS.danger : "#1e293b";
      ctx.beginPath();
      ctx.arc(p1x, p1y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = r1 ? "#f8fafc" : "#334155";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // P2 dot (right to center)
      const p2x = barX + barW - 26 - (dotSlots - 1 - i) * dotStep;
      const p2y = barY + 50;
      const r2 = this.p2Results[i];
      ctx.fillStyle = r2 === "goal" ? STADIUM_COLORS.emerald : r2 === "miss" ? STADIUM_COLORS.danger : "#1e293b";
      ctx.beginPath();
      ctx.arc(p2x, p2y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = r2 ? "#f8fafc" : "#334155";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Countdown clock pill on far right during aiming
    if (this.phase === "aiming") {
      const remSec = Math.max(0, Math.ceil((this.phaseDurationMs - this.phaseElapsedMs) / 1000));
      const pillX = barX + barW + 16;
      ctx.fillStyle = "rgba(7, 10, 16, 0.88)";
      ctx.fillRect(pillX, barY + 12, 92, 50);
      ctx.strokeStyle = remSec <= 3 ? STADIUM_COLORS.danger : STADIUM_COLORS.panelBorder;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pillX, barY + 12, 92, 50);
      ctx.fillStyle = remSec <= 3 ? STADIUM_COLORS.danger : STADIUM_COLORS.goldBright;
      ctx.font = "700 24px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${remSec}s`, pillX + 46, barY + 37);
    }
  }

  private drawShooterMeters(ctx: CanvasRenderingContext2D): void {
    const aimPt = goalNormalizedToCanvas(this.aimX, this.aimY);

    // Interactive target reticle inside goal mouth
    const reticleColor =
      this.power > OVERPOWER_THRESHOLD
        ? STADIUM_COLORS.danger
        : this.shootSubStage === "timing_bar"
          ? STADIUM_COLORS.goldBright
          : STADIUM_COLORS.emeraldBright;
    ctx.save();
    ctx.strokeStyle = reticleColor;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(aimPt.x, aimPt.y, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(aimPt.x - 24, aimPt.y);
    ctx.lineTo(aimPt.x - 10, aimPt.y);
    ctx.moveTo(aimPt.x + 10, aimPt.y);
    ctx.lineTo(aimPt.x + 24, aimPt.y);
    ctx.moveTo(aimPt.x, aimPt.y - 24);
    ctx.lineTo(aimPt.x, aimPt.y - 10);
    ctx.moveTo(aimPt.x, aimPt.y + 10);
    ctx.lineTo(aimPt.x, aimPt.y + 24);
    ctx.stroke();

    // Power Gauge (right of penalty spot)
    const meterX = 760;
    const meterY = 515;
    const meterW = 24;
    const meterH = 148;
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(meterX, meterY, meterW, meterH);
    ctx.strokeStyle = STADIUM_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(meterX, meterY, meterW, meterH);

    // Optimal green band (55%-85%) & red overpower zone (>88%)
    ctx.fillStyle = "rgba(16, 185, 129, 0.24)";
    ctx.fillRect(meterX + 2, meterY + meterH * 0.15, meterW - 4, meterH * 0.3);
    ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
    ctx.fillRect(meterX + 2, meterY + 2, meterW - 4, meterH * 0.12);

    const fillH = Math.round(meterH * clamp(this.power, 0, 1));
    ctx.fillStyle =
      this.power > OVERPOWER_THRESHOLD
        ? STADIUM_COLORS.danger
        : this.power >= 0.52
          ? STADIUM_COLORS.emerald
          : STADIUM_COLORS.sky;
    ctx.fillRect(meterX + 3, meterY + meterH - fillH, meterW - 6, fillH);

    ctx.fillStyle = STADIUM_COLORS.textSecondary;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("POWER", meterX + meterW / 2, meterY + meterH + 6);

    // Sweeping Timed-Finishing Bar (centered below penalty box)
    const barW = 340;
    const barH = 22;
    const barX = Math.round(VIRTUAL_WIDTH / 2 - barW / 2);
    const barY = 452;

    ctx.fillStyle = "rgba(7, 10, 16, 0.9)";
    ctx.fillRect(barX - 8, barY - 24, barW + 16, 56);
    ctx.strokeStyle = this.shootSubStage === "timing_bar" ? STADIUM_COLORS.emerald : STADIUM_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX - 8, barY - 24, barW + 16, 56);

    // Red outer -> Gold good -> Emerald center sweet spot
    ctx.fillStyle = "#7f1d1d";
    ctx.fillRect(barX, barY, barW, barH);
    const goodW = barW * GOOD_TIMING_THRESHOLD;
    ctx.fillStyle = "#b45309";
    ctx.fillRect(VIRTUAL_WIDTH / 2 - goodW, barY, goodW * 2, barH);
    const perfW = barW * PERFECT_TIMING_THRESHOLD;
    ctx.fillStyle = STADIUM_COLORS.emerald;
    ctx.fillRect(VIRTUAL_WIDTH / 2 - perfW, barY, perfW * 2, barH);

    // Sweeping timing cursor
    const cursorNorm = this.shootSubStage === "timing_bar" ? this.timingPos : 0;
    const cursorX = VIRTUAL_WIDTH / 2 + cursorNorm * (barW / 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cursorX - 3, barY - 4, 6, barH + 8);

    ctx.fillStyle = STADIUM_COLORS.textPrimary;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const prompt =
      this.shootSubStage === "timing_bar"
        ? "TAP SPACE / CLICK IN GREEN SWEET SPOT!"
        : "AIM GOAL · HOLD SPACE / MOUSE TO CHARGE POWER";
    ctx.fillText(prompt, VIRTUAL_WIDTH / 2, barY - 19);
    ctx.restore();
  }

  private drawKeeperOverlay(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    // Subtle reach halo from current keeper stance so player feels positioning advantage
    const stancePt = goalNormalizedToCanvas(this.keeperStanceX, 0.42);
    ctx.strokeStyle = this.playerDiveLocked ? STADIUM_COLORS.goldBright : "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(stancePt.x, stancePt.y, 125, 0, Math.PI * 2);
    ctx.stroke();

    // If keeper already locked dive, show target glove ring
    if (this.playerDiveLocked) {
      const divePt = goalNormalizedToCanvas(this.playerDiveX, this.playerDiveY);
      ctx.strokeStyle = STADIUM_COLORS.goldBright;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(divePt.x, divePt.y, 16, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Bottom prompt pill
    const pillW = 540;
    const pillX = VIRTUAL_WIDTH / 2 - pillW / 2;
    const pillY = 648;
    ctx.fillStyle = "rgba(7, 10, 16, 0.88)";
    ctx.fillRect(pillX, pillY, pillW, 38);
    ctx.strokeStyle = this.phase === "flight" ? STADIUM_COLORS.goldBright : STADIUM_COLORS.sky;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pillX, pillY, pillW, 38);

    ctx.fillStyle = STADIUM_COLORS.textPrimary;
    ctx.font = "700 13px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const msg =
      this.phase === "flight"
        ? this.playerDiveLocked
          ? "DIVE LOCKED!"
          : "BALL IN FLIGHT — CLICK / TAP GOAL ZONE OR PRESS Q/W/E/A/D TO DIVE!"
        : this.playerDiveLocked
          ? "ANTICIPATION DIVE LOCKED (HIDDEN FROM SHOOTER)"
          : "KEEPING: A / D TO POSITION · CLICK GOAL ZONE ON SHOT TO DIVE";
    ctx.fillText(msg, VIRTUAL_WIDTH / 2, pillY + 19);
    ctx.restore();
  }

  private drawBroadcastBanner(ctx: CanvasRenderingContext2D, title: string, subtitle: string, accent: string): void {
    const bw = 460;
    const bh = 74;
    const bx = VIRTUAL_WIDTH / 2 - bw / 2;
    const by = 104;

    ctx.save();
    ctx.fillStyle = "rgba(7, 10, 16, 0.92)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = accent;
    ctx.font = "700 28px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(title, VIRTUAL_WIDTH / 2, by + 10);

    ctx.fillStyle = STADIUM_COLORS.textSecondary;
    ctx.font = "600 13px 'Inter', sans-serif";
    ctx.fillText(subtitle, VIRTUAL_WIDTH / 2, by + 46);
    ctx.restore();
  }

  public render(ctx: CanvasRenderingContext2D): void {
    const canvasW = (ctx.canvas as { width?: number } | undefined)?.width ?? this.width;
    const canvasH = (ctx.canvas as { height?: number } | undefined)?.height ?? this.height;
    const scaleX = canvasW / VIRTUAL_WIDTH;
    const scaleY = canvasH / VIRTUAL_HEIGHT;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    this.drawStadiumBackground(ctx);

    // Determine active animation frame (live vs slow-motion replay)
    let netRipple = 0;
    let keeperStart = this.keeperStanceX;
    let keeperReachX = this.keeperStanceX;
    let keeperReachY = 0.34;
    let keeperDiveProg = 0;
    let keeperIsDiving = false;

    let ballPos = { x: PENALTY_SPOT_X, y: PENALTY_SPOT_Y, radius: BALL_START_RADIUS };
    let ballGlow: string | undefined;
    let trailParams: { t: number; tx: number; ty: number; curve: number; grade: PenaltyClashTimingGrade } | null = null;

    if (this.phase === "replay" && this.lastKick) {
      const k = this.lastKick;
      // 0.42x slow-motion playback curve across flight + post-impact
      const simT = this.replayProgress * 1.24;
      keeperStart = k.keeperStartX;
      keeperReachX = k.diveReachX;
      keeperReachY = k.diveReachY;
      keeperIsDiving = true;
      const reactionStart = k.diveElapsedMs / Math.max(1, k.trajectory.flightMs);
      keeperDiveProg = clamp((simT - reactionStart) / Math.max(0.15, 1 - reactionStart), 0, 1);

      ballPos = this.computeBallState(simT, k.trajectory.targetX, k.trajectory.targetY, k.trajectory.curveX, k.outcome);
      ballGlow = k.scored ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.goldBright;
      trailParams = {
        t: simT,
        tx: k.trajectory.targetX,
        ty: k.trajectory.targetY,
        curve: k.trajectory.curveX,
        grade: k.trajectory.timingGrade,
      };
      if (k.scored && simT >= 0.96) {
        netRipple = clamp(1.25 - simT, 0, 1);
      }
    } else if (this.phase === "flight" && this.activeLaunch) {
      const elapsed = this.pvpRenderMode ? this.pvpLaunchElapsedMs : this.phaseElapsedMs;
      const flightT = clamp(elapsed / Math.max(1, this.activeLaunch.flightMs), 0, 1);

      if (this.playerDiveLocked && this.keeperSeat === this.yourSeat) {
        keeperIsDiving = true;
        keeperReachX = this.playerDiveX;
        keeperReachY = this.playerDiveY;
        keeperDiveProg = flightT;
      } else if (!this.pvpRenderMode && this.keeperSeat === "p2") {
        keeperIsDiving = true;
        keeperReachX = this.aiKeeperDive.diveX;
        keeperReachY = this.aiKeeperDive.diveY;
        const startRatio = this.aiKeeperDive.diveElapsedMs / Math.max(1, this.activeLaunch.flightMs);
        keeperDiveProg = clamp((flightT - startRatio) / Math.max(0.15, 1 - startRatio), 0, 1);
      }

      ballPos = this.computeBallState(
        flightT,
        this.activeLaunch.targetX,
        this.activeLaunch.targetY,
        this.activeLaunch.curveX,
        null,
      );
      ballGlow =
        this.activeLaunch.timingGrade === "perfect" ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.sky;
      trailParams = {
        t: flightT,
        tx: this.activeLaunch.targetX,
        ty: this.activeLaunch.targetY,
        curve: this.activeLaunch.curveX,
        grade: this.activeLaunch.timingGrade,
      };
    } else if ((this.phase === "result" || this.phase === "ended") && this.lastKick) {
      const k = this.lastKick;
      const postT = 1 + clamp(this.phaseElapsedMs / 600, 0, 0.35);
      keeperStart = k.keeperStartX;
      keeperReachX = k.diveReachX;
      keeperReachY = k.diveReachY;
      keeperIsDiving = true;
      keeperDiveProg = 1;
      ballPos = this.computeBallState(postT, k.trajectory.targetX, k.trajectory.targetY, k.trajectory.curveX, k.outcome);
      if (k.scored) {
        netRipple = clamp(1 - this.phaseElapsedMs / 900, 0, 1);
      }
    }

    this.drawGoalFrameAndNet(ctx, netRipple);
    this.drawGoalkeeper(ctx, keeperStart, keeperReachX, keeperReachY, keeperDiveProg, keeperIsDiving);
    if (trailParams) {
      this.drawBallTrail(ctx, trailParams.t, trailParams.tx, trailParams.ty, trailParams.curve, trailParams.grade);
    }
    this.drawSoccerBall(ctx, ballPos.x, ballPos.y, ballPos.radius, ballGlow);

    // Interactive HUD overlays
    if (this.phase === "aiming") {
      if (this.shooterSeat === this.yourSeat) {
        this.drawShooterMeters(ctx);
      } else {
        this.drawKeeperOverlay(ctx);
      }
    } else if (this.phase === "flight" && this.keeperSeat === this.yourSeat) {
      this.drawKeeperOverlay(ctx);
    } else if (this.phase === "result" && this.lastKick) {
      const k = this.lastKick;
      const title =
        k.outcome === "goal"
          ? k.highlightTag
            ? `GOAL! · ${k.highlightTag}`
            : "GOAL!"
          : k.outcome === "fingertip_save"
            ? "FINGERTIP SAVE!"
            : k.outcome === "saved"
              ? "SAVED!"
              : k.outcome === "crossbar"
                ? "OFF THE CROSSBAR!"
                : k.outcome === "post"
                  ? "OFF THE POST!"
                  : "WIDE!";
      const accent = k.scored ? STADIUM_COLORS.emeraldBright : k.outcome === "saved" || k.outcome === "fingertip_save" ? STADIUM_COLORS.sky : STADIUM_COLORS.amber;
      const sub = `${k.trajectory.timingGrade.toUpperCase()} TIMING · ${Math.round(k.trajectory.power * 100)}% POWER`;
      this.drawBroadcastBanner(ctx, title, sub, accent);
    } else if (this.phase === "replay" && this.lastKick) {
      // Broadcast slow-motion frame border & REPLAY pill
      ctx.strokeStyle = STADIUM_COLORS.goldBright;
      ctx.lineWidth = 4;
      ctx.strokeRect(10, 10, VIRTUAL_WIDTH - 20, VIRTUAL_HEIGHT - 20);

      // REPLAY badge top-left
      ctx.fillStyle = STADIUM_COLORS.danger;
      ctx.fillRect(28, 28, 174, 34);
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 14px 'Space Grotesk', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`● REPLAY ${REPLAY_SPEED_FACTOR}x`, 115, 45);

      const tag = this.lastKick.highlightTag ?? (this.lastKick.scored ? "GOAL REPLAY" : "SAVE REPLAY");
      this.drawBroadcastBanner(
        ctx,
        tag,
        "PRESS SPACE OR TAP TO SKIP REPLAY",
        this.lastKick.scored ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.goldBright,
      );
    } else if (this.phase === "ended") {
      const youWon = this.winnerSeat === this.yourSeat;
      this.drawBroadcastBanner(
        ctx,
        youWon ? "SHOOTOUT VICTORY!" : "SHOOTOUT COMPLETE",
        `FINAL SCORE ${this.p1Goals} - ${this.p2Goals}`,
        youWon ? STADIUM_COLORS.emeraldBright : STADIUM_COLORS.amber,
      );
    }

    this.drawTopScoreboard(ctx);
    ctx.restore();
  }
}

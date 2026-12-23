import {
  createSeededRandom,
  PENALTY_CLASH_KEEPER_STANCE_MAX,
  PENALTY_CLASH_MAX_FLIGHT_MS,
  PENALTY_CLASH_MIN_FLIGHT_MS,
  type PenaltyClashBallSample,
  type PenaltyClashDiveInput,
  type PenaltyClashEndReason,
  type PenaltyClashHighlightTag,
  type PenaltyClashKickOutcome,
  type PenaltyClashKickRecord,
  type PenaltyClashSeat,
  type PenaltyClashShotInput,
  type PenaltyClashStatePayload,
  type PenaltyClashTimingGrade,
  type PenaltyClashTrajectory,
} from "@derasarium/shared";
import { clamp, GOOD_TIMING_THRESHOLD, OVERPOWER_THRESHOLD, PERFECT_TIMING_THRESHOLD } from "./constants";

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

const KEEPER_READY_Y = 0.34;
const FULL_DIVE_MS = 430;

/** Goal-plane position from the server's kick clock, in normalized goal units. */
export function diveMotion(
  trajectory: Pick<PenaltyClashTrajectory, "flightMs">,
  dive: PenaltyClashDiveInput,
  keeperStartX: number,
  elapsedMs: number,
): NonNullable<PenaltyClashStatePayload["keeperMotion"]> {
  const startX = clamp(keeperStartX, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
  const flightElapsedMs = clamp(elapsedMs, 0, trajectory.flightMs);
  const diveStartMs = dive.preCommitted ? 0 : clamp(dive.diveElapsedMs, 0, trajectory.flightMs);
  const travelMs = dive.preCommitted ? Math.min(FULL_DIVE_MS, trajectory.flightMs) : FULL_DIVE_MS;
  const t = travelMs > 0 ? clamp((flightElapsedMs - diveStartMs) / travelMs, 0, 1) : 1;
  const maxDx = 0.78 * t;
  const maxDy = 0.68 * t;
  const targetX = clamp(dive.diveX, -1, 1);
  const targetY = clamp(dive.diveY, 0, 1);
  const dx = clamp(targetX - startX, -maxDx, maxDx);
  const dy = clamp(targetY - KEEPER_READY_Y, -maxDy, maxDy);
  return {
    x: clamp(startX + dx, -1.02, 1.02),
    y: clamp(KEEPER_READY_Y + dy, 0.04, 1.02),
    t,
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

  const { x: diveReachX, y: diveReachY } = diveMotion(
    trajectory,
    params.dive,
    keeperStartX,
    trajectory.flightMs,
  );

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
    const stretchDist = Math.hypot(diveReachX - keeperStartX, diveReachY - KEEPER_READY_Y);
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

/** Offsets from the ball's ground path, measured in goal half-widths and heights. */
export function sampleShotPosition(
  trajectory: Pick<PenaltyClashTrajectory, "targetX" | "targetY" | "curveX">,
  progress: number,
): PenaltyClashBallSample {
  const t = clamp(progress, 0, 1);
  const bend = t * (1 - t);
  return {
    t,
    x: trajectory.targetX * t + trajectory.curveX * 1.68 * bend,
    y: trajectory.targetY * t * (2 - t) + 0.55 * bend,
  };
}


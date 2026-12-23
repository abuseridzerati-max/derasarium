export const PENALTY_CLASH_GAME_ID = "penalty-clash" as const;

export const PENALTY_CLASH_REGULATION_KICKS = 5;
export const PENALTY_CLASH_PREP_MS = 10_000;
export const PENALTY_CLASH_DIVE_GRACE_MS = 80;
export const PENALTY_CLASH_CHARGE_MS = 1_100;
export const PENALTY_CLASH_MIN_POWER = 0.15;
export const PENALTY_CLASH_STRIKE_CENTER_MS = 600;
export const PENALTY_CLASH_STRIKE_WINDOW_MS = 400;
export const PENALTY_CLASH_REPLAY_MS = 2_400;
export const PENALTY_CLASH_INTERMISSION_MS = 1_500;
export const PENALTY_CLASH_MIN_FLIGHT_MS = 700;
export const PENALTY_CLASH_MAX_FLIGHT_MS = 950;
export const PENALTY_CLASH_KEEPER_STANCE_MAX = 0.65;

export type PenaltyClashSeat = "p1" | "p2";

export type PenaltyClashPhase =
  | "countdown"
  | "aiming"
  | "flight"
  | "result"
  | "replay"
  | "ended";

export type PenaltyClashTimingGrade = "perfect" | "good" | "poor";

export type PenaltyClashKickOutcome =
  | "goal"
  | "saved"
  | "fingertip_save"
  | "post"
  | "crossbar"
  | "wide";

export type PenaltyClashHighlightTag =
  | "TOP BINS"
  | "PERFECT ROCKET"
  | "WOODWORK IN"
  | "FINGERTIP SAVE"
  | "FULL-STRETCH SAVE"
  | "OFF THE BAR"
  | "OFF THE POST"
  | "CLUTCH WINNER"
  | null;

export type PenaltyClashEndReason =
  | "regulation_win"
  | "early_clinch"
  | "sudden_death_win"
  | "forfeit"
  | "disconnect";

export type PenaltyClashShotInput = {
  aimX: number; // [-1, 1] across goal width
  aimY: number; // [0, 1] from ground to crossbar
  power: number; // [0, 1]
  timingOffset: number; // [-1, 1], 0 = dead-center sweet spot
};

export type PenaltyClashDiveInput = {
  diveX: number; // [-1, 1]
  diveY: number; // [0, 1]
  diveElapsedMs: number; // reaction delay since launch (0 if pre-committed)
  preCommitted?: boolean;
};

export type PenaltyClashTrajectory = {
  aimX: number;
  aimY: number;
  power: number;
  timingOffset: number;
  timingGrade: PenaltyClashTimingGrade;
  targetX: number;
  targetY: number;
  curveX: number;
  flightMs: number;
  woodworkHit: "none" | "post" | "crossbar" | "woodwork_in";
};

export type PenaltyClashKickRecord = {
  kickIndex: number;
  roundNumber: number;
  suddenDeath: boolean;
  shooter: PenaltyClashSeat;
  keeper: PenaltyClashSeat;
  keeperStartX: number;
  diveX: number;
  diveY: number;
  diveElapsedMs: number;
  diveReachX: number;
  diveReachY: number;
  preCommitted: boolean;
  trajectory: PenaltyClashTrajectory;
  outcome: PenaltyClashKickOutcome;
  scored: boolean;
  timedOut?: boolean;
  dramatic: boolean;
  highlightTag: PenaltyClashHighlightTag;
};

export type PenaltyClashPlayerSummary = {
  seat: PenaltyClashSeat;
  userId: string;
  username: string;
  goals: number;
  kicksTaken: number;
  saves: number;
  perfectShots: number;
  results: Array<"goal" | "miss">;
  forfeited: boolean;
};

export type PenaltyClashActiveLaunch = {
  kickIndex: number;
  launchAtMs: number;
  flightMs: number;
  targetX: number;
  targetY: number;
  curveX: number;
  power: number;
  timingGrade: PenaltyClashTimingGrade;
  woodworkHit: "none" | "post" | "crossbar" | "woodwork_in";
};

export type PenaltyClashStancePayload = {
  matchId: string;
  kickIndex: number;
  keeperX: number;
};

export type PenaltyClashBallSample = {
  x: number; // intermediate horizontal offset in goal half-widths
  y: number; // intermediate height above the ground path in goal heights
  t: number; // elapsed fraction of physical flight, between 0 and 1
};

export type PenaltyClashShootPayload = {
  matchId: string;
  kickIndex: number;
  action?: "charge" | "release" | "strike";
  aimX: number;
  aimY: number;
  power: number;
  timingOffset: number;
};

export type PenaltyClashDivePayload = {
  matchId: string;
  kickIndex: number;
  diveX: number;
  diveY: number;
};

export type PenaltyClashSkipReplayPayload = {
  matchId: string;
  kickIndex: number;
};

export type PenaltyClashForfeitPayload = {
  matchId: string;
};

export type PenaltyClashSyncPayload = {
  matchId: string;
};

export type PenaltyClashStatePayload = {
  matchId: string;
  seed: number;
  yourSeat: PenaltyClashSeat;
  phase: PenaltyClashPhase;
  regulationKicks: number;
  kickIndex: number;
  roundNumber: number;
  suddenDeath: boolean;
  shooterSeat: PenaltyClashSeat;
  keeperSeat: PenaltyClashSeat;
  keeperStanceX: number;
  phaseStartedAtMs: number;
  phaseDeadlineMs: number;
  serverTimeMs: number;
  activeLaunch: PenaltyClashActiveLaunch | null;
  ball?: PenaltyClashBallSample;
  keeperMotion?: {
    x: number; // live horizontal reach in goal half-widths
    y: number; // live vertical reach in goal heights
    t: number; // fraction of maximum dive travel
  };
  chargeAtMs?: number | null;
  releaseAtMs?: number | null;
  lockedAim?: { x: number; y: number };
  yourDiveLocked: boolean;
  lastKick: PenaltyClashKickRecord | null;
  replayActive: boolean;
  replaySkippedByYou: boolean;
  you: PenaltyClashPlayerSummary;
  opponent: PenaltyClashPlayerSummary;
  winnerSeat: PenaltyClashSeat | null;
  endReason: PenaltyClashEndReason | null;
};

export type PenaltyClashEndedPayload = {
  matchId: string;
  winnerSeat: PenaltyClashSeat | null;
  reason: PenaltyClashEndReason;
  scoreP1: number;
  scoreP2: number;
  p1: PenaltyClashPlayerSummary;
  p2: PenaltyClashPlayerSummary;
  history: PenaltyClashKickRecord[];
};

export type PenaltyClashErrorCode =
  | "NOT_A_PARTICIPANT"
  | "INVALID_PAYLOAD"
  | "NOT_YOUR_TURN"
  | "WRONG_KICK"
  | "ALREADY_SUBMITTED"
  | "MATCH_ENDED"
  | "RATE_LIMITED";

export type PenaltyClashErrorPayload = {
  matchId: string;
  code: PenaltyClashErrorCode;
  message: string;
};

import { VIRTUAL_VIEWPORT } from "@derasarium/shared";

export const VIRTUAL_WIDTH = VIRTUAL_VIEWPORT.width; // 1280
export const VIRTUAL_HEIGHT = VIRTUAL_VIEWPORT.height; // 720

// Goal mouth geometry on canonical 1280x720 canvas (front camera view from behind penalty spot)
export const GOAL_CENTER_X = 640;
export const GOAL_WIDTH = 560;
export const GOAL_HEIGHT = 224;
export const GOAL_LEFT_X = GOAL_CENTER_X - GOAL_WIDTH / 2; // 360
export const GOAL_RIGHT_X = GOAL_CENTER_X + GOAL_WIDTH / 2; // 920
export const GOAL_TOP_Y = 176;
export const GOAL_BOTTOM_Y = GOAL_TOP_Y + GOAL_HEIGHT; // 400
export const GOAL_POST_RADIUS = 10;

// Penalty spot on the pitch foreground
export const PENALTY_SPOT_X = 640;
export const PENALTY_SPOT_Y = 602;
export const BALL_START_RADIUS = 20;
export const BALL_END_RADIUS = 11.5;

// Pitch horizon and box geometry
export const HORIZON_Y = 368;

// Mechanical skill thresholds
export const PERFECT_TIMING_THRESHOLD = 0.14;
export const GOOD_TIMING_THRESHOLD = 0.38;
export const OVERPOWER_THRESHOLD = 0.88;

// Slow-motion replay playback speed
export const REPLAY_SPEED_FACTOR = 0.42;

// Obsidian / emerald / gold / cyan palette — strictly zero purple/violet/pink
export const STADIUM_COLORS = {
  skyTop: "#050912",
  skyHorizon: "#0b1526",
  crowdBase: "#0a111f",
  crowdLight: "#16253d",
  pitchDark: "#07261b",
  pitchLight: "#0a3324",
  pitchStripe: "#0d3d2b",
  lineWhite: "#e2f5ec",
  postMetal: "#f3f6fc",
  postShadow: "#94a3b8",
  netLine: "rgba(226, 245, 236, 0.24)",
  emerald: "#10b981",
  emeraldBright: "#34d399",
  cyan: "#06b6d4",
  sky: "#38bdf8",
  gold: "#f59e0b",
  goldBright: "#facc15",
  amber: "#fb923c",
  danger: "#ef4444",
  panelBg: "#0b1220",
  panelBorder: "#22324d",
  textPrimary: "#f3f6fc",
  textSecondary: "#94a3b8",
  keeperJersey: "#0284c7",
  keeperJerseyHi: "#38bdf8",
  keeperGlove: "#f59e0b",
  keeperGloveHi: "#fde047",
  ballWhite: "#f8fafc",
  ballPanel: "#0f172a",
} as const;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Convert normalized goal coordinates (nx in [-1.25, 1.25], ny in [-0.15, 1.25])
 * to canonical 1280x720 canvas pixels on the goal plane.
 * ny = 0 is the goal line (ground), ny = 1 is the underside of the crossbar.
 */
export function goalNormalizedToCanvas(nx: number, ny: number): { x: number; y: number } {
  return {
    x: GOAL_CENTER_X + nx * (GOAL_WIDTH / 2),
    y: GOAL_BOTTOM_Y - ny * GOAL_HEIGHT,
  };
}

/**
 * Convert a DOM pointer event's client coordinates on the letterboxed canvas
 * into normalized goal coordinates (aimX in [-1, 1], aimY in [0, 1]).
 */
export function clientPointToGoalNormalized(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { nx: number; ny: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const targetRatio = VIRTUAL_WIDTH / VIRTUAL_HEIGHT;
  const rectRatio = rect.width / rect.height;

  let drawW = rect.width;
  let drawH = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (rectRatio > targetRatio) {
    drawH = rect.height;
    drawW = rect.height * targetRatio;
    offsetX = (rect.width - drawW) / 2;
  } else {
    drawW = rect.width;
    drawH = rect.width / targetRatio;
    offsetY = (rect.height - drawH) / 2;
  }

  const vx = ((clientX - rect.left - offsetX) / drawW) * VIRTUAL_WIDTH;
  const vy = ((clientY - rect.top - offsetY) / drawH) * VIRTUAL_HEIGHT;

  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return null;

  const nx = clamp((vx - GOAL_CENTER_X) / (GOAL_WIDTH / 2), -1, 1);
  const ny = clamp((GOAL_BOTTOM_Y - vy) / GOAL_HEIGHT, 0, 1);
  return { nx, ny };
}

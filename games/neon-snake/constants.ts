import { VIRTUAL_VIEWPORT } from "@derasarium/shared";

export const VIRTUAL_WIDTH = VIRTUAL_VIEWPORT.width; // 1280
export const VIRTUAL_HEIGHT = VIRTUAL_VIEWPORT.height; // 720

export const GRID_COLS = 32;
export const GRID_ROWS = 18;
export const CELL_SIZE = 32;

export const ARENA_WIDTH = GRID_COLS * CELL_SIZE; // 1024
export const ARENA_HEIGHT = GRID_ROWS * CELL_SIZE; // 576
export const ARENA_X = Math.round((VIRTUAL_WIDTH - ARENA_WIDTH) / 2); // 128
export const ARENA_Y = 80;

export const MATCH_DURATION_SEC = 120;
export const MATCH_DURATION_TICKS = MATCH_DURATION_SEC * 60; // 7200 ticks at 60Hz

export const BASE_STEP_TICKS = 9; // ~6.67 cells/sec initially
export const MIN_STEP_TICKS = 4; // 15 cells/sec max speed
export const ORBS_PER_SPEED_TIER = 5;

export const STANDARD_ORB_POINTS = 100;
export const BONUS_ORB_POINTS = 300;
export const BONUS_ORB_INTERVAL = 5; // Spawn a bonus orb every 5 standard orbs eaten
export const BONUS_ORB_LIFETIME_TICKS = 360; // 6 seconds at 60Hz

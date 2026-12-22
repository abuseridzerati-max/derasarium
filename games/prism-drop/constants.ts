import { VIRTUAL_VIEWPORT } from "@derasarium/shared";

export const VIRTUAL_WIDTH = VIRTUAL_VIEWPORT.width;
export const VIRTUAL_HEIGHT = VIRTUAL_VIEWPORT.height;

export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;
export const BOARD_SIZE = BOARD_COLS * BOARD_ROWS;

// 2-minute (120s) competitive Blitz at 60 FPS
export const MATCH_DURATION_TICKS = 120 * 60;

// Lock delay & reset caps for responsive modern falling-block feel
export const LOCK_DELAY_TICKS = 30;
export const MAX_LOCK_RESETS = 8;
export const CLEAR_FLASH_DURATION_TICKS = 12;
export const BANNER_DURATION_TICKS = 65;

// Piece IDs: 1=I, 2=O, 3=T, 4=S, 5=Z, 6=J, 7=L (0 = empty)
export const PIECE_COUNT = 7;

export type PieceType = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type CellOffset = readonly [col: number, row: number];

/**
 * Four rotation states (0=spawn, 1=R, 2=180, 3=L) per tetromino in local 4x4 coordinates.
 */
export const PIECE_SHAPES: Readonly<Record<PieceType, readonly (readonly CellOffset[])[]>> = {
  // 1: I-piece (Cyan)
  1: [
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    [[2, 0], [2, 1], [2, 2], [2, 3]],
    [[0, 2], [1, 2], [2, 2], [3, 2]],
    [[1, 0], [1, 1], [1, 2], [1, 3]],
  ],
  // 2: O-piece (Gold)
  2: [
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
  ],
  // 3: T-piece (Amber-Orange)
  3: [
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [1, 2]],
    [[1, 0], [0, 1], [1, 1], [1, 2]],
  ],
  // 4: S-piece (Emerald)
  4: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[1, 0], [1, 1], [2, 1], [2, 2]],
    [[1, 1], [2, 1], [0, 2], [1, 2]],
    [[0, 0], [0, 1], [1, 1], [1, 2]],
  ],
  // 5: Z-piece (Coral Red)
  5: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[2, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [1, 2], [2, 2]],
    [[1, 0], [0, 1], [1, 1], [0, 2]],
  ],
  // 6: J-piece (Electric Sky Blue)
  6: [
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 2]],
    [[1, 0], [1, 1], [0, 2], [1, 2]],
  ],
  // 7: L-piece (Lime)
  7: [
    [[2, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 2]],
    [[0, 1], [1, 1], [2, 1], [0, 2]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
};

// SRS-inspired wall kick offsets (dx, dy where +y is downward)
export const JLSTZ_KICKS: Readonly<Record<string, readonly CellOffset[]>> = {
  "0>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "1>0": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "1>2": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "2>1": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "2>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "3>2": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "3>0": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "0>3": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};

export const I_KICKS: Readonly<Record<string, readonly CellOffset[]>> = {
  "0>1": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "1>0": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "1>2": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "2>1": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "2>3": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "3>2": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "3>0": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "0>3": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

// Strictly zero purple/violet/magenta hues — aligned with Derasarium obsidian/emerald/gold design tokens
export interface PrismPalette {
  fill: string;
  hi: string;
  lo: string;
  border: string;
}

export const PIECE_COLORS: Readonly<Record<PieceType, PrismPalette>> = {
  1: { fill: "#06b6d4", hi: "#67e8f9", lo: "#0e7490", border: "#cffafe" }, // I - Cyan
  2: { fill: "#facc15", hi: "#fef08a", lo: "#ca8a04", border: "#fef9c3" }, // O - Gold
  3: { fill: "#f97316", hi: "#fdba74", lo: "#c2410c", border: "#ffedd5" }, // T - Amber Orange
  4: { fill: "#10b981", hi: "#6ee7b7", lo: "#047857", border: "#d1fae5" }, // S - Emerald
  5: { fill: "#ef4444", hi: "#fca5a5", lo: "#b91c1c", border: "#fee2e2" }, // Z - Coral Red
  6: { fill: "#3b82f6", hi: "#93c5fd", lo: "#1d4ed8", border: "#dbeafe" }, // J - Electric Blue
  7: { fill: "#84cc16", hi: "#bef264", lo: "#4d7c0f", border: "#ecfccb" }, // L - Lime
};

// Gravity interval (ticks per 1-row fall) by level (1..15+)
export const GRAVITY_TICKS_BY_LEVEL: readonly number[] = [
  44, // L1
  38, // L2
  32, // L3
  27, // L4
  22, // L5
  18, // L6
  14, // L7
  11, // L8
  9,  // L9
  7,  // L10
  6,  // L11
  5,  // L12
  4,  // L13
  3,  // L14
  2,  // L15+
];

export const SOFT_DROP_INTERVAL_TICKS = 2;

// Layout constants on 1280x720 virtual canvas
export const CELL_SIZE = 31;
export const BOARD_PIXEL_W = BOARD_COLS * CELL_SIZE; // 310
export const BOARD_PIXEL_H = BOARD_ROWS * CELL_SIZE; // 620
export const BOARD_ORIGIN_X = Math.round((VIRTUAL_WIDTH - BOARD_PIXEL_W) / 2); // 485
export const BOARD_ORIGIN_Y = Math.round((VIRTUAL_HEIGHT - BOARD_PIXEL_H) / 2); // 50

export const ARENA_COLORS = {
  bg: "#070a10",
  bgGrid: "#0f1726",
  panelBg: "#0d1422",
  panelBorder: "#22304a",
  boardBg: "#090f1b",
  boardGrid: "#131e33",
  boardBorder: "#283a5a",
  textPrimary: "#f3f6fc",
  textSecondary: "#94a3b8",
  accentEmerald: "#10b981",
  accentCyan: "#38bdf8",
  accentGold: "#f59e0b",
  accentDanger: "#ef4444",
} as const;

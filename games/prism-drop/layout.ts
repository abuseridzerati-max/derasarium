import { BOARD_COLS, BOARD_ROWS, VIRTUAL_HEIGHT } from "./constants";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getPrismLayout(pixelWidth: number, pixelHeight: number) {
  const scale = pixelHeight / VIRTUAL_HEIGHT;
  const w = pixelWidth / scale;
  const h = VIRTUAL_HEIGHT;
  const portrait = w < 705;

  if (portrait) {
    const unit = Math.min(1, w / 384);
    const margin = 12 * unit;
    const gap = 10 * unit;
    const top = 12 * unit;
    const center = w / 2;
    const hudW = Math.min(w - 2 * margin, 434);
    const hudX = center - hudW / 2;
    const status = { x: hudX, y: top, w: hudW, h: 54 * unit };
    const hold = { x: hudX, y: top + 54 * unit + gap, w: hudW * 0.25, h: 60 * unit };
    const next = { x: hold.x + hold.w + gap, y: hold.y, w: hudW - hold.w - gap, h: hold.h };
    const boardTop = next.y + next.h + 14 * unit;
    const availableH = h - boardTop - 124 * unit;
    const cell = Math.min(availableH / BOARD_ROWS, (w - margin * 2 - 8) / BOARD_COLS);
    const board = { x: center - cell * BOARD_COLS / 2, y: boardTop, w: cell * BOARD_COLS, h: cell * BOARD_ROWS };
    const stats = { x: hudX, y: board.y + board.h + 14 * unit, w: hudW, h: 38 * unit };
    const action = { x: hudX, y: stats.y + stats.h + gap, w: hudW, h: 25 * unit };
    const rival = { x: hudX, y: action.y + action.h + 6 * unit, w: hudW, h: 25 * unit };
    return { w, h, scale, portrait, board, status, hold, next, stats, action, rival, cell, unit };
  }

  const unit = w < 820 ? 0.87 : 1;
  const gap = 28 * unit;
  const railW = Math.min(w > 1300 ? 284 : 204, (w - 2 * gap - 348) / 2);
  const cell = 33.6;
  const board = { x: (w - cell * BOARD_COLS) / 2, y: (h - cell * BOARD_ROWS) / 2, w: cell * BOARD_COLS, h: cell * BOARD_ROWS };
  const left = board.x - gap - railW;
  const right = board.x + board.w + gap;
  const hold = { x: left, y: 120, w: railW, h: 108 };
  const stats = { x: left, y: 250, w: railW, h: 180 };
  const next = { x: right, y: 171, w: railW, h: 257 };
  const status = { x: right, y: 24, w: railW, h: 126 };
  const action = { x: right, y: 451, w: railW, h: 68 };
  const rival = { x: left, y: 452, w: railW, h: 244 };
  return { w, h, scale, portrait, board, status, hold, next, stats, action, rival, cell, unit };
}

export type PrismLayout = ReturnType<typeof getPrismLayout>;

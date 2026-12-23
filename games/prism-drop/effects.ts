import { BOARD_COLS, BOARD_ROWS, PIECE_COLORS, PIECE_SHAPES, type PieceType } from "./constants";
import type { ActivePrismPiece, PrismDropEngine } from "./engine";
import type { PrismLayout } from "./layout";

type Landing = { piece: ActivePrismPiece; tick: number };

export class PrismDropEffects {
  private previous: ActivePrismPiece | null = null;
  private placed = 0;
  private tick = -1;
  private score = 0;
  private scoreTick = -120;
  private landing: Landing | null = null;
  private rows: number[] = [];
  private clearTick = -120;
  private lines = 0;

  observe(game: PrismDropEngine): void {
    if (game.tickCount === this.tick) return;
    if (game.tickCount < this.tick) {
      this.previous = null;
      this.landing = null;
      this.rows = [];
      this.placed = 0;
      this.lines = 0;
      this.score = 0;
      this.scoreTick = -120;
      this.clearTick = -120;
    }

    if ((game.piecesPlaced ?? 0) > this.placed && this.previous) {
      this.landing = { piece: this.previous, tick: game.tickCount };
    }
    if (game.linesCleared > this.lines && game.clearRows.length) {
      this.rows = [...game.clearRows];
      this.clearTick = game.tickCount;
    }
    if (game.score > this.score) this.scoreTick = game.tickCount;
    this.previous = game.activePiece ? { ...game.activePiece } : null;
    this.placed = game.piecesPlaced ?? 0;
    this.lines = game.linesCleared;
    this.score = game.score;
    this.tick = game.tickCount;
  }

  get scoreEmphasis(): number {
    return Math.max(0, 1 - (this.tick - this.scoreTick) / 18);
  }

  drawTrails(ctx: CanvasRenderingContext2D, layout: PrismLayout): void {
    const landing = this.landing;
    if (!landing || this.tick - landing.tick >= 15) return;
    const { board, cell } = layout;
    const { piece } = landing;
    const life = 1 - (this.tick - landing.tick) / 15;
    const palette = PIECE_COLORS[piece.type];
    const cells = PIECE_SHAPES[piece.type][piece.rot & 3];

    ctx.save();
    for (const [dx, dy] of cells) {
      const col = piece.x + dx;
      const row = piece.ghostY + dy;
      if (col < 0 || col >= BOARD_COLS || row < 0 || row >= BOARD_ROWS) continue;
      const x = board.x + col * cell;
      const y = board.y + row * cell;
      const height = cell * Math.min(5, Math.max(0, row), Math.max(0, piece.ghostY - piece.y));
      if (height > 0) {
        const gradient = ctx.createLinearGradient?.(x, y - height, x, y);
        if (gradient) {
          gradient.addColorStop(0, "transparent");
          gradient.addColorStop(1, palette.hi);
        }
        ctx.fillStyle = gradient ?? palette.hi;
        ctx.globalAlpha = life * 0.24;
        ctx.fillRect(x + cell * 0.28, y - height, cell * 0.44, height);
      }
      ctx.strokeStyle = palette.border;
      ctx.globalAlpha = life * 0.7;
      ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
    }
    ctx.restore();
  }

  drawClear(ctx: CanvasRenderingContext2D, layout: PrismLayout, reduced: boolean): void {
    const age = this.tick - this.clearTick;
    if (age >= (reduced ? 10 : 32)) return;
    const { board, cell } = layout;
    const life = 1 - age / 32;
    ctx.save();
    for (const row of this.rows) {
      if (row < 0 || row >= BOARD_ROWS) continue;
      const y = board.y + (row + 0.5) * cell;
      ctx.fillStyle = "#8fffe4";
      ctx.globalAlpha = reduced ? 0.28 : life * 0.17;
      ctx.fillRect(board.x, y - cell * 0.28, board.w, cell * 0.56);
      if (reduced) continue;
      ctx.globalAlpha = life * 0.75;
      ctx.fillRect(board.x, y - 0.8, board.w * Math.min(1, age / 5 + 0.2), 1.6);
      for (let i = 0; i < 14; i++) {
        const offset = ((i * 71 + row * 13) % 137) / 137;
        const x = board.x + (offset * BOARD_COLS + age * Math.sin(i * 9) * 0.046) * cell;
        const py = y + (age * Math.cos(i * 12) * 0.08 + age * age * 0.0014) * cell;
        if (x <= board.x + 4 || x >= board.x + board.w - 4 || py <= board.y + 4 || py >= board.y + board.h - 4) continue;
        const radius = cell * life * (0.045 + offset * 0.08);
        const color = PIECE_COLORS[((i % 7) + 1) as PieceType];
        ctx.fillStyle = i % 3 === 0 ? "#e8fff4" : color.hi;
        ctx.globalAlpha = life * 0.88;
        ctx.beginPath();
        ctx.moveTo(x, py - radius);
        ctx.lineTo(x + radius, py);
        ctx.lineTo(x, py + radius * 1.65);
        ctx.lineTo(x - radius, py);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

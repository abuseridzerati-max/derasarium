import {
  BOARD_COLS, BOARD_ROWS, MATCH_DURATION_TICKS, PIECE_COLORS, PIECE_SHAPES,
  type PieceType,
} from "./constants";
import { PrismDropEffects } from "./effects";
import type { PrismDropEngine } from "./engine";
import { getPrismLayout, type PrismLayout, type Rect } from "./layout";

const INK = "#f3f6fc";
const MUTED = "#a9bdce";
const CYAN = "#7deaf5";
const MINT = "#82f7ca";
const AMBER = "#ffd28b";
const RED = "#ff9d8d";
const DISPLAY = "'Space Grotesk', system-ui, sans-serif";
const MONO = "'JetBrains Mono', monospace";
const LABEL = "700 13px " + DISPLAY;
const SCORE_FORMAT = new Intl.NumberFormat("en-US");

export interface PrismPresentation {
  reducedMotion: boolean;
  bestScore?: number;
}

function label(
  ctx: CanvasRenderingContext2D, value: string, x: number, y: number,
  font = LABEL, color = MUTED, align: CanvasTextAlign = "left", limit?: number,
) {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y, limit);
}

function line(ctx: CanvasRenderingContext2D, x: number, y: number, endX: number, endY: number) {
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
}

function outline(ctx: CanvasRenderingContext2D, { x, y, w, h }: Rect, cut: number) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function panel(ctx: CanvasRenderingContext2D, box: Rect, accent = "#213d50") {
  ctx.fillStyle = "#0d1a27";
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  outline(ctx, box, 9);
  ctx.fill();
  ctx.stroke();
}

function detachedCanvas(width: number, height: number) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  return ctx ? { canvas, ctx } : null;
}

function facet(ctx: CanvasRenderingContext2D, color: string | CanvasGradient, points: number[]) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}

function crystal(ctx: CanvasRenderingContext2D, type: PieceType) {
  const pal = PIECE_COLORS[type];
  const wash = ctx.createLinearGradient?.(18, 12, 81, 87);
  if (wash) {
    wash.addColorStop(0, pal.hi);
    wash.addColorStop(0.44, pal.fill);
    wash.addColorStop(1, pal.lo);
  }
  facet(ctx, pal.lo, [12, 4, 82, 4, 96, 18, 96, 83, 83, 96, 14, 96, 4, 86, 4, 15]);
  facet(ctx, wash ?? pal.fill, [16, 10, 80, 10, 90, 20, 90, 77, 77, 90, 16, 90, 10, 82, 10, 20]);
  facet(ctx, pal.hi, [12, 13, 81, 8, 88, 15, 24, 27, 10, 40]);
  facet(ctx, pal.border, [13, 13, 79, 8, 40, 15, 18, 22, 10, 39]);
  facet(ctx, pal.hi, [26, 29, 80, 16, 62, 46, 26, 69, 14, 73]);
  facet(ctx, pal.fill, [62, 46, 84, 20, 86, 73, 73, 86, 41, 85]);
  facet(ctx, pal.lo, [84, 22, 92, 19, 91, 80, 78, 92, 20, 92, 41, 85, 74, 82, 84, 71]);
}

export class PrismDropRenderer {
  private readonly effects = new PrismDropEffects();
  private readonly tiles = new Map<PieceType, HTMLCanvasElement>();
  private backdrop: HTMLCanvasElement | null = null;
  private layout: PrismLayout | null = null;
  private width = 0;
  private height = 0;
  private textBoost = 1;
  private options: PrismPresentation | null = null;

  configure(options: PrismPresentation): void {
    this.options = options;
  }

  private drawTile(ctx: CanvasRenderingContext2D, type: PieceType, x: number, y: number, size: number): void {
    let tile = this.tiles.get(type);
    if (!tile && ctx.canvas?.ownerDocument) {
      const sprite = detachedCanvas(100, 100);
      if (sprite) {
        crystal(sprite.ctx, type);
        tile = sprite.canvas;
        this.tiles.set(type, tile);
      }
    }
    if (tile) {
      ctx.drawImage(tile, x, y, size, size);
    } else {
      ctx.fillStyle = PIECE_COLORS[type].fill;
      ctx.fillRect(x + size * 0.07, y + size * 0.07, size * 0.86, size * 0.86);
    }
  }

  private drawScene(ctx: CanvasRenderingContext2D, layout: PrismLayout): void {
    const { w, h, board, cell, portrait } = layout;
    ctx.fillStyle = "#070a10";
    ctx.fillRect(0, 0, w, h);

    const halo = ctx.createRadialGradient?.(w * 0.5, h * 0.46, 10, w * 0.5, h * 0.46, Math.max(h * 0.7, w * 0.42));
    if (halo) {
      halo.addColorStop(0, "#163848");
      halo.addColorStop(0.56, "#101e2c");
      halo.addColorStop(1, "#070a10");
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
    }
    if (!portrait) {
      const edge = Math.max(0, board.x - layout.hold.w - 34);
      for (const direction of [-1, 1]) {
        const side = w * 0.5 + direction * (board.w * 0.5 + layout.hold.w + 34);
        for (let i = 0; i < 9; i++) {
          const x = side + direction * edge * (i / 8);
          const y = h * (0.14 + (i * 17 % 31) / 42);
          const radius = 4 + i % 4 * 5;
          facet(ctx, "#183042", [x, y - radius, x + radius * .55, y, x, y + radius, x - radius * .55, y]);
          facet(ctx, "#265266", [x, y - radius, x, y + radius, x - radius * .55, y]);
        }
        facet(ctx, "#102030", [side, h * 0.32, side + direction * edge, h * 0.08, side + direction * edge, h * 0.48, side - direction * 38, h * 0.82]);
        facet(ctx, "#10252f", [side, h * 0.32, side + direction * edge, h * 0.08, side + direction * edge, h * 0.28, side - direction * 38, h * 0.82]);
      }
    }

    const frame = { x: board.x - 5, y: board.y - 5, w: board.w + 10, h: board.h + 10 };
    panel(ctx, frame, "#3b6b76");
    ctx.fillStyle = "#08141f";
    ctx.fillRect(board.x, board.y, board.w, board.h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#20384a";
    ctx.beginPath();
    for (let c = 1; c < BOARD_COLS; c++) {
      const x = board.x + c * cell;
      line(ctx, x, board.y, x, board.y + board.h);
    }
    for (let r = 1; r < BOARD_ROWS; r++) {
      const y = board.y + r * cell;
      line(ctx, board.x, y, board.x + board.w, y);
    }
    ctx.stroke();

    ctx.strokeStyle = "#4b9aa0";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const y of [frame.y, frame.y + frame.h]) {
      line(ctx, frame.x + 21, y, frame.x + 50, y);
      line(ctx, frame.x + frame.w - 50, y, frame.x + frame.w - 21, y);
    }
    ctx.stroke();
  }

  private drawBoard(ctx: CanvasRenderingContext2D, game: PrismDropEngine, layout: PrismLayout, reduced: boolean): void {
    const { board, cell } = layout;
    const danger = game.board.slice(0, BOARD_COLS * 5).some(Boolean);
    if (danger) {
      ctx.fillStyle = "rgba(253,129,104,0.09)";
      ctx.fillRect(board.x, board.y, board.w, 4 * cell);
      ctx.fillStyle = RED;
      ctx.fillRect(board.x, board.y, board.w, 2);
    }
    if (!reduced) this.effects.drawTrails(ctx, layout);
    for (let i = 0; i < game.board.length; i++) {
      const tile = game.board[i];
      if (tile < 1 || tile > 7) continue;
      this.drawTile(ctx, tile as PieceType, board.x + i % BOARD_COLS * cell, board.y + Math.floor(i / BOARD_COLS) * cell, cell);
    }

    const active = game.activePiece;
    if (active) {
      const palette = PIECE_COLORS[active.type];
      const shape = PIECE_SHAPES[active.type][active.rot & 3];
      for (const [dx, dy] of shape) {
        const x = board.x + (active.x + dx) * cell;
        const ghostRow = active.ghostY + dy;
        const row = active.y + dy;
        const overlaps = shape.some(([otherX, otherY]) => otherX === dx && active.y + otherY === ghostRow);
        if (active.y < active.ghostY && !overlaps && ghostRow >= 0 && ghostRow < BOARD_ROWS) {
          const y = board.y + ghostRow * cell;
          ctx.save();
          ctx.globalAlpha = 0.16;
          ctx.fillStyle = palette.fill;
          ctx.fillRect(x + 4, y + 4, cell - 8, cell - 8);
          ctx.globalAlpha = 0.85;
          ctx.strokeStyle = palette.hi;
          ctx.lineWidth = 1.35;
          outline(ctx, { x: x + 4, y: y + 4, w: cell - 8, h: cell - 8 }, 4);
          ctx.stroke();
          ctx.restore();
        }
        if (row < 0 || row >= BOARD_ROWS) continue;
        const y = board.y + row * cell;
        this.drawTile(ctx, active.type, x, y, cell);
        ctx.fillStyle = palette.border;
        ctx.fillRect(x + cell * 0.2, y + cell * 0.09, cell * 0.61, Math.max(1, cell * 0.055));
        if (active.ghostY === active.y && game.lockProgress > 0) {
          ctx.fillStyle = INK;
          ctx.fillRect(x + 3, y + cell - 3, (cell - 6) * game.lockProgress, 2);
        }
      }
    }
    this.effects.drawClear(ctx, layout, reduced);
  }

  private mini(ctx: CanvasRenderingContext2D, type: PieceType, x: number, y: number, size: number): void {
    const shape = PIECE_SHAPES[type][0];
    const left = Math.min(...shape.map(([dx]) => dx));
    const right = Math.max(...shape.map(([dx]) => dx));
    const top = Math.min(...shape.map(([, dy]) => dy));
    const bottom = Math.max(...shape.map(([, dy]) => dy));
    for (const [dx, dy] of shape) {
      this.drawTile(ctx, type, x + (dx - (left + right + 1) / 2) * size, y + (dy - (top + bottom + 1) / 2) * size, size);
    }
  }

  private drawPreviews(ctx: CanvasRenderingContext2D, game: PrismDropEngine, layout: PrismLayout): void {
    const { hold, next, portrait, unit } = layout;
    const small = "700 " + 13 * unit * this.textBoost + "px " + DISPLAY;
    panel(ctx, hold, game.holdLocked ? "#53483d" : "#294b5b");
    label(ctx, game.holdLocked ? "Hold · Locked" : "Hold", hold.x + hold.w / 2, hold.y + 14 * unit, small, game.holdLocked ? AMBER : MUTED, "center");
    if (game.holdPiece) {
      ctx.save();
      ctx.globalAlpha = game.holdLocked ? 0.58 : 1;
      this.mini(ctx, game.holdPiece, hold.x + hold.w / 2, hold.y + hold.h * 0.66, portrait ? 12 * unit : 20);
      ctx.restore();
    } else {
      label(ctx, "Empty", hold.x + hold.w / 2, hold.y + hold.h * 0.64, small, MUTED, "center");
    }
    panel(ctx, next);
    label(ctx, "Next", next.x + 13 * unit, next.y + 14 * unit, small, MUTED);
    for (let i = 0; i < Math.min(3, game.nextQueue.length); i++) {
      if (portrait) {
        const step = (next.w - 12 * unit) / 3;
        this.mini(ctx, game.nextQueue[i], next.x + 6 * unit + (i + 0.5) * step, next.y + next.h * 0.65, (i === 0 ? 13 : 11) * unit);
      } else {
        const box = { x: next.x + 12, y: next.y + 33 + i * 70, w: next.w - 24, h: 63 };
        panel(ctx, box, i === 0 ? "#3c7180" : "#213b4a");
        this.mini(ctx, game.nextQueue[i], box.x + box.w / 2, box.y + box.h / 2, i === 0 ? 21 : 17);
      }
    }
  }

  private drawStatus(ctx: CanvasRenderingContext2D, game: PrismDropEngine, layout: PrismLayout, reduced: boolean): void {
    const { status, stats, portrait, unit } = layout;
    const sec = Math.max(0, Math.ceil(game.ticksRemaining / 60));
    const clock = game.unlimited ? "∞" : Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
    const hot = !game.unlimited && sec <= 10;
    const timerColor = hot ? RED : !game.unlimited && sec <= 20 ? AMBER : MINT;
    const labelFont = "700 " + 13 * unit * this.textBoost + "px " + DISPLAY;
    panel(ctx, status, hot ? "#a26458" : "#335867");

    const best = this.options?.bestScore;
    const sx = status.x + 13 * unit;
    const tx = status.x + status.w - 13 * unit;
    label(ctx, "Score", sx, status.y + 14 * unit, labelFont);
    label(ctx, game.unlimited ? "Unlimited" : "Time", tx, status.y + 14 * unit, labelFont, timerColor, "right");
    const scoreSize = (portrait ? 24 : 27) * unit * Math.min(1.23, this.textBoost);
    const scoreFont = "700 " + scoreSize + "px " + MONO;
    const emphasis = !reduced && this.effects.scoreEmphasis > 0.45;
    const scoreY = status.y + 35 * unit;
    label(ctx, SCORE_FORMAT.format(game.score), sx, scoreY, scoreFont, emphasis ? CYAN : INK, "left", status.w * (portrait ? 0.51 : 0.48));
    label(ctx, clock, tx, scoreY, scoreFont, timerColor, "right", status.w * 0.39);
    if (!portrait && best !== undefined) {
      label(ctx, "Best", sx, status.y + 84, labelFont);
      label(ctx, SCORE_FORMAT.format(best), tx, status.y + 84, "700 16px " + MONO, AMBER, "right", status.w * 0.64);
    }
    if (!game.unlimited) {
      const trackW = status.w - 26 * unit;
      const trackY = status.y + status.h - (portrait ? 5 : 13) * unit;
      ctx.fillStyle = "#253a46";
      ctx.fillRect(sx, trackY, trackW, 2 * unit);
      ctx.fillStyle = timerColor;
      ctx.fillRect(sx, trackY, trackW * Math.min(1, game.ticksRemaining / MATCH_DURATION_TICKS), 2 * unit);
    }

    const chain = Math.min(4, game.combo + 1);
    const figures = [
      ["Level", String(game.level)], ["Lines", String(game.linesCleared)],
       [game.backToBack ? "B2B · Chain" : "Combo", game.combo > 0 ? (game.combo + 1) + "×" : "—"],
    ];
    panel(ctx, stats);
    if (portrait) {
      const step = stats.w / 4;
      for (const [i, [name, value]] of figures.entries()) {
        const x = stats.x + step * (i + 0.5);
        label(ctx, name, x, stats.y + 10 * unit, labelFont, MUTED, "center",step - 5);
        label(ctx, value, x, stats.y + 25 * unit, "700 " + 15 * unit + "px " + MONO, INK, "center");
      }
      label(ctx, "Resonance", stats.x + step * 3.5, stats.y + 10 * unit, labelFont, AMBER, "center", step - 3);
      this.drawResonance(ctx, stats.x + step * 3.5 - 22 * unit, stats.y + 25 * unit, unit, chain);
    } else {
      for (const [i, [name, value]] of figures.entries()) {
        label(ctx, name, stats.x + 13, stats.y + 23 + i * 38, labelFont);
        label(ctx, value, stats.x + stats.w - 13, stats.y + 23 + i * 38, "700 " + 20 * Math.min(1.45, this.textBoost) + "px " + MONO, INK, "right");
      }
      label(ctx, "Resonance", stats.x + 13, stats.y + 145, labelFont, AMBER, "left", stats.w - 82);
      this.drawResonance(ctx, stats.x + stats.w - 61, stats.y + 145, 1, chain);
    }
  }

  private drawResonance(ctx: CanvasRenderingContext2D, x: number, y: number, unit: number, chain: number) {
    for (let i = 0; i < 4; i++) {
      const dx = x + i * 12 * unit;
      const r = 4 * unit;
      facet(ctx, i < chain ? AMBER : "#355264", [dx, y, dx + r, y - r, dx + 2 * r, y, dx + r, y + r]);
    }
  }

  private drawRival(ctx: CanvasRenderingContext2D, game: PrismDropEngine, layout: PrismLayout) {
    const rival = game.rival;
    if (!rival) return;
    const { rival: box, portrait, unit } = layout;
    const delta = game.score - rival.score;
    const result = delta === 0 ? "Tied" : (delta > 0 ? "+" : "−") + SCORE_FORMAT.format(Math.abs(delta));
    const name = rival.name + (portrait ? " · " + SCORE_FORMAT.format(rival.score) : "") + (rival.finished ? " · Finished" : "");
    const font = "700 " + 13 * unit * this.textBoost + "px " + DISPLAY;
    panel(ctx, box);
    label(ctx, name, box.x + 12 * unit, box.y + (portrait ? 12 : 18) * unit, font, MUTED, "left", box.w * 0.65);
    label(ctx, result, box.x + box.w - 12 * unit, box.y + (portrait ? 12 : 18) * unit, font, delta >= 0 ? MINT : AMBER, "right", box.w * 0.32);
    if (portrait) return; // Compact score is included beside the name.
    label(ctx, SCORE_FORMAT.format(rival.score) + " · " + rival.lines + " lines", box.x + 12, box.y + 37, font, INK);
    const cell = Math.min(8.6, (box.w - 28) / BOARD_COLS);
    const x = box.x + (box.w - BOARD_COLS * cell) / 2;
    const y = box.y + 54;
    ctx.fillStyle = "#06111c";
    ctx.fillRect(x, y, BOARD_COLS * cell, BOARD_ROWS * cell);
    for (let i = 0; i < Math.min(BOARD_COLS * BOARD_ROWS, rival.board.length); i++) {
      const type = rival.board[i];
      if (type >= 1 && type <= 7) this.drawTile(ctx, type as PieceType, x + i % BOARD_COLS * cell, y + Math.floor(i / BOARD_COLS) * cell, cell);
    }
  }

  render(ctx: CanvasRenderingContext2D, game: PrismDropEngine, fallbackWidth: number, fallbackHeight: number): void {
    const width = ctx.canvas?.width || fallbackWidth;
    const height = ctx.canvas?.height || fallbackHeight;
    if (!this.layout || this.width !== width || this.height !== height) {
      this.layout = getPrismLayout(width, height);
      this.width = width;
      this.height = height;
      this.backdrop = null;
      if (ctx.canvas?.ownerDocument) {
        const snapshot = detachedCanvas(width, height);
        if (snapshot) {
          snapshot.ctx.setTransform(this.layout.scale, 0, 0, this.layout.scale, 0, 0);
          this.drawScene(snapshot.ctx, this.layout);
          this.backdrop = snapshot.canvas;
        }
      }
    }
    const layout = this.layout;
    const cssHeight = ctx.canvas?.clientHeight || height;
    this.textBoost = Math.max(1, Math.min(layout.w > 1300 ? 2 : 1.3, 550 / cssHeight));
    const reduced = this.options?.reducedMotion
      ?? (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.effects.observe(game);

    ctx.save();
    ctx.setTransform(layout.scale, 0, 0, layout.scale, 0, 0);
    if (this.backdrop) ctx.drawImage(this.backdrop, 0, 0, layout.w, layout.h);
    else this.drawScene(ctx, layout);
    this.drawBoard(ctx, game, layout, reduced);
    this.drawPreviews(ctx, game, layout);
    this.drawStatus(ctx, game, layout, reduced);
    this.drawRival(ctx, game, layout);

    if (!layout.portrait) {
      label(ctx, game.rival ? "Duel" : "Solo", layout.hold.x, 46, "700 26px " + DISPLAY, INK);
      label(ctx, game.unlimited ? "Unlimited" : "Blitz", layout.hold.x + 1, 76, "700 " + 15 * this.textBoost + "px " + DISPLAY, CYAN);
    }
    // Keep scoring feedback in its reserved rail.
    if (game.bannerTicks > 0 && game.bannerText) {
      const { action, portrait, unit } = layout;
      const alpha = reduced ? 1 : Math.min(1, game.bannerTicks / 14);
      const lift = reduced ? 0 : (1 - alpha) * 4;
      ctx.save();
      ctx.globalAlpha = alpha;
      panel(ctx, { ...action, y: action.y - lift }, "#507a72");
      const scoreIndex = game.bannerText.lastIndexOf(" +");
      const text = scoreIndex === -1 ? game.bannerText : game.bannerText.slice(0, scoreIndex);
      const score = scoreIndex === -1 ? "" : game.bannerText.slice(scoreIndex + 1);
      const x = action.x + action.w / 2;
      if (portrait) {
        label(ctx, game.bannerText, x, action.y + action.h / 2 - lift, "700 " + 15 * unit + "px " + DISPLAY, MINT, "center", action.w - 16);
      } else {
        label(ctx, text, x, action.y + 20 - lift, "700 " + 15 * this.textBoost + "px " + DISPLAY, MINT, "center", action.w - 20);
        label(ctx, score, x, action.y + 45 - lift, "700 24px " + MONO, INK, "center", action.w - 20);
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

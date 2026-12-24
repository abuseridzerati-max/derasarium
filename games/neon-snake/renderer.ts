import type { GridPoint, NeonSnakeEngine } from "./engine";
import {
  ARENA_HEIGHT as H,
  ARENA_WIDTH as W,
  ARENA_X as X,
  ARENA_Y as Y,
  BASE_STEP_TICKS,
  BONUS_ORB_INTERVAL,
  BONUS_ORB_LIFETIME_TICKS,
  BONUS_ORB_POINTS,
  CELL_SIZE as S,
  GRID_COLS,
  GRID_ROWS,
  STANDARD_ORB_POINTS,
  VIRTUAL_HEIGHT as VH,
  VIRTUAL_WIDTH as VW,
} from "./constants";
import { apple, armorSprites, drawSerpent, drawTemple, face, glow, TAU, type Point } from "./temple-art";

type Pen = CanvasRenderingContext2D;
type Moment = { tick: number; at: Point };
type Pickup = Moment & { points: number };
type DrawOptions = { boardOnly?: boolean; reduced?: boolean; alpha?: number };

const gold = "#f7ce7c";
const mint = "#a8f0ba";
const center = (point: GridPoint): Point => ({ x: X + (point.x + 0.5) * S, y: Y + (point.y + 0.5) * S });
const same = (a: GridPoint, b: GridPoint) => a.x === b.x && a.y === b.y;
const adjacent = (a: GridPoint, b: GridPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;

function label(c: Pen, x: number, y: number, size: number, value: string, color: string) {
  c.font = '700 ' + size + 'px "Space Grotesk", system-ui, sans-serif';
  c.fillStyle = color;
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.fillText(value, x, y);
}

function legacyHud(c: Pen, g: NeonSnakeEngine, compact: boolean) {
  const sec = Math.ceil(g.ticksRemaining / 60);
  const clock = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  const stats = [
    [286, "SCORE", String(g.score), mint],
    [508, "LENGTH", String(g.snake.length), "#f0f6e9"],
    [773, "SPEED", (BASE_STEP_TICKS / g.stepIntervalTicks).toFixed(1) + "×", "#f0f6e9"],
    [994, "TIME", clock, sec <= 10 ? "#ff967b" : gold],
  ] as const;
  c.fillStyle = "#0b1918e9";
  c.fillRect(X, 5, W, 56);
  c.fillRect(X, 674, W, 38);
  for (const [at, title, value, color] of stats) {
    label(c, at, compact ? 17 : 19, compact ? 19 : 14, title, "#a3bab0");
    label(c, at, 43, compact ? 34 : 28, value, color);
  }
  apple(c, 438, 694, false, 0.57);
  label(c, 489, 694, compact ? 26 : 21, "+" + STANDARD_ORB_POINTS, "#ffa68b");
  apple(c, 779, 694, true, 0.57);
  label(c, 831, 694, compact ? 26 : 21, "+" + BONUS_ORB_POINTS, gold);
  for (let i = 0; i < BONUS_ORB_INTERVAL; i++) {
    const x = 640 + (i - (BONUS_ORB_INTERVAL - 1) / 2) * 22;
    face(c, i < g.orbsEaten % BONUS_ORB_INTERVAL ? mint : "#3b544b", x - 6, 694, x, 688, x + 6, 694, x, 700);
  }
}

function drawBonus(c: Pen, point: Point, tick: number, remaining: number, reduced: boolean) {
  const { x, y } = point;
  const urgent = remaining <= 90;
  const lift = reduced ? 2 : 4 + 2.2 * Math.sin(tick / 13);
  const opacity = urgent && !reduced ? 0.77 + 0.23 * Math.cos(tick / 3.3) : 1;
  c.save();
  c.globalAlpha = opacity;
  apple(c, x, y, true, 0.86, lift);
  c.beginPath();
  c.arc(x, y, 14.75, -Math.PI / 2, TAU * Math.max(0, remaining) / BONUS_ORB_LIFETIME_TICKS - Math.PI / 2);
  c.strokeStyle = urgent ? "#ffa567" : "#f6d282";
  c.lineWidth = urgent ? 2 : 1.35;
  c.stroke();
  c.restore();
}

function particles(c: Pen, point: Point, age: number, color: string, count: number) {
  for (let i = 0; i < count; i++) {
    const angle = i * TAU / count + 0.41;
    const distance = 8 + Math.sqrt(age) * (i % 2 ? 41 : 29);
    const x = point.x + Math.cos(angle) * distance;
    const y = point.y + Math.sin(angle) * distance;
    const s = (i % 2 ? 2.7 : 1.7) * (1 - 0.55 * age);
    face(c, i % 2 ? color : "#fdf3c8", x - s, y, x, y - s * 1.5, x + s, y, x, y + s * 1.5);
  }
}

function collision(c: Pen, g: NeonSnakeEngine, head: GridPoint, reduced: boolean) {
  if (g.endCause !== "wall" && g.endCause !== "body") return;
  const dx = g.direction === "right" ? 1 : g.direction === "left" ? -1 : 0;
  const dy = g.direction === "down" ? 1 : g.direction === "up" ? -1 : 0;
  const point = {
    x: Math.max(0, Math.min(GRID_COLS - 1, head.x + dx)),
    y: Math.max(0, Math.min(GRID_ROWS - 1, head.y + dy)),
  };
  const { x, y } = center(point);
  c.fillStyle = "#d84d273d";
  c.fillRect(x - S / 2 + 1, y - S / 2 + 1, S - 2, S - 2);
  c.strokeStyle = "#ff9369";
  c.lineWidth = 2;
  c.strokeRect(x - S / 2 + 1, y - S / 2 + 1, S - 2, S - 2);
  if (g.endCause === "wall") {
    c.fillStyle = "#ffd3a2";
    c.fillRect(x + (dx < 0 ? -16 : dx > 0 ? 13 : -14), y + (dy < 0 ? -16 : dy > 0 ? 13 : -14),
      dx ? 3 : 28, dy ? 3 : 28);
  }
  if (!reduced) glow(c, x, y, 31, "#f16d4d", "62");
}

export class SnakeRenderer {
  private motion = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private art?: HTMLImageElement;
  private backdrop?: HTMLCanvasElement;
  private sprites?: ReturnType<typeof armorSprites>;
  private game?: NeonSnakeEngine;
  private lastTick = -1;
  private lastScore = 0;
  private lastLength = 0;
  private lastHead?: GridPoint;
  private lastTail?: GridPoint;
  private extraTail?: GridPoint;
  private lastBonus?: GridPoint;
  private moved = false;
  private pickup?: Pickup;
  private expiry?: Moment;

  constructor() {
    if (typeof Image !== "undefined") {
      this.art = new Image();
      this.art.onload = () => { this.backdrop = undefined; };
      this.art.src = "/games/neon-snake/temple.webp";
    }
  }

  private paintTemple(c: Pen) {
    const art = this.art?.naturalWidth ? this.art : undefined;
    const document = c.canvas?.ownerDocument;
    if (document && !this.backdrop) {
      const layer = document.createElement("canvas");
      layer.width = VW * 1.5;
      layer.height = VH * 1.5;
      const pen = layer.getContext("2d");
      if (pen) {
        pen.setTransform(1.5, 0, 0, 1.5, 0, 0);
        drawTemple(pen, art);
        this.backdrop = layer;
        this.sprites ??= armorSprites(document);
      }
    }
    if (this.backdrop) c.drawImage(this.backdrop, 0, 0, VW, VH);
    else drawTemple(c, art);
  }

  private observe(g: NeonSnakeEngine) {
    const head = g.snake[0];
    const tail = g.snake[g.snake.length - 1];
    if (this.game !== g || g.tickCount < this.lastTick || g.score < this.lastScore) {
      this.game = g;
      this.lastHead = this.extraTail = this.lastBonus = this.pickup = this.expiry = undefined;
      this.moved = false;
      this.lastScore = g.score;
    }
    if (head && this.lastHead && !same(head, this.lastHead)) {
      this.moved = true;
      const consecutive = g.snake[1] && same(g.snake[1], this.lastHead);
      this.extraTail = consecutive && g.snake.length === this.lastLength && this.lastTail && adjacent(this.lastTail, tail)
        ? this.lastTail : undefined;
      if (g.score > this.lastScore) this.pickup = { tick: g.tickCount, points: g.score - this.lastScore, at: center(head) };
    }
    if (this.lastBonus && !g.bonusFood && !(head && same(this.lastBonus, head) && g.score > this.lastScore)) {
      this.expiry = { tick: g.tickCount, at: center(this.lastBonus) };
    }
    this.lastHead = head;
    this.lastTail = tail;
    this.lastLength = g.snake.length;
    this.lastBonus = g.bonusFood ?? undefined;
    this.lastScore = g.score;
    this.lastTick = g.tickCount;
  }

  draw(c: Pen, g: NeonSnakeEngine, width: number, height: number, options: DrawOptions = {}) {
    const reduced = options.reduced ?? this.motion?.matches ?? false;
    const alpha = g.gameOver ? 0 : Math.max(0, Math.min(1, options.alpha ?? 0));
    const tick = g.tickCount + alpha;
    this.observe(g);
    c.save();
    // A 16:9 crop around the centered tile field leaves the masonry and trim visible.
    const viewWidth = options.boardOnly ? W + 48 : VW;
    const viewHeight = options.boardOnly ? viewWidth * 9 / 16 : VH;
    const scaleX = (c.canvas?.width || width) / viewWidth;
    const scaleY = (c.canvas?.height || height) / viewHeight;
    const left = options.boardOnly ? X - (viewWidth - W) / 2 : 0;
    const top = options.boardOnly ? Y - (viewHeight - H) / 2 : 0;
    c.setTransform(scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY);
    this.paintTemple(c);

    const head = g.snake[0];
    if (head) collision(c, g, head, reduced);
    if (g.endCause !== "no_space") {
      const food = center(g.food);
      apple(c, food.x, food.y, false, 0.86);
    }
    if (g.bonusFood) drawBonus(c, center(g.bonusFood), tick, g.bonusFoodTicks - alpha, reduced);

    const points = g.snake.map(center);
    const last = points.length - 1;
    const progress = this.moved && !reduced && !g.gameOver
      ? Math.min(1, (g.stepAccumulator + alpha) / g.stepIntervalTicks)
      : 1;
    if (this.extraTail && progress < 1) points.push(center(this.extraTail));
    const pickupAge = this.pickup ? tick - this.pickup.tick : -1;
    const pickupGold = this.pickup?.points === BONUS_ORB_POINTS;
    const turn = Math.min(1, progress * 1.62);
    drawSerpent(c, points, 1 - progress, last + (this.extraTail ? 1 - progress : 0),
      tick, reduced || g.gameOver, pickupAge, pickupGold, this.sprites, 1, turn * turn * (3 - 2 * turn));

    if (this.expiry && tick - this.expiry.tick < 20) {
      const age = (tick - this.expiry.tick) / 20;
      c.globalAlpha = 1 - age;
      if (!reduced) particles(c, this.expiry.at, age, gold, 6);
      c.beginPath();
      c.arc(this.expiry.at.x, this.expiry.at.y, 12 + (reduced ? 0 : 13 * age), 0, TAU);
      c.strokeStyle = gold;
      c.lineWidth = 1.5;
      c.stroke();
      c.globalAlpha = 1;
    }
    if (this.pickup && pickupAge < 34) {
      const age = pickupAge / 34;
      const color = pickupGold ? gold : mint;
      const { x, y } = this.pickup.at;
      c.globalAlpha = 1 - age * age;
      if (!reduced) particles(c, this.pickup.at, age, color, 9);
      const offset = (y < Y + 49 ? 1 : -1) * (23 + (reduced ? 0 : 21 * age));
      label(c, x + 1, y + offset + 1, 20, "+" + this.pickup.points, "#14231b");
      label(c, x, y + offset, 20, "+" + this.pickup.points, color);
      c.globalAlpha = 1;
    }
    if (!options.boardOnly) legacyHud(c, g, !!c.canvas?.clientWidth && c.canvas.clientWidth < 760);
    c.restore();
  }
}

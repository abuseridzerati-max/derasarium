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
  STANDARD_ORB_POINTS,
  VIRTUAL_HEIGHT as VH,
  VIRTUAL_WIDTH as VW,
} from "./constants";

type Pen = CanvasRenderingContext2D;
const TAU = 2 * Math.PI;
const centerX = (p: GridPoint) => X + (p.x + 0.5) * S;
const centerY = (p: GridPoint) => Y + (p.y + 0.5) * S;
const gold = "#ffce68";
const lime = "#baff45";
const mint = "#65ffdb";

function face(c: Pen, color: string, ...v: number[]) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(v[0], v[1]);
  for (let i = 2; i < v.length; i += 2) c.lineTo(v[i], v[i + 1]);
  c.closePath();
  c.fill();
}

function glow(c: Pen, x: number, y: number, radius: number, color: string) {
  if (!c.createRadialGradient) return;
  const light = c.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color + "88");
  light.addColorStop(1, color + "00");
  c.fillStyle = light;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function label(c: Pen, x: number, y: number, size: number, value: string, color: string) {
  c.font = "bold " + size + 'px "Space Grotesk", system-ui, sans-serif';
  c.fillStyle = color;
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.fillText(value, x, y);
}

// Bake the detailed masonry, glazed grid and etched metal rails once per resolution.
function arena(c: Pen, art?: HTMLImageElement) {
  c.fillStyle = "#041619";
  c.fillRect(0, 0, VW, VH);
  if (art) c.drawImage(art, 0, 0, VW, VH);
  c.fillStyle = "rgba(1,15,22,.68)";
  c.fillRect(X, Y, W, H);
  for (let y = 0; y < H; y += S) {
    for (let x = 0; x < W; x += S) {
      const even = ((x + y) / S) % 2 === 0;
      c.fillStyle = even ? "rgba(18,81,81,.20)" : "rgba(11,57,63,.19)";
      c.fillRect(X + x + 1, Y + y + 1, S - 1, S - 1);
      c.fillStyle = "rgba(101,255,219,.08)";
      c.strokeStyle = "rgba(101,255,219,.064)";
      c.lineWidth = 1;
      c.strokeRect(X + x + 0.5, Y + y + 0.5, S, S);
      c.fillRect(X + x - 1, Y + y - 1, 3, 3);
    }
  }
  for (const [offset, color, thickness] of [
    [7, "#001919", 12],
    [10, "#448980", 1],
    [6, "#075348", 5],
    [2, "#27dcae", 2],
    [0, "#9bffe1", 1],
  ] as const) {
    c.strokeStyle = color;
    c.lineWidth = thickness;
    c.strokeRect(X - offset, Y - offset, W + offset * 2, H + offset * 2);
  }
  for (const dx of [1, -1])
    for (const dy of [1, -1]) {
      c.save();
      c.transform(dx, 0, 0, dy, dx === 1 ? X : X + W, dy === 1 ? Y : Y + H);
      face(c, "#694222", -15, -15, 64, -15, 49, -3, -3, -3, -3, 49, -15, 64);
      face(c, gold, -15, -15, 64, -15, 54, -10, -10, -10, -10, 54, -15, 64);
      face(c, "#ffe9a2", -10, -10, 53, -10, 45, -6, -6, -6, -6, 45, -10, 53);
      face(c, "#b47c36", -23, -9, -9, -23, 5, -9, -9, 5);
      face(c, "#02382f", -20, -9, -9, -20, 2, -9, -9, 2);
      face(c, mint, -16, -9, -9, -16, -2, -9, -9, -2);
      face(c, "#078e73", -16, -9, -2, -9, -9, -2);
      for (let i = 1; i < 8; i++) {
        c.fillStyle = i % 2 ? "#2f8e7c" : mint;
        c.fillRect(i * 64 - 5, -7, 10, 2);
        if (i < 5) c.fillRect(-7, i * 64 - 5, 2, 10);
      }
      c.restore();
    }
}

function apple(c: Pen, x: number, y: number, bonus: boolean, scale: number) {
  c.save();
  c.transform(scale, 0, 0, scale, x, y);
  const rim = bonus ? "#fff69b" : "#ffb7a1";
  face(c, rim, -15, -6, -9, -12, 0, -10, 8, -12, 15, -6, 14, 5, 8, 15, 0, 13, -7, 15, -14, 6);
  face(c, bonus ? "#f69800" : "#ff3420", -13, -5, -8, -10, 0, -8, 8, -10, 13, -5, 12, 5, 7, 13, 0, 11, -7, 13, -12, 5);
  face(c, bonus ? "#ffcb1f" : "#ff652c", -13, -5, -8, -10, 0, -8, 4, -3, -6, 2, -12, 5);
  face(c, bonus ? "#c56200" : "#c00919", 4, -3, 13, -5, 12, 5, 7, 13, 0, 11);
  face(c, bonus ? "#f88507" : "#ee1514", -6, 2, 4, -3, 0, 11, -7, 13);
  face(c, "#fffcc8", -10, -5, -6, -8, -3, -5, -8, -1);
  face(c, "#b37a36", -1, -8, 0, -17, 3, -17, 1, -8);
  face(c, lime, 1, -10, 5, -17, 13, -18, 9, -12);
  face(c, "#39c731", 1, -10, 13, -18, 9, -12);
  if (bonus) face(c, "#fffdda", 0, -7, 2, -1, 8, 1, 2, 3, 0, 10, -2, 3, -8, 1, -2, -1);
  c.restore();
}

function armor(c: Pen, bright: boolean) {
  face(c, "#0a6021", -16, -10, -11, -15, 11, -15, 16, -10, 16, 11, 11, 16, -11, 16, -16, 11);
  face(c, bright ? lime : "#87ef27", -16, -10, -11, -15, 11, -15, 16, -10, 16, 8, 11, 13, -11, 13, -16, 8);
  face(c, "#119e33", -14, -9, -9, -13, 10, -13, 14, -9, 14, 7, 10, 11, -10, 11, -14, 7);
  face(c, bright ? "#65e817" : "#3ccd20", -14, -9, -9, -13, 10, -13, 14, -9, 7, -5, -7, -5);
  face(c, "#38bc20", -14, -9, -7, -5, -7, 5, -14, 7);
  face(c, "#08762b", -14, 7, -7, 5, 7, 5, 14, 7, 10, 11, -10, 11);
  face(c, "#cdff71", -13, -10, -9, -14, 9, -14, 2, -11);
  face(c, "#59e52b", -5, -5, 6, -5, 2, 0, -7, 4);
}

function viper(c: Pen, tick: number) {
  if (tick % 90 < 15) {
    const reach = 17 + Math.sin(((tick % 90) / 15) * Math.PI) * 10;
    face(c, "#ff754e", 14, -1, reach, -4, reach - 3, 0, reach, 4, 14, 1);
  }
  face(c, "#e4ff69", -17, -19, -4, -17, 14, -12, 18, -7, 18, 7, 14, 12, -4, 17, -17, 19, -13, 0);
  face(c, "#0e872d", -15, -16, 0, -14, 15, -10, 16, 9, 0, 14, -15, 16, -11, 0);
  for (const sign of [-1, 1]) {
    c.save();
    c.transform(1, 0, 0, sign, 0, 0);
    face(c, "#5cd713", -15, -17, 0, -14, 14, -11, 4, -9, -11, -4);
    face(c, "#042a19", -10, -13, 8, -9, 13, -4, 3, -3, -5, -6);
    face(c, "#ffcc11", -6, -11, 6, -8, 9, -5, 2, -5);
    face(c, "#fffeb1", -3, -10, 6, -8, 7, -6, 2, -6);
    face(c, "#edffd8", 12, -11, 20, -10, 14, -7);
    c.restore();
  }
  face(c, "#9aff26", -13, 0, -7, -5, 5, -3, 15, -4, 17, 0, 15, 4, 5, 3, -7, 5);
  face(c, "#40bc12", -13, 0, 17, 0, 15, 4, 5, 3, -7, 5);
  c.fillStyle = "#145222";
  c.fillRect(12, -3, 2, 2);
  c.fillRect(12, 1, 2, 2);
}

function hud(c: Pen, g: NeonSnakeEngine, compact: boolean) {
  const sec = Math.ceil(g.ticksRemaining / 60);
  const clock = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  if (compact) {
    c.fillStyle = "#04181df5";
    c.fillRect(X - 10, 0, W + 20, 67);
    label(c, 242, 36, 36, "SCORE", "#b3d6d0");
    label(c, 434, 36, 51, String(g.score), lime);
    label(c, 640, 36, 51, clock, sec <= 10 ? "#ff765b" : gold);
    label(c, 871, 36, 36, "SPEED", "#b3d6d0");
    label(c, 1050, 36, 48, (BASE_STEP_TICKS / g.stepIntervalTicks).toFixed(1) + "×", mint);
  } else {
    face(c, "#16564f", 198, 6, 1082, 6, 1024, 68, 256, 68);
    face(c, "#031819", 202, 7, 1078, 7, 1022, 66, 258, 66);
    const stats = [
      [332, "SCORE", String(g.score), lime],
      [490, "LENGTH", String(g.snake.length), "#f1fff9"],
      [790, "SPEED", (BASE_STEP_TICKS / g.stepIntervalTicks).toFixed(1) + "×", "#f1fff9"],
      [948, "TIME", clock, sec <= 10 ? "#ff765b" : gold],
    ] as const;
    for (const [x, title, value, color] of stats) {
      label(c, x, 21, 15, title, "#a3c5c0");
      label(c, x, 47, 32, value, color);
    }
    for (const x of [414, 866]) {
      c.fillStyle = "#2e514d";
      c.fillRect(x, 19, 1, 34);
    }
    face(c, "#9b702e", 554, 6, 726, 6, 696, 70, 584, 70);
    face(c, "#062b28", 557, 7, 723, 7, 694, 68, 586, 68);
    label(c, 640, 24, 19, "NEON", mint);
    label(c, 640, 48, 29, "SNAKE", lime);
  }
  if (compact) {
    c.fillStyle = "#04181df5";
    c.fillRect(X - 10, 669, W + 20, 51);
    label(c, 325, 695, 35, "LENGTH  " + g.snake.length, "#e5fbee");
    label(c, 952, 695, 35, "BONUS  " + (g.orbsEaten % BONUS_ORB_INTERVAL) + "/" + BONUS_ORB_INTERVAL, gold);
  } else {
    face(c, "#03201f", 369, 669, 911, 669, 871, 720, 409, 720);
    apple(c, 437, 693, false, 0.76);
    label(c, 492, 694, 22, "+" + STANDARD_ORB_POINTS, "#ffab85");
    apple(c, 756, 693, true, 0.76);
    label(c, 816, 694, 22, "+" + BONUS_ORB_POINTS, gold);
  }
  const progress = g.orbsEaten % BONUS_ORB_INTERVAL;
  for (let i = 0; i < BONUS_ORB_INTERVAL; i++) {
    const x = 640 + (i - (BONUS_ORB_INTERVAL - 1) / 2) * 30;
    face(c, i < progress ? lime : "#285851", x - 9, 694, x, 685, x + 9, 694, x, 703);
  }
}

export class SnakeRenderer {
  private motion = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
  private art?: HTMLImageElement;
  private backdrop?: HTMLCanvasElement;
  private lastTick = -1;
  private lastScore = 0;
  private pickup?: { tick: number; points: number; x: number; y: number };
  private head?: GridPoint;
  private movedAt = -1;
  private oldTail?: GridPoint;

  constructor() {
    if (typeof Image !== "undefined") {
      this.art = new Image();
      this.art.onload = () => {
        this.backdrop = undefined;
      };
      this.art.src = "/games/neon-snake/temple.webp";
    }
  }

  private paintArena(c: Pen) {
    const canvas = c.canvas;
    const art = this.art?.naturalWidth ? this.art : undefined;
    if (
      canvas?.ownerDocument &&
      (!this.backdrop || this.backdrop.width !== canvas.width || this.backdrop.height !== canvas.height)
    ) {
      const layer = canvas.ownerDocument.createElement("canvas");
      layer.width = canvas.width;
      layer.height = canvas.height;
      const pen = layer.getContext("2d");
      if (pen) {
        pen.setTransform(layer.width / VW, 0, 0, layer.height / VH, 0, 0);
        arena(pen, art);
        this.backdrop = layer;
      }
    }
    if (this.backdrop) c.drawImage(this.backdrop, 0, 0, VW, VH);
    else arena(c, art);
  }

  draw(c: Pen, g: NeonSnakeEngine, width: number, height: number) {
    c.save();
    c.setTransform((c.canvas?.width || width) / VW, 0, 0, (c.canvas?.height || height) / VH, 0, 0);
    this.paintArena(c);
    const tick = g.tickCount;
    const head = g.snake[0];
    const reduced = this.motion?.matches;
    const pulse = reduced ? 0 : Math.sin(tick / 10);
    if (tick < this.lastTick || g.score < this.lastScore) {
      this.pickup = this.head = this.oldTail = undefined;
      this.movedAt = -1;
    }
    if (head && this.head && (head.x !== this.head.x || head.y !== this.head.y)) {
      this.movedAt = tick;
      if (g.score > this.lastScore) {
        this.pickup = { tick, points: g.score - this.lastScore, x: centerX(head), y: centerY(head) };
      }
    }
    this.head = head;
    this.lastScore = g.score;
    this.lastTick = tick;

    const fx = centerX(g.food),
      fy = centerY(g.food);
    glow(c, fx, fy, 41 + 4 * pulse, "#ff4619");
    apple(c, fx, fy, false, 1 + 0.045 * pulse);
    if (g.bonusFood) {
      const x = centerX(g.bonusFood),
        y = centerY(g.bonusFood);
      glow(c, x, y, 51 + 4 * pulse, "#ffc22e");
      apple(c, x, y, true, 1);
      c.beginPath();
      c.arc(x, y, 20, -Math.PI / 2, (TAU * g.bonusFoodTicks) / BONUS_ORB_LIFETIME_TICKS - Math.PI / 2);
      c.strokeStyle = gold;
      c.lineWidth = 3;
      c.stroke();
    }

    // Ease into the occupied cell over two frames. Never predict a turn or advance the simulation.
    const lag = reduced || this.movedAt < 0 ? 0 : Math.max(0, 2 - (tick - this.movedAt)) * 0.32;
    let prevX = 0,
      prevY = 0;
    for (let i = g.snake.length - 1; i >= 0; i--) {
      const p = g.snake[i],
        from = g.snake[i + 1] ?? this.oldTail ?? p;
      const near = Math.abs(from.x - p.x) + Math.abs(from.y - p.y) === 1;
      const x = centerX(p) + (near ? (from.x - p.x) * S * lag : 0);
      const y = centerY(p) + (near ? (from.y - p.y) * S * lag : 0);
      if (i < g.snake.length - 1) {
        c.beginPath();
        c.moveTo(prevX, prevY);
        c.lineTo(x, y);
        c.strokeStyle = "#248c26";
        c.lineWidth = 17;
        c.stroke();
      }
      prevX = x;
      prevY = y;
      glow(c, x, y, i === 0 ? 46 : 32, "#62fa12");
      c.save();
      if (i === 0) {
        const dx = g.direction === "right" ? 1 : g.direction === "left" ? -1 : 0;
        const dy = g.direction === "down" ? 1 : g.direction === "up" ? -1 : 0;
        c.transform(dx, dy, -dy, dx, x, y);
        viper(c, reduced ? 30 : tick);
      } else {
        const size = i === g.snake.length - 1 ? 0.71 : 0.94;
        c.transform(size, 0, 0, size, x, y);
        armor(c, i % 2 === 1);
      }
      c.restore();
    }
    if (!lag) this.oldTail = g.snake[g.snake.length - 1];

    if (this.pickup && tick - this.pickup.tick < 30) {
      const { x, y, points } = this.pickup;
      const age = (tick - this.pickup.tick) / 30;
      const color = points === BONUS_ORB_POINTS ? gold : lime;
      c.globalAlpha = 1 - age * age;
      if (!reduced) {
        for (let i = 0; i < 12; i++) {
          const a = (i * TAU) / 12;
          const d = 15 + Math.sqrt(age) * (i % 2 ? 45 : 26);
          c.fillStyle = i % 2 ? color : "#fffccd";
          c.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, 4, 4);
        }
      }
      label(c, x, y + (y < Y + 70 ? 1 : -1) * (30 + (reduced ? 0 : 35 * age)), 22, "+" + points, color);
      c.globalAlpha = 1;
    }
    hud(c, g, !!c.canvas?.clientWidth && c.canvas.clientWidth < 760);
    c.restore();
  }
}

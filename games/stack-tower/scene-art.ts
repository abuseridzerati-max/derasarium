import type { TowerBlock } from "@derasarium/shared";

export const SLAB = 55;
export const HOVER = 10;
const DIAGONAL = Math.SQRT1_2;
export const ELEVATION = 0.5;
export const CAMERA_Y = Math.sqrt(1 - ELEVATION ** 2);
export const ATMOSPHERE_LEVELS = [0, 10, 25, 50, 75, 100, 150, 200] as const;

const skies = [
  [0x343650, 0xba624e, 0xffb96d],
  [0x354c70, 0xb87361, 0xffd393],
  [0x285278, 0x618a9c, 0xf0ce95],
  [0x193555, 0x446985, 0xbf9c78],
  [0x112440, 0x354c69, 0x788d9e],
  [0x0c1731, 0x20395a, 0x54748e],
  [0x070e22, 0x14283e, 0x31546c],
  [0x030711, 0x091526, 0x183047],
] as const;

const palettes = [
  [0xff785a, 0xffc65d, 0x36c8d8, 0xf29055, 0x72dec5],
  [0xf19560, 0xffd28b, 0x50c6e7, 0xf2a66e, 0x8bdacc],
  [0xecb664, 0xffda9d, 0x63d1eb, 0xef9f6b, 0x8de5d2],
  [0xf1ac7c, 0xf9cc93, 0x72c8ee, 0xd7a0a1, 0x81d5c2],
  [0xe4b896, 0xf9d5ac, 0x87b8ef, 0xb3bce9, 0x8cded6],
  [0xe9c49b, 0xf4dbaf, 0x8db8ef, 0xa6bded, 0x88e5df],
  [0xeacfa6, 0xf8e5bd, 0x9bbef7, 0x9fcce8, 0x97e9e5],
  [0xf4d7ad, 0xffebc8, 0x9ed1ff, 0xa0d6eb, 0xa0f4ea],
] as const;

export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

function band(level: number): number {
  const next = ATMOSPHERE_LEVELS.findIndex((threshold) => threshold > level);
  if (next === -1) return ATMOSPHERE_LEVELS.length - 1;
  const lower = ATMOSPHERE_LEVELS[next - 1];
  return next - 1 + clamp((level - lower) / (ATMOSPHERE_LEVELS[next] - lower));
}

export function mixColor(from: number, to: number, t: number): number {
  const r = Math.round((from >> 16) * (1 - t) + (to >> 16) * t);
  const g = Math.round((from >> 8 & 255) * (1 - t) + (to >> 8 & 255) * t);
  const b = Math.round((from & 255) * (1 - t) + (to & 255) * t);
  return r << 16 | g << 8 | b;
}

function css(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

export function slabColor(level: number): number {
  if (level === 0) return 0x516987;
  const tier = band(level);
  const low = Math.floor(tier);
  const index = (level - 1) % palettes[0].length;
  return mixColor(palettes[low][index], palettes[Math.ceil(tier)][index], tier - low);
}

export function slabY(level: number): number {
  return level * SLAB;
}

export type View = { x: number; y: number; z: number; scale: number; width: number; height: number };

export function project(v: View, x: number, y: number, z: number): [number, number] {
  return [
    v.width / 2 + (x - v.x - z + v.z) * DIAGONAL * v.scale,
    v.height / 2 - ((y - v.y) * CAMERA_Y - (x - v.x + z - v.z) * DIAGONAL * ELEVATION) * v.scale,
  ];
}

function polygon(ctx: CanvasRenderingContext2D, points: [number, number][], fill: string): void {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

export function slab2d(ctx: CanvasRenderingContext2D, v: View, b: TowerBlock, active = false, fall = 0): void {
  const y = slabY(b.level) + (active ? HOVER : 0) - fall;
  const vertices = [
    [b.x - b.w / 2, b.z - b.d / 2],
    [b.x + b.w / 2, b.z - b.d / 2],
    [b.x + b.w / 2, b.z + b.d / 2],
    [b.x - b.w / 2, b.z + b.d / 2],
  ];
  const upper = vertices.map(([x, z]) => project(v, x, y + SLAB / 2, z));
  const lower = vertices.map(([x, z]) => project(v, x, y - SLAB / 2, z));
  const color = slabColor(b.level);
  polygon(ctx, [upper[1], upper[2], lower[2], lower[1]], css(mixColor(color, 0x142338, 0.49)));
  polygon(ctx, [upper[2], upper[3], lower[3], lower[2]], css(mixColor(color, 0x1f2837, 0.24)));
  polygon(ctx, upper, css(mixColor(color, 0xffedd0, active ? 0.35 : 0.21)));
  ctx.strokeStyle = active ? "#fffaf0" : "#ffffff43";
  ctx.lineWidth = active ? 1.25 : 0.75;
  ctx.stroke();
}

type Building = { x: number; w: number; h: number; style: number; tone: number };
type Cloud = { x: number; y: number; w: number; speed: number; alpha: number };

function randomSeries(): () => number {
  let seed = 17489;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export class TowerBackdrop {
  private readonly layers: Building[][];
  private readonly clouds: Cloud[];
  private readonly stars: { x: number; y: number; light: number }[];
  private readonly peaks: [number, number][][];
  private readonly cloud = document.createElement("canvas");

  constructor() {
    const random = randomSeries();
    this.stars = Array.from({ length: 130 }, () => ({ x: random(), y: random() * 0.87, light: random() }));
    this.clouds = Array.from({ length: 15 }, (_, i) => ({
      x: random(), y: 0.29 + random() * 0.58,
      w: 0.12 + random() * 0.32, speed: 0.001 + i * 0.00015, alpha: 0.38 + random() * 0.4,
    }));
    this.layers = [36, 22, 12].map((count, layer) => Array.from({ length: count }, (_, i) => ({
      x: (i + random() * 0.57) / count, w: (0.45 + random() * 0.82) / count,
      h: (0.035 + random() ** 1.6 * 0.27) * (0.7 + layer * 0.25),
      style: Math.floor(random() * 4), tone: random(),
    })));
    this.peaks = [0, 1, 2].map((layer) => Array.from({ length: 22 }, (_, i) => [
      i / 21, 0.49 + layer * 0.083 - random() * 0.105,
    ]));
    this.cloud.width = 240;
    this.cloud.height = 84;
    const ctx = this.cloud.getContext("2d");
    if (!ctx) return;
    for (let i = 0; i < 22; i++) {
      const x = 23 + random() * 194;
      const y = 42 + random() * 15;
      const radius = 10 + random() * 25;
      const light = ctx.createRadialGradient(x, y - 6, 3, x, y, radius);
      light.addColorStop(0, "#ffe5b090");
      light.addColorStop(0.55, "#d6b2a960");
      light.addColorStop(1, "#d6b2a900");
      ctx.fillStyle = light;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
  }

  draw(ctx: CanvasRenderingContext2D, v: View, level: number, time: number): void {
    const { width: w, height: h } = v;
    const tier = band(level);
    const a = skies[Math.floor(tier)];
    const b = skies[Math.ceil(tier)];
    const t = tier % 1;
    const horizon = css(mixColor(a[2], b[2], t));
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, css(mixColor(a[0], b[0], t)));
    sky.addColorStop(0.52, css(mixColor(a[1], b[1], t)));
    sky.addColorStop(1, horizon);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const night = clamp((level - 48) / 111);
    ctx.fillStyle = "#deeeff";
    for (const star of this.stars) {
      ctx.globalAlpha = night ** 1.4 * (0.25 + star.light * 0.53);
      ctx.fillRect(star.x * w, star.y * h, 0.6 + star.light, 0.6 + star.light);
    }
    ctx.globalAlpha = 1;

    const sunX = w * (0.24 + 0.47 * night);
    const sunY = h * (0.51 - 0.28 * night);
    const radius = Math.min(w, h) * (0.085 - night * 0.04);
    const halo = ctx.createRadialGradient(sunX, sunY, radius, sunX, sunY, radius * 4);
    halo.addColorStop(0, night > 0.5 ? "#adcafa40" : "#ffbc6a70");
    halo.addColorStop(1, "#ffcc7700");
    ctx.fillStyle = halo;
    ctx.fillRect(sunX - radius * 4, sunY - radius * 4, radius * 8, radius * 8);
    ctx.fillStyle = css(mixColor(0xffdea0, 0xc5e7ff, night));
    ctx.beginPath();
    ctx.arc(sunX, sunY, radius, 0, Math.PI * 2);
    ctx.fill();

    const distance = clamp(level / 85);
    const rangeFade = 1 - clamp((level - 66) / 75);
    for (const [i, ridge] of this.peaks.entries()) {
      ctx.globalAlpha = rangeFade;
      const points = ridge.map(([x, y]): [number, number] => [x * w, (y + distance * 0.38) * h]);
      const fill = mixColor([0x998ba3, 0x747589, 0x5d7086][i], 0x284865, distance);
      polygon(ctx, [...points, [w, h], [0, h]], css(fill));
      for (let k = 2; k < points.length; k += 3) {
        polygon(ctx, [points[k - 1], points[k], [points[k][0] + w * 0.025, points[k][1] + h * 0.07]], css(mixColor(fill, 0xffc890, 0.22)));
      }
    }
    for (const [i, layer] of this.layers.entries()) {
      ctx.globalAlpha = 1 - clamp((level - 12 - i * 4) / 52);
      if (ctx.globalAlpha === 0) continue;
      const line = h * (0.82 + i * 0.11 + distance * 0.32);
      for (const item of layer) {
        const x = w * item.x;
        const tw = w * item.w;
        const th = h * item.h + 6;
        const y = line - th;
        const front = mixColor([0x8e7e85, 0x54617b, 0x304658][i], 0x1b3148, item.tone * 0.46);
        ctx.fillStyle = css(front);
        ctx.fillRect(x, y, tw, th + Math.max(0, h - line));
        ctx.fillStyle = css(mixColor(front, 0xf6bd8a, 0.24));
        ctx.fillRect(x, y, tw, 1 + i * 0.7);
        ctx.fillRect(x, y, tw * 0.18, th);
        if (item.style !== 0) {
          const shoulder = y - th * (item.style === 2 ? 0.13 : 0.075);
          ctx.fillRect(x + tw * 0.24, shoulder, tw * 0.52, y - shoulder);
          if (item.style === 2) ctx.fillRect(x + tw * 0.50, shoulder - th * 0.16, 1, th * 0.16);
        }
        if (i === 0 || tw < 11) continue;
        for (let row = 1; row < Math.min(10, th / 8); row++) {
          for (let col = 1; col < 4; col++) {
            ctx.fillStyle = (row * col + item.style) % 5 === 0 ? "#eeb77487" : "#b9d4ea24";
            ctx.fillRect(x + tw * col / 4, y + th * row / 10, Math.max(1, tw * 0.095), 2 + i);
          }
        }
      }
    }
    for (const cloud of this.clouds) {
      ctx.globalAlpha = cloud.alpha * (1 - night * 0.9);
      const x = (((cloud.x + time * cloud.speed) % 1.48) - 0.24) * w;
      const y = (cloud.y + distance * 0.15) * h;
      ctx.drawImage(this.cloud, x, y, w * cloud.w, Math.max(22, h * cloud.w * 0.24));
    }
    ctx.globalAlpha = 1;

    const vignette = ctx.createLinearGradient(0, 0, 0, h);
    vignette.addColorStop(0, "#080d1d96");
    vignette.addColorStop(0.26, "#07101c00");
    vignette.addColorStop(0.69, "#07101c00");
    vignette.addColorStop(1, "#07101cd6");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }
}

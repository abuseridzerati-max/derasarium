import { isPhoto } from "./photos";
import {
  VIRTUAL_VIEWPORT,
  type MemoryHeistCarColorId,
  type MemoryHeistHatStyle,
  type MemoryHeistLocaleId,
  type MemoryHeistPropKind,
  type MemoryHeistRoundReveal,
  type MemoryHeistSceneCar,
  type MemoryHeistScenePerson,
  type MemoryHeistSceneProp,
  type MemoryHeistScenePublic,
} from "@derasarium/shared";
import {
  HEIST_CAR_HEIGHT,
  HEIST_CAR_WIDTH,
  HEIST_CLOCK,
  HEIST_COLORS,
  HEIST_LOCALES,
  HEIST_LOCATIONS,
  HEIST_PERSON_HEIGHT,
} from "./constants";

type Pen = CanvasRenderingContext2D;
type ImageLibrary = ReadonlyMap<string, HTMLImageElement>;
type ArtStatus = "idle" | "loading" | "ready" | "failed";

const { width: W, height: H } = VIRTUAL_VIEWPORT;
const BRASS = "#ecc783";
const INK = "#0c1724";
const TEAL = "#155462";
const ART_TIMEOUT_MS = 20_000;
const inFlight = new Map<string, Promise<boolean>>();
const library = new Map<string, HTMLImageElement>();
let pending: Promise<boolean> | undefined;
let status: ArtStatus = "idle";

export function heistArtworkManifest(): readonly string[] {
  return ["cast", ...HEIST_LOCALES.map((location) => location.id), "vault"];
}

export function heistArtworkStatus(): ArtStatus {
  return status;
}

function fetchImage(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (loaded: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      if (loaded) library.set(name, image);
      resolve(loaded);
    };
    const timeout = setTimeout(() => {
      finish(false);
      image.removeAttribute?.("src");
    }, ART_TIMEOUT_MS);
    image.onload = () => {
      if (typeof image.decode !== "function") finish(true);
      else void image.decode().then(() => finish(true), () => finish(false));
    };
    image.onerror = () => finish(false);
    image.src = "/games/memory-heist/" + name + (isPhoto(name) ? ".jpg" : ".webp");
  });
}

function loadImage(name: string): Promise<boolean> {
  if (library.has(name)) return Promise.resolve(true);
  const existing = inFlight.get(name);
  if (existing) return existing;
  const request = (async () => {
    for (const delay of [0, 300, 900]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (await fetchImage(name)) return true;
    }
    return false;
  })().finally(() => inFlight.delete(name));
  inFlight.set(name, request);
  return request;
}

export async function loadPracticeScene(locale: MemoryHeistLocaleId): Promise<boolean> {
  if (typeof Image === "undefined") return false;
  if (isPhoto(locale)) return loadImage(locale);
  const location = HEIST_LOCATIONS.find(entry => entry.id === locale);
  return !!location && (await Promise.all([loadImage("cast"), loadImage(location.artwork)])).every(Boolean);
}

export function warmHeistVault() {
  if (typeof Image !== "undefined") void loadImage("vault");
}

// The fixed illustration pack is independent of the question order.
// Live play requests individual photographs only after answer lock.
export async function loadHeistPhotos(ids: readonly string[]): Promise<boolean> {
  if (typeof Image === "undefined") return false;
  const queue = [...new Set(ids.filter(isPhoto))].sort();
  for (let i=0; i<queue.length; i+=3) {
    const loaded = await Promise.all(queue.slice(i,i+3).map(loadImage));
    if (!loaded.every(Boolean)) return false;
  }
  return true;
}

export function loadHeistArt(retry = false): Promise<boolean> {
  if (pending) return pending;
  if (status === "ready" || (status === "failed" && !retry)) return Promise.resolve(status === "ready");
  if (typeof Image === "undefined") return Promise.resolve(false);
  status = "loading";
  pending = Promise.all(heistArtworkManifest().map(loadImage)).then((results) => {
    status = results.every(Boolean) ? "ready" : "failed";
    pending = undefined;
    return status === "ready";
  });
  return pending;
}

export function paintVault(c: Pen, w: number, h: number): boolean {
  const vault = library.get("vault");
  if (!vault) return false;
  c.drawImage(vault, 0, 0, w, h);
  return true;
}

const VEHICLE: Record<MemoryHeistCarColorId, number> = {
  crimson: 0, cobalt: 1, emerald: 2, gold: 3, silver: 4, orange: 5,
};
const EXHIBIT: Record<MemoryHeistPropKind, number> = {
  briefcase: 0, painting: 1, vase: 2, lantern: 3, crown: 4, safe: 5,
  telescope: 6, statue: 7, blueprint: 8, clock: 9, chalice: 10, camera: 11,
};

function polygon(c: Pen, points: readonly (readonly [number, number])[]): void {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const point of points.slice(1)) c.lineTo(...point);
  c.closePath();
}

function circle(c: Pen, x: number, y: number, radius: number): void {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
}

function ellipse(c: Pen, x: number, y: number, rx: number, ry: number): void {
  c.save();
  c.transform(rx, 0, 0, ry, x, y);
  circle(c, 0, 0, 1);
  c.restore();
}

function panel(c: Pen, x: number, y: number, w: number, h: number, radius = 0): void {
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
}

function lamp(c: Pen, x: number, y: number, r: number): void {
  c.fillStyle = "#ffc96936";
  circle(c, x, y, r);
  c.fill();
  c.fillStyle = "#ffe1a5";
  circle(c, x, y, r * 0.22);
  c.fill();
}

const CROPS: Partial<Record<MemoryHeistLocaleId, readonly [number, number, number, number]>> = {
  "night-market": [55, 100, 1060, 750],
  "museum-archive": [0, 58, 1080, 770],
  "lighthouse-quay": [570, 110, 1030, 760],
  "platform-nine": [440, 95, 1160, 800],
  "observatory-terrace": [6, 45, 1270, 855],
};

function paintSetting(c: Pen, locale: MemoryHeistLocaleId, images: ImageLibrary): void {
  const location = HEIST_LOCATIONS.find((entry) => entry.id === locale) ?? HEIST_LOCATIONS[0];
  const background = images.get(location.artwork);
  if (background) {
    const crop = CROPS[locale];
    if (crop) c.drawImage(background, ...crop, 0, 0, W, H);
    else c.drawImage(background, 0, 0, W, H);
  } else {
    c.fillStyle = location.skyBottom;
    c.fillRect(0, 0, W, H * 0.67);
    c.fillStyle = location.floorColor;
    c.fillRect(0, H * 0.67, W, H * 0.33);
    for (const landmark of location.landmarks) {
      c.fillStyle = location.trimColor;
      c.fillRect(landmark.x * W, landmark.y * H, landmark.w * W, landmark.h * H);
    }
    c.strokeStyle = "#395264";
    for (let x = -256; x < W + 256; x += 128) {
      c.beginPath();
      c.moveTo((x + W * 0.5) * 0.5, H * 0.67);
      c.lineTo(x, H);
      c.stroke();
    }
  }

  // Each borrowed background forms a new location with its own foreground architecture.
  if (locale === "night-market") {
    c.fillStyle = "#092e31";
    polygon(c, [[0, 24], [W, 24], [W, 120], [0, 142]]);
    c.fill();
    for (let x = 0; x < W; x += 104) {
      c.fillStyle = x % 208 === 0 ? "#1a5350" : "#a87c47";
      polygon(c, [[x, 27], [x + 41, 27], [x + 67, 126], [x + 18, 129]]);
      c.fill();
      lamp(c, x + 55, 161, 27);
    }
  } else if (locale === "museum-archive") {
    c.fillStyle = "#1f1820db";
    for (const x of [0, 963]) c.fillRect(x, 68, 317, 387);
    c.strokeStyle = "#a17549";
    c.lineWidth = 3;
    for (const x of [0, 963]) {
      for (let shelf = 156; shelf <= 404; shelf += 63) {
        c.strokeRect(x + 8, shelf, 300, 48);
        for (let rack = 22; rack < 295; rack += 42) c.strokeRect(x + rack, shelf + 11, 22, 23);
      }
    }
  } else if (locale === "lighthouse-quay") {
    c.fillStyle = "#fde9b333";
    polygon(c, [[1063, 145], [W, 117], [W, 183], [1063, 159]]);
    c.fill();
    c.fillStyle = "#2b3840";
    c.fillRect(0, 431, W, 26);
    c.fillStyle = "#bec7a6";
    c.fillRect(0, 431, W, 4);
    for (let x = 32; x < W; x += 129) {
      c.fillStyle = "#334652";
      c.fillRect(x, 402, 16, 49);
      lamp(c, x + 8, 405, 15);
    }
  } else if (locale === "platform-nine") {
    c.strokeStyle = "#d2a254";
    c.lineWidth = 4;
    c.strokeRect(170, 103, 940, 303);
    c.fillStyle = "#081b26df";
    c.fillRect(0, 475, W, 44);
    for (let x = 0; x < W; x += 33) {
      c.fillStyle = "#bca069";
      c.fillRect(x, 501, 17, 4);
    }
  } else if (locale === "observatory-terrace") {
    c.fillStyle = "#142d37e0";
    c.strokeStyle = "#b39366";
    c.lineWidth = 7;
    c.beginPath();
    c.arc(632, 396, 305, Math.PI, 2 * Math.PI);
    c.fill();
    c.stroke();
    for (const r of [200, 96]) {
      c.beginPath();
      c.arc(632, 396, r, Math.PI, 2 * Math.PI);
      c.stroke();
    }
    c.fillStyle = "#1b3039";
    c.fillRect(0, 425, W, 29);
    c.fillStyle = "#bd9261";
    c.fillRect(0, 425, W, 4);
  }

  c.fillStyle = "#03102038";
  c.fillRect(0, 0, W, H);
}

function drawClock(c: Pen, hour: number, minute: number): void {
  const x = HEIST_CLOCK.x * W;
  const y = HEIST_CLOCK.y * H;
  const r = HEIST_CLOCK.radius;
  c.fillStyle = "#0b1723";
  polygon(c, Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8 + 1 / 16) * Math.PI * 2;
    return [x + Math.cos(angle) * 53, y + Math.sin(angle) * 53] as const;
  }));
  c.fill();
  c.strokeStyle = BRASS;
  c.lineWidth = 4;
  c.stroke();
  c.fillStyle = TEAL;
  circle(c, x, y, r);
  c.fill();
  c.strokeStyle = "#e8d5aa";
  c.lineWidth = 2;
  c.stroke();
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    c.lineWidth = i % 3 === 0 ? 4 : 2;
    c.beginPath();
    c.moveTo(x + Math.cos(angle) * 39, y + Math.sin(angle) * 39);
    c.lineTo(x + Math.cos(angle) * 32, y + Math.sin(angle) * 32);
    c.stroke();
  }
  for (const [angle, length, thickness] of [
    [(hour + minute / 60) * Math.PI / 6 - Math.PI / 2, 22, 6],
    [minute * Math.PI / 30 - Math.PI / 2, 32, 4],
  ]) {
    c.strokeStyle = thickness === 4 ? "#f6fcfc" : "#ffcf77";
    c.lineWidth = thickness;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    c.stroke();
  }
  c.fillStyle = BRASS;
  circle(c, x, y, 4);
  c.fill();
}

function drawFallbackObject(c: Pen, kind: MemoryHeistPropKind, accent: string): void {
  c.fillStyle = accent;
  c.strokeStyle = accent;
  c.lineWidth = 4;
  switch (kind) {
    case "crown":
      polygon(c, [[-26, -18], [-13, -6], [0, -26], [13, -6], [26, -18], [20, 14], [-20, 14]]);
      c.fill();
      break;
    case "vase":
    case "chalice":
      ellipse(c, 0, kind === "vase" ? 4 : -13, kind === "vase" ? 19 : 23, 17);
      c.fill();
      c.fillRect(-5, -27, 10, 47);
      c.fillRect(-14, 17, 28, 4);
      break;
    case "telescope":
      polygon(c, [[-28, 8], [-31, -1], [22, -25], [30, -10], [-22, 16]]);
      c.fill();
      c.fillRect(-2, 3, 5, 24);
      break;
    case "statue":
      circle(c, 0, -15, 12);
      c.fill();
      ellipse(c, 0, 12, 23, 12);
      c.fill();
      break;
    case "clock":
      circle(c, 0, -3, 21);
      c.fill();
      c.fillStyle = INK;
      c.fillRect(-2, -18, 4, 16);
      c.fillRect(0, -5, 13, 4);
      break;
    case "lantern":
      panel(c, -15, -21, 30, 44, 7);
      c.fill();
      c.strokeRect(-7, -29, 14, 12);
      break;
    default:
      panel(c, -29, -17, 58, 36, 5);
      c.fill();
      c.fillStyle = INK;
      if (kind === "briefcase") {
        c.strokeRect(-9, -25, 18, 12);
        c.fillRect(-29, -2, 58, 4);
      } else if (kind === "camera" || kind === "safe") {
        circle(c, 0, 0, 12);
        c.fill();
      } else {
        c.strokeStyle = INK;
        c.strokeRect(-22, -10, 44, 22);
      }
  }
}

function drawProp(c: Pen, prop: MemoryHeistSceneProp, atlas?: HTMLImageElement): void {
  const x = prop.x * W;
  const y = prop.y * H;
  const s = prop.scale;
  c.save();
  c.transform(s, 0, 0, s, x, y);
  c.strokeStyle = BRASS;
  c.lineWidth = 2;
  const style = prop.displayStyle ?? "arch";
  c.fillStyle = style === "crate" ? "#482b20" : "#071727ee";
  if (style === "stand") {
    panel(c, -44, -39, 88, 79, 8);
    c.fill();
    c.fillStyle = "#bda071";
    c.fillRect(-45, 30, 90, 9);
    c.fillRect(-17, 39, 34, 4);
  } else if (style === "crate") {
    polygon(c, [[-49, 4], [-44, -15], [42, -15], [49, 4], [43, 39], [-43, 39]]);
    c.fill();
    c.stroke();
    c.fillStyle = "#805a38";
    c.fillRect(-44, 18, 88, 4);
    c.fillRect(-43, 28, 86, 4);
  } else {
    panel(c, -44, -42, 88, 82, style === "arch" ? 25 : 2);
    c.fill();
    c.stroke();
    if (style === "frame") c.strokeRect(-39, -37, 78, 72);
  }
  if (atlas) {
    const i = EXHIBIT[prop.kind];
    c.drawImage(atlas, (i % 4) * 132, 1072 + Math.floor(i / 4) * 132, 132, 132, -39, -40, 78, 78);
  } else {
    drawFallbackObject(c, prop.kind, prop.accentHex);
  }
  c.restore();
}

function drawHat(c: Pen, style: MemoryHeistHatStyle, color: string): void {
  if (style === "none") return;
  c.fillStyle = color;
  c.strokeStyle = "#111824";
  c.lineWidth = 2;
  if (style === "beanie") {
    panel(c, -18, -15, 36, 22, 10);
    c.fill();
    c.stroke();
    circle(c, 0, -17, 5);
    c.fill();
  } else if (style === "cap") {
    panel(c, -18, -13, 32, 19, 8);
    c.fill();
    c.stroke();
    polygon(c, [[-4, 2], [28, 2], [25, 10], [-5, 8]]);
    c.fill();
    c.stroke();
  } else {
    panel(c, -15, style === "tophat" ? -23 : -14, 30, style === "tophat" ? 29 : 20, style === "tophat" ? 3 : 7);
    c.fill();
    c.stroke();
    panel(c, -24, 3, 48, 7, 3);
    c.fill();
    c.stroke();
  }
}

function drawPerson(c: Pen, person: MemoryHeistScenePerson, atlas?: HTMLImageElement): void {
  const x = person.x * W;
  const foot = person.y * H;
  const height = person.scale * HEIST_PERSON_HEIGHT;
  c.fillStyle = "#020911ad";
  ellipse(c, x, foot - 1, 31, 6);
  c.fill();
  c.save();
  c.transform(person.scale * person.facing, 0, 0, person.scale, x, foot - height);
  if (atlas) {
    const i = person.artworkIndex ?? 0;
    c.shadowColor = "#001427";
    c.shadowBlur = 8;
    c.drawImage(atlas, (i % 6) * 160, 0, 160, 320, -35, 0, 70, HEIST_PERSON_HEIGHT);
    c.shadowBlur = 0;
  } else {
    c.fillStyle = "#f0be9a";
    circle(c, 0, 13, 11);
    c.fill();
    c.fillStyle = person.coatColor;
    polygon(c, [[-16, 34], [13, 32], [25, 96], [12, 111], [-25, 98]]);
    c.fill();
    c.fillStyle = "#8298ab";
    c.fillRect(-15, 101, 8, 32);
    c.fillRect(6, 101, 8, 32);
  }
  drawHat(c, person.hat, person.hatColor);
  if (person.carrying === "bag") {
    c.fillStyle = "#bc7e45";
    c.strokeStyle = "#ffe2a9";
    c.strokeRect(26, 72, 14, 9);
    panel(c, 17, 80, 34, 22, 3);
    c.fill();
    c.stroke();
  } else if (person.carrying === "umbrella") {
    c.strokeStyle = "#b4e7e6";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(44, 106);
    c.lineTo(36, 51);
    c.arc(30, 52, 6, 0, Math.PI, true);
    c.stroke();
    c.fillStyle = "#82c7ca";
    polygon(c, [[38, 63], [49, 93], [42, 108], [37, 91]]);
    c.fill();
  }
  c.fillStyle = "#e0d6b4";
  polygon(c, [[32, 125], [51, 130], [32, 135]]);
  c.fill();
  c.restore();
}

function drawEmblem(c: Pen, id: number): void {
  c.fillStyle = "#0b1725";
  circle(c, 0, 0, 15);
  c.fill();
  c.fillStyle = "#fff6db";
  if (id === 0) {
    circle(c, 0, 0, 7);
    c.fill();
  } else if (id === 1 || id === 3) {
    polygon(c, id === 1 ? [[0, -9], [8, 6], [-8, 6]] : [[0, -9], [8, 0], [0, 9], [-8, 0]]);
    c.fill();
  } else if (id === 2) {
    c.fillRect(-7, -7, 14, 14);
  } else if (id === 4) {
    c.fillRect(-7, -2, 14, 4);
    c.fillRect(-2, -7, 4, 14);
  } else {
    for (const x of [-7, -2, 3]) c.fillRect(x, -7, 3, 14);
  }
}

function drawCar(c: Pen, car: MemoryHeistSceneCar, atlas?: HTMLImageElement): void {
  const x = car.x * W;
  const y = car.y * H;
  const id = VEHICLE[car.colorId];
  c.save();
  c.transform(car.scale * car.facing, 0, 0, car.scale, x, y);
  c.fillStyle = "#020911bb";
  ellipse(c, 0, 37, 113, 11);
  c.fill();
  if (car.headlightsOn) {
    c.fillStyle = "#fff6c66b";
    polygon(c, [[89, -7], [123, -19], [123, 23], [89, 8]]);
    c.fill();
  }
  if (atlas) {
    c.drawImage(atlas, (id % 2) * 384, 640 + Math.floor(id / 2) * 144, 384, 144,
      -HEIST_CAR_WIDTH / 2, -HEIST_CAR_HEIGHT / 2, HEIST_CAR_WIDTH, HEIST_CAR_HEIGHT);
  } else {
    c.fillStyle = car.colorHex;
    polygon(c, [[-117, 2], [-70, -15], [-35, -30], [51, -30], [86, -13], [116, -7], [116, 22], [-117, 22]]);
    c.fill();
    c.fillStyle = "#d2ebed";
    polygon(c, [[-53, -15], [-31, -28], [46, -28], [66, -15]]);
    c.fill();
    c.fillStyle = "#091119";
    for (const wheel of [-75, 68]) {
      circle(c, wheel, 21, 15);
      c.fill();
    }
  }
  if (car.headlightsOn) lamp(c, 104, 1, 22);
  c.transform(car.facing, 0, 0, 1, 0, 4);
  drawEmblem(c, id);
  c.restore();
}

function drawDiamond(c: Pen, diamond: MemoryHeistScenePublic["diamond"]): void {
  const x = diamond.x * W;
  const y = diamond.y * H;
  const r = diamond.size;
  c.fillStyle = "#47bdea2e";
  circle(c, x, y, r * 1.5);
  c.fill();
  c.fillStyle = HEIST_COLORS.sky;
  c.strokeStyle = "#e0f7ff";
  c.lineWidth = 2;
  polygon(c, [[x - r, y - r * 0.25], [x - r * 0.57, y - r * 0.77], [x + r * 0.57, y - r * 0.77],
    [x + r, y - r * 0.25], [x, y + r]]);
  c.fill();
  c.stroke();
  c.fillStyle = "#def6ff";
  polygon(c, [[x - r * 0.54, y - r * 0.7], [x + r * 0.48, y - r * 0.38], [x - r * 0.05, y + r * 0.69]]);
  c.fill();
}

function drawEvidence(c: Pen, scene: MemoryHeistScenePublic, reveal: MemoryHeistRoundReveal): void {
  if (reveal.highlightCarId) {
    const car = scene.cars.find((car) => car.id === reveal.highlightCarId);
    if (car) {
      const wide = HEIST_CAR_WIDTH * car.scale + 14;
      panel(c, car.x * W - wide / 2, car.y * H - 47, wide, 94, 20);
      c.strokeStyle = "#ffdf91";
      c.lineWidth = 4;
      c.stroke();
    }
  }
  for (const evidence of reveal.evidence ?? []) {
    if (evidence.variant && evidence.variant !== scene.variant) continue;
    const x = evidence.x * W;
    const y = evidence.y * H;
    circle(c, x, y, evidence.radiusPx);
    c.strokeStyle = "#06141c";
    c.lineWidth = 9;
    c.stroke();
    c.strokeStyle = "#ffdf91";
    c.lineWidth = 4;
    c.stroke();
  }
}

export function drawHeistScene(
  c: Pen,
  scene: MemoryHeistScenePublic,
  reveal: MemoryHeistRoundReveal | null,
  images: ImageLibrary,
): void {
  c.save();
  if (isPhoto(scene.locale)) {
    c.fillStyle = INK;
    c.fillRect(0,0,W,H);
    const photo = images.get(scene.locale);
    if (photo) {
      c.drawImage(photo,100,0,1080,H);
      if (reveal) drawEvidence(c,scene,reveal);
    }
    c.restore();
    return;
  }
  paintSetting(c, scene.locale, images);
  drawClock(c, scene.clockHour, scene.clockMinute);
  const atlas = images.get("cast");
  for (const prop of scene.props) drawProp(c, prop, atlas);
  for (const person of [...scene.people].sort((a, b) => a.y - b.y)) drawPerson(c, person, atlas);
  for (const car of scene.cars) drawCar(c, car, atlas);
  drawDiamond(c, scene.diamond);
  if (reveal) drawEvidence(c, scene, reveal);
  c.restore();
}

const fallbackLibrary: ImageLibrary = new Map();

export class HeistIllustration {
  private round = -1;
  private roundLibrary = fallbackLibrary;

  reset(): void {
    this.round = -1;
    this.roundLibrary = fallbackLibrary;
  }

  paintBlueprint(c: Pen, locale: MemoryHeistLocaleId, round: number, w: number, h: number): boolean {
    const location = HEIST_LOCATIONS.find((entry) => entry.id === locale);
    const blueprintLibrary = this.round === round ? this.roundLibrary : status === "ready" ? library : fallbackLibrary;
    if (!location || !blueprintLibrary.has(location.artwork)) return false;
    paintSetting(c, locale, blueprintLibrary);
    c.fillStyle = "#053052a6";
    c.fillRect(0, 0, w, h);
    return true;
  }

  paint(c: Pen, scene: MemoryHeistScenePublic, reveal: MemoryHeistRoundReveal | null): void {
    if (scene.roundIndex !== this.round) {
      this.round = scene.roundIndex;
      const location = HEIST_LOCATIONS.find(entry => entry.id === scene.locale);
      this.roundLibrary = location && library.has(location.artwork) && library.has("cast") ? library : fallbackLibrary;
    }
    drawHeistScene(c, scene, reveal, isPhoto(scene.locale) ? library : this.roundLibrary);
  }
}

import { ARENA_HEIGHT as H, ARENA_WIDTH as W, ARENA_X as X, ARENA_Y as Y, CELL_SIZE as S } from "./constants";

type Pen = CanvasRenderingContext2D;
export type Point = { x: number; y: number };
type Pose = Point & { angle: number };
export const TAU = 2 * Math.PI;

export function face(c: Pen, color: string | CanvasGradient, ...vertices: number[]) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(vertices[0], vertices[1]);
  for (let i = 2; i < vertices.length; i += 2) c.lineTo(vertices[i], vertices[i + 1]);
  c.closePath();
  c.fill();
}

function line(c: Pen, color: string, width: number, ...vertices: number[]) {
  c.beginPath();
  c.moveTo(vertices[0], vertices[1]);
  for (let i = 2; i < vertices.length; i += 2) c.lineTo(vertices[i], vertices[i + 1]);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}

function gradient(c: Pen, x: number, y: number, right: number, bottom: number, colors: string[]) {
  const paint = c.createLinearGradient?.(x, y, right, bottom);
  if (!paint) return colors[Math.floor(colors.length / 2)];
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

export function glow(c: Pen, x: number, y: number, radius: number, color: string, intensity = "78") {
  const paint = c.createRadialGradient?.(x, y, 0, x, y, radius);
  if (!paint) return;
  paint.addColorStop(0, color + intensity);
  paint.addColorStop(1, color + "00");
  c.fillStyle = paint;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const grain = (n: number) => ((Math.imul(n ^ 15731, 196911) >>> 13) % 997) / 997;

function rune(c: Pen, x: number, y: number, kind: number, color: string) {
  if (kind === 0) line(c, color, 0.8, x - 4, y, x, y - 5, x + 4, y, x, y + 5, x - 4, y);
  if (kind === 1) line(c, color, 0.8, x - 4, y + 4, x - 2, y - 4, x + 3, y - 4, x + 3, y + 1, x, y + 1);
  if (kind === 2) line(c, color, 0.8, x - 5, y - 3, x, y + 4, x + 5, y - 3, x, y - 1, x - 5, y - 3);
}

export function drawTemple(c: Pen, art?: CanvasImageSource) {
  c.fillStyle = "#061412";
  c.fillRect(0, 0, 1280, 720);
  if (art) c.drawImage(art, 0, 0, 1280, 720);
  c.fillStyle = "#0615156b";
  c.fillRect(0, 0, 1280, 720);
  // The raised, brass-pinned rim casts onto the masonry outside the playfield.
  c.fillStyle = "#010808c9";
  c.fillRect(X - 15, Y - 9, W + 30, H + 26);
  face(c, "#060b0c", X - 11, Y + H, X + W + 11, Y + H, X + W + 7, Y + H + 12, X - 7, Y + H + 12);
  face(c, gradient(c, X, Y - 11, X, Y + 4, ["#344742", "#182925", "#07120f"]),
    X - 11, Y - 11, X + W + 11, Y - 11, X + W, Y + 1, X, Y + 1);
  face(c, "#1a2927", X - 11, Y - 11, X, Y, X, Y + H, X - 11, Y + H + 9);
  face(c, "#263734", X + W + 11, Y - 11, X + W + 11, Y + H + 9, X + W, Y + H, X + W, Y);
  face(c, "#324843", X - 11, Y + H + 9, X, Y + H, X + W, Y + H, X + W + 11, Y + H + 9);
  c.fillStyle = "#080e10";
  c.fillRect(X, Y, W, H);

  for (let y = 0; y < H; y += S) {
    for (let x = 0; x < W; x += S) {
      const id = x / S + (y / S) * 32;
      const noise = grain(id);
      const light = Math.round(15 + 8 * noise + 3 * Math.cos((x - W / 2) / 190));
      const left = X + x;
      const top = Y + y;
      c.fillStyle = `rgb(${light - 2}, ${light + 8}, ${light + 7})`;
      c.fillRect(left + 1, top + 1, S - 2, S - 2);
      line(c, "#55797044", 0.7, left + 2, top + S - 2, left + 2, top + 2, left + S - 2, top + 2);
      line(c, "#0309088c", 0.8, left + S - 2, top + 4, left + S - 2, top + S - 2, left + 4, top + S - 2);
      if (noise > 0.91) {
        line(c, "#7a9b7821", 0.8, left + 3, top + 2, left + 7, top + 8, left + 7, top + 12, left + 12, top + 19);
      }
      if ((x / S + y / S * 3) % 11 === 0) {
        glow(c, left + S / 2, top + S / 2, 15, "#11c47d", "20");
        rune(c, left + S / 2, top + S / 2 + 1, id % 3, "#031610");
        rune(c, left + S / 2, top + S / 2, id % 3, "#4fba9280");
      }
    }
  }

  c.lineWidth = 1;
  c.strokeStyle = "#000a0a";
  c.strokeRect(X - 2.5, Y - 2.5, W + 5, H + 5);
  c.strokeStyle = "#168057";
  c.strokeRect(X - 1.5, Y - 1.5, W + 3, H + 3);
  c.strokeStyle = "#ad8346";
  c.strokeRect(X - 8.5, Y - 8.5, W + 17, H + 17);
  for (let x = X + S; x < X + W; x += S) {
    const lit = (x - X) % (S * 4) === 0;
    c.fillStyle = lit ? "#acdeb3" : "#365749";
    c.fillRect(x - (lit ? 3 : 1), Y - 6, lit ? 6 : 2, 2);
    c.fillRect(x - (lit ? 3 : 1), Y + H + 4, lit ? 6 : 2, 2);
  }
  for (const x of [X - 7, X + W + 7]) {
    for (let y = Y + S; y < Y + H; y += S) {
      c.fillStyle = (y - Y) % (S * 4) === 0 ? "#84b99e" : "#365749";
      c.fillRect(x - 1, y - 2, 2, 4);
    }
    for (const y of [Y - 7, Y + H + 7]) {
      face(c, "#231c11", x - 7, y, x, y - 7, x + 7, y, x, y + 7);
      face(c, "#ba9156", x - 6, y, x, y - 6, x + 6, y, x, y + 5);
      face(c, "#385c47", x - 4, y, x, y - 4, x + 4, y, x, y + 3);
      face(c, "#99efbd", x - 2, y, x, y - 2, x + 2, y, x, y + 2);
    }
  }
}

export function apple(c: Pen, x: number, y: number, bonus: boolean, scale = 1, lift = 0) {
  glow(c, x + 1, y + 6, 19 * scale, "#000906", "ed");
  glow(c, x, y - lift, (bonus ? 31 : 24) * scale, bonus ? "#ffc45e" : "#fa442d", "53");
  c.save();
  c.transform(scale, 0, 0, scale, x, y - lift);
  const base = gradient(c, -7, -10, 9, 13, bonus
    ? ["#ffedac", "#e9a440", "#a05b13", "#f4b44d"]
    : ["#ffaaaa", "#e74939", "#a70825", "#5e0a1a"]);
  face(c, bonus ? "#f7d78c" : "#ff8f6e", -13, -6, -8, -11, -3, -12, 0, -9, 6, -12, 11, -9, 14, -3, 12, 6, 7, 12, 2, 14, -1, 12, -6, 14, -12, 7, -15, 0);
  face(c, base, -12, -5, -7, -10, -3, -10, 0, -8, 6, -11, 10, -8, 12, -3, 11, 6, 6, 11, 2, 12, -1, 11, -6, 12, -11, 6, -13, 0);
  face(c, bonus ? "#fbe097" : "#ff7c65", -12, -5, -7, -10, 0, -8, -2, -4, -8, 1, -13, 0);
  face(c, bonus ? "#ac601b" : "#9c1030", 0, -8, 6, -11, 10, -8, 6, -4, -2, -4);
  face(c, bonus ? "#cf8125" : "#a90d26", 6, -4, 12, -3, 11, 6, 6, 11, 2, 12, 3, 5);
  face(c, bonus ? "#ffce62" : "#f23939", -2, -4, 6, -4, 3, 5, -1, 11, -5, 6, -8, 1);
  face(c, "#fff4cb", -10, -5, -7, -8, -4, -8, -8, -3);
  line(c, bonus ? "#fec75f" : "#f39c52", 0.8, 2, 12, 6, 11, 11, 6);
  line(c, "#924b2d", 2, 0, -7, 1, -13, 3, -16);
  line(c, "#f3b77b", 0.8, 0, -8, 1, -13, 3, -16);
  face(c, "#116649", 1, -10, 4, -16, 14, -18, 11, -12);
  face(c, bonus ? "#c2ed73" : "#76d66b", 1, -10, 4, -16, 14, -18, 9, -13);
  line(c, "#d0f9a8", 0.7, 3, -12, 8, -14, 12, -17);
  if (bonus) face(c, "#fff7de", -1, -5, 1, -1, 6, 0, 1, 1, -1, 6, -2, 1, -7, 0, -2, -1);
  c.restore();
}

function unit(x: number, y: number) {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

function tangents(points: Point[]) {
  return points.map((point, i) => {
    const before = points[i - 1] ?? point;
    const after = points[i + 1] ?? point;
    const incoming = unit(point.x - before.x, point.y - before.y);
    const outgoing = unit(after.x - point.x, after.y - point.y);
    return unit(incoming.x + outgoing.x, incoming.y + outgoing.y);
  });
}

// Interpolate through tile centers. The same tangent enters and leaves each junction.
function sample(points: Point[], turns: Point[], position: number): Pose {
  const index = Math.min(Math.floor(position), points.length - 2);
  const t = position - index;
  const before = points[index];
  const after = points[index + 1];
  const distance = Math.hypot(after.x - before.x, after.y - before.y);
  const handle = distance * 0.27;
  const fromX = before.x + turns[index].x * handle;
  const fromY = before.y + turns[index].y * handle;
  const toX = after.x - turns[index + 1].x * handle;
  const toY = after.y - turns[index + 1].y * handle;
  const inverse = 1 - t;
  const a = inverse ** 3;
  const b = 3 * inverse * inverse * t;
  const d = t ** 3;
  const e = 3 * inverse * t * t;
  return {
    x: a * before.x + b * fromX + e * toX + d * after.x,
    y: a * before.y + b * fromY + e * toY + d * after.y,
    angle: Math.atan2(
      inverse ** 2 * (before.y - fromY) + 2 * inverse * t * (fromY - toY) + t ** 2 * (toY - after.y),
      inverse ** 2 * (before.x - fromX) + 2 * inverse * t * (fromX - toX) + t ** 2 * (toX - after.x),
    ),
  };
}

function armor(c: Pen, bright: boolean) {
  face(c, "#073323", -9, -9, -4, -12, 6, -10, 11, -4, 11, 4, 6, 10, -4, 12, -9, 9);
  face(c, bright ? "#fff0ad" : "#c89854", -9, -9, -5, -11, 6, -9, 11, -4, 11, 4, 6, 9, -5, 11, -9, 8, -2, 5, 4, 1, 4, -2, -2, -6);
  face(c, "#8d5429", -9, 8, -2, 5, 4, 1, 11, 4, 6, 9, -5, 11);
  face(c, bright ? "#39b875" : "#26805d", -10, -7, -4, -8, 4, -4, 6, 0, 2, 4, -3, 7, -10, 7, -7, 0);
  face(c, bright ? "#a1fbc4" : "#64d1a3", -10, -7, -4, -8, 4, -4, 6, 0, 1, -2, -5, -4);
  face(c, "#12583e", -10, 7, -3, 7, 2, 4, 6, 0, -2, 2, -7, 0);
  line(c, "#fff2a4", 0.75, -8, -9, -4, -10, 4, -8, 8, -6);
}

function head(c: Pen, tick: number, reduced: boolean) {
  const tongue = tick % 97;
  if (!reduced && tongue < 16) {
    const reach = 18 + Math.sin(tongue / 16 * Math.PI) * 13;
    face(c, "#df6242", 14, -1, reach - 4, -1.5, reach, -4, reach - 2, 0, reach, 4, reach - 4, 1.5, 14, 1);
    line(c, "#ffb08b", 0.7, 15, -0.8, reach - 4, -0.9, reach, -4);
  }
  const profile = [-18, -10, -13, -15, -4, -16, 7, -13, 17, -8, 20, -3, 20, 3, 17, 8, 7, 13, -4, 16, -13, 15, -18, 10, -13, 0];
  c.save();
  c.transform(1, 0, 0, 1, 2, 3);
  face(c, "#010e0dee", ...profile);
  c.restore();
  face(c, gradient(c, 0, -16, 0, 16, ["#b3f8a8", "#1f9c6e", "#1d6653", "#0d302a"]), ...profile);
  face(c, gradient(c, -7, -13, 13, 10, ["#51bc7b", "#288861", "#0c4939"]),
    -14, -9, -8, -13, 2, -12, 15, -7, 18, -3, 18, 3, 14, 7, 2, 11, -8, 13, -14, 9, -10, 0);
  face(c, "#041f17", -10, -2, -3, -5, 5, -4, 14, -3, 19, 0, 14, 3, 5, 4, -3, 5, -10, 2);
  face(c, "#259765", -10, 0, -3, -4, 6, -2, 14, -3, 19, 0, 14, 3, 6, 2, -3, 4);
  face(c, "#70d491", -10, 0, -3, -4, 6, -2, 14, -3, 19, 0, 5, 0, -3, 2);
  for (const sign of [-1, 1]) {
    c.save();
    c.transform(1, 0, 0, sign, 0, 0);
    face(c, gradient(c, -14, -15, 4, -8, ["#815021", "#ffdc87", "#9c652b"]),
      -15, -10, -12, -14, -4, -15, 3, -12, -5, -10, -10, -11, -13, -6);
    line(c, "#fff0b1", 0.75, -13, -11, -11, -13, -4, -14, 1, -12);
    face(c, "#143e31", -6, -10, 4, -10, 14, -6, 11, -4, 3, -5, -4, -6);
    face(c, "#0b1a13", -5, -9, 3, -9, 13, -6, 11, -5, 4, -5, -3, -6);
    const eyelid = reduced || tick % 137 > 7 ? 1 : Math.max(0.13, Math.abs(tick % 137 - 3.5) / 3.5);
    if (eyelid > 0.45) glow(c, 5, -7, 7, "#ffc05c", "62");
    c.save();
    c.transform(1, 0, 0, eyelid, 0, -7 * (1 - eyelid));
    face(c, "#ffce68", -4, -8.6, 3, -8.7, 11, -6.3, 5, -5.4, -2, -6.2);
    face(c, "#fff3b5", 0, -7.8, 4, -8.4, 9, -6.6, 4, -6);
    face(c, "#371905", 4, -8.4, 5.1, -7.4, 4.8, -6.1, 3.5, -6.6);
    c.restore();
    face(c, "#b9debd", 15, -7, 19, -5, 16, -4.3);
    line(c, "#104a3a", 0.9, 13, -2, 15, -1.5);
    c.restore();
  }
  face(c, "#a77a3b", -9, 0, -5, -3, -0.5, 0, -5, 3);
  face(c, "#e5c776", -7, 0, -5, -2, -2, 0, -5, 1.3);
}

type BodySample = Pose & { width: number };

function band(c: Pen, samples: BodySample[], left: number, right: number, color: string, shadow = 0) {
  const vertices: number[] = [];
  for (const sample of samples) {
    vertices.push(sample.x - Math.sin(sample.angle) * sample.width * left, sample.y + Math.cos(sample.angle) * sample.width * left + shadow);
  }
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    vertices.push(sample.x - Math.sin(sample.angle) * sample.width * right, sample.y + Math.cos(sample.angle) * sample.width * right + shadow);
  }
  face(c, color, ...vertices);
}

export function drawSerpent(
  c: Pen, points: Point[], start: number, end: number,
  tick: number, reduced: boolean, pickupAge: number, pickupGold: boolean,
  sprites?: { plate: CanvasImageSource; lit: CanvasImageSource }, size = 1, turnBlend = 1,
) {
  if (points.length < 2 || start >= end) return;
  const turns = tangents(points);
  if (turnBlend < 1 && points.length > 2) {
    const retreat = unit(points[2].x - points[1].x, points[2].y - points[1].y);
    turns[1] = unit(
      retreat.x + (turns[1].x - retreat.x) * turnBlend,
      retreat.y + (turns[1].y - retreat.y) * turnBlend,
    );
  }
  const span = end - start;
  const count = Math.max(2, Math.ceil(span * 7));
  const radius = (distance: number) => 10.8 * Math.sqrt(Math.min(1, Math.max(0.015, (span - distance) / 1.35))) * size;
  const samples: BodySample[] = [];
  for (let i = 0; i <= count; i++) {
    const distance = span * i / count;
    samples.push({ ...sample(points, turns, start + distance), width: radius(distance) });
  }
  band(c, samples, -1.15, 1.15, "#020b0be3", 3.4 * size);
  band(c, samples, -1.06, 1.06, "#082b23");
  band(c, samples, -0.98, 0.95, "#156042");
  band(c, samples, -0.75, 0.28, "#339a6d");
  band(c, samples, -0.61, -0.39, "#70c28f");

  const wave = pickupAge * 0.18;
  for (let i = Math.floor(span / 0.39); i >= 1; i--) {
    const distance = i * 0.39;
    const pose = sample(points, turns, start + distance);
    const envelope = radius(distance) / 10.8;
    if (envelope < size * 0.18) continue;
    const bright = !reduced && pickupAge >= 0 && pickupAge < 56 && Math.abs(wave - distance) < 0.95;
    if (bright) glow(c, pose.x, pose.y, 23 * size, pickupGold ? "#facd68" : "#7effae", "42");
    const dx = Math.cos(pose.angle);
    const dy = Math.sin(pose.angle);
    c.save();
    c.transform(dx * envelope, dy * envelope, -dy * envelope, dx * envelope, pose.x, pose.y);
    if (sprites) c.drawImage(bright ? sprites.lit : sprites.plate, -12, -13, 24, 26);
    else armor(c, bright);
    c.restore();
  }
  const front = samples[0];
  const dx = Math.cos(front.angle) * size;
  const dy = Math.sin(front.angle) * size;
  c.save();
  c.transform(dx, dy, -dy, dx, front.x, front.y);
  head(c, tick, reduced);
  c.restore();
}

export function armorSprites(document: Document) {
  function bake(bright: boolean) {
    const canvas = document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 52;
    const pen = canvas.getContext("2d");
    if (!pen) return;
    pen.setTransform(2, 0, 0, 2, 24, 26);
    armor(pen, bright);
    return canvas;
  }
  const plate = bake(false);
  const lit = bake(true);
  if (plate && lit) return { plate, lit };
}

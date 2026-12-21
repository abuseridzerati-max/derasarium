// Zero-dependency deterministic Derasarium flagship brand asset generator.
// Regenerates:
//   - packages/client/public/favicon.svg
//   - packages/client/public/favicon-16x16.png (16x16)
//   - packages/client/public/favicon-32x32.png (32x32)
//   - packages/client/public/apple-touch-icon.png (180x180)
//   - packages/client/public/icon-192.png (192x192)
//   - packages/client/public/icon-512.png (512x512)
//   - packages/client/public/og-image.png (1200x630)
//
// Palette strictly adheres to DESIGN.md: obsidian (#070a10), deep slate (#0e1420 / #151d2e / #222d42),
// competitive emerald (#10b981 / #34d399), championship gold (#f59e0b / #fbbf24), ice white (#f3f6fc).
// Zero purple, violet, indigo, or pink hues anywhere.
// Run: node scripts/generate-brand-assets.mjs

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "packages", "client", "public");

// ---------------------------------------------------------------------------
// Minimal PNG Encoder (RGBA 8-bit, CRC32 + IDAT deflate via node:zlib)
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }
  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// 2D Geometry & Anti-Aliased Canvas Primitives
// ---------------------------------------------------------------------------

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(c1, c2, t) {
  const k = clamp01(t);
  return [
    lerp(c1[0], c2[0], k),
    lerp(c1[1], c2[1], k),
    lerp(c1[2], c2[2], k),
    lerp(c1[3], c2[3], k),
  ];
}

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const b = c1 / c2;
  const pbx = ax + b * vx;
  const pby = ay + b * vy;
  return Math.hypot(px - pbx, py - pby);
}

function distToPolygonBoundary(px, py, pts) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const d = distToSegment(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
    if (d < best) best = d;
  }
  return best;
}

function blendOver(dst, src) {
  const sa = clamp01(src[3]);
  if (sa <= 0) return dst;
  const da = clamp01(dst[3]);
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

// ---------------------------------------------------------------------------
// Flagship Derasarium Emblem Evaluator (normalized coordinates in [0..32])
// Matches BrandMarkIcon viewBox="0 0 32 32" 1:1
// ---------------------------------------------------------------------------

const OUTER_SHIELD = [
  [16, 1.5],
  [27.5, 5.2],
  [29.5, 16],
  [25.6, 26.2],
  [16, 30.5],
  [6.4, 26.2],
  [2.5, 16],
  [4.5, 5.2],
];

const INNER_CHAMFER = [
  [16, 3.6],
  [25.6, 6.7],
  [27.3, 16],
  [23.9, 24.7],
  [16, 28.4],
  [8.1, 24.7],
  [4.7, 16],
  [6.4, 6.7],
];

// Faceted geometric "D" outer & inner counter
const D_OUTER = [
  [10, 9.2],
  [17.2, 9.2],
  [21.6, 12.6],
  [21.6, 19.4],
  [17.2, 22.8],
  [10, 22.8],
];

const D_INNER = [
  [13.4, 12.4],
  [16.3, 12.4],
  [18.2, 14],
  [18.2, 18],
  [16.3, 19.6],
  [13.4, 19.6],
];

// Championship gold apex chevron
const GOLD_CHEVRON = [
  [16, 5.1],
  [19.2, 7.6],
  [17.8, 8.7],
  [16, 7.25],
  [14.2, 8.7],
  [12.8, 7.6],
];

// Gold bottom spark diamond
const GOLD_BOTTOM_SPARK = [
  [16, 25.0],
  [17.5, 26.4],
  [16, 27.6],
  [14.5, 26.4],
];

function evalEmblemSample(x, y, options = {}) {
  const { bgColor = null } = options;
  let col = bgColor ? [...bgColor] : [0, 0, 0, 0];

  // Outer shield fill + emerald/slate bevel border
  if (pointInPolygon(x, y, OUTER_SHIELD)) {
    const tGrad = clamp01((x * 0.35 + y * 0.65 - 3) / 26);
    const shieldFill = lerpColor([21, 29, 46, 1], [7, 10, 16, 1], tGrad);
    col = blendOver(col, shieldFill);

    // Subtle emerald top-left ambient sheen inside shield
    const distGlow = Math.hypot((x - 13) / 14, (y - 9) / 12);
    if (distGlow < 1) {
      const glowA = Math.pow(1 - distGlow, 2) * 0.16;
      col = blendOver(col, [16, 185, 129, glowA]);
    }

    // Outer shield stroke (bevel emerald -> slate)
    const dOuter = distToPolygonBoundary(x, y, OUTER_SHIELD);
    if (dOuter <= 0.95) {
      const borderT = clamp01((y - 2) / 28);
      const borderCol = lerpColor([52, 211, 153, 1], [34, 45, 66, 1], borderT * 0.72);
      col = blendOver(col, borderCol);
    }

    // Inner chamfer hairline
    const dInner = distToPolygonBoundary(x, y, INNER_CHAMFER);
    if (dInner <= 0.32) {
      col = blendOver(col, [52, 211, 153, 0.28]);
    }
  }

  // Championship gold apex chevron
  if (pointInPolygon(x, y, GOLD_CHEVRON)) {
    const tGold = clamp01((y - 5) / 3.8);
    const goldCol = lerpColor([251, 191, 36, 1], [245, 158, 11, 1], tGold);
    col = blendOver(col, goldCol);
  }

  // Faceted Emerald "D" Monogram (outer polygon minus inner counter)
  if (pointInPolygon(x, y, D_OUTER) && !pointInPolygon(x, y, D_INNER)) {
    const tD = clamp01((y - 9.2) / 13.6);
    let dCol = lerpColor([52, 211, 153, 1], [16, 185, 129, 1], tD);
    // Right bevel highlight facet
    if (x > 16.4 && y < 16) {
      dCol = lerpColor(dCol, [110, 231, 183, 1], 0.35);
    }
    // Lower spine shadow depth
    if (x < 13.4 && y > 17) {
      dCol = lerpColor(dCol, [5, 150, 105, 1], 0.35);
    }
    col = blendOver(col, dCol);
  }

  // Crisp gold apex spark at shield base
  if (pointInPolygon(x, y, GOLD_BOTTOM_SPARK)) {
    col = blendOver(col, [245, 158, 11, 0.92]);
  }

  return col;
}

function renderIconPng(size, options = {}) {
  const { bgColor = null, paddingFrac = 0.04, samples = size <= 32 ? 4 : 3 } = options;
  const rgba = Buffer.alloc(size * size * 4);
  const pad = size * paddingFrac;
  const span = size - pad * 2;
  const invS2 = 1 / (samples * samples);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = ((px + (sx + 0.5) / samples - pad) / span) * 32;
          const v = ((py + (sy + 0.5) / samples - pad) / span) * 32;
          const s = evalEmblemSample(u, v, { bgColor });
          r += s[0] * s[3];
          g += s[1] * s[3];
          b += s[2] * s[3];
          a += s[3];
        }
      }
      a *= invS2;
      const idx = (py * size + px) * 4;
      if (a > 1e-4) {
        rgba[idx] = Math.round(clamp01((r * invS2) / a / 255) * 255);
        rgba[idx + 1] = Math.round(clamp01((g * invS2) / a / 255) * 255);
        rgba[idx + 2] = Math.round(clamp01((b * invS2) / a / 255) * 255);
        rgba[idx + 3] = Math.round(clamp01(a) * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

// ---------------------------------------------------------------------------
// Crisp 5x7 Geometric Pixel Font for OG Image Wordmark & Tagline
// ---------------------------------------------------------------------------

const GLYPHS = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function drawText(rgba, width, height, text, startX, startY, scale, letterGap, color) {
  let cursorX = startX;
  for (const ch of text.toUpperCase()) {
    const glyph = GLYPHS[ch] ?? GLYPHS[" "];
    for (let row = 0; row < glyph.length; row++) {
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] !== "1") continue;
        for (let dy = 0; dy < scale; dy++) {
          const py = Math.floor(startY + row * scale + dy);
          if (py < 0 || py >= height) continue;
          for (let dx = 0; dx < scale; dx++) {
            const px = Math.floor(cursorX + col * scale + dx);
            if (px < 0 || px >= width) continue;
            const idx = (py * width + px) * 4;
            const dst = [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3] / 255];
            const out = blendOver(dst, color);
            rgba[idx] = Math.round(out[0]);
            rgba[idx + 1] = Math.round(out[1]);
            rgba[idx + 2] = Math.round(out[2]);
            rgba[idx + 3] = Math.round(out[3] * 255);
          }
        }
      }
    }
    cursorX += 5 * scale + letterGap;
  }
}

function fillRect(rgba, width, height, x0, y0, w, h, color) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(width, Math.ceil(x0 + w));
  const yEnd = Math.min(height, Math.ceil(y0 + h));
  for (let py = yStart; py < yEnd; py++) {
    for (let px = xStart; px < xEnd; px++) {
      const idx = (py * width + px) * 4;
      const dst = [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3] / 255];
      const out = blendOver(dst, color);
      rgba[idx] = Math.round(out[0]);
      rgba[idx + 1] = Math.round(out[1]);
      rgba[idx + 2] = Math.round(out[2]);
      rgba[idx + 3] = Math.round(out[3] * 255);
    }
  }
}

function renderOgImagePng() {
  const width = 1200;
  const height = 630;
  const rgba = Buffer.alloc(width * height * 4);

  // Obsidian arena background with subtle emerald/gold radial highlights and geometric grid
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let r = 7;
      let g = 10;
      let b = 16;

      // Subtle top-left emerald arena glow around emblem
      const dEmblem = Math.hypot((px - 240) / 420, (py - 315) / 360);
      if (dEmblem < 1) {
        const k = Math.pow(1 - dEmblem, 2) * 0.19;
        r += (16 - r) * k;
        g += (185 - g) * k;
        b += (129 - b) * k;
      }

      // Subtle bottom-right gold championship ambient glow
      const dGold = Math.hypot((px - 1020) / 460, (py - 540) / 320);
      if (dGold < 1) {
        const k = Math.pow(1 - dGold, 2) * 0.11;
        r += (245 - r) * k;
        g += (158 - g) * k;
        b += (11 - b) * k;
      }

      // Arena tactical grid lines every 48px
      if (px % 48 === 0 || py % 48 === 0) {
        r = lerp(r, 34, 0.24);
        g = lerp(g, 45, 0.24);
        b = lerp(b, 66, 0.24);
      }

      const idx = (py * width + px) * 4;
      rgba[idx] = Math.round(r);
      rgba[idx + 1] = Math.round(g);
      rgba[idx + 2] = Math.round(b);
      rgba[idx + 3] = 255;
    }
  }

  // Outer card frame border (slate + top emerald highlight)
  fillRect(rgba, width, height, 36, 36, width - 72, 2, [16, 185, 129, 0.55]);
  fillRect(rgba, width, height, 36, height - 38, width - 72, 2, [34, 45, 66, 0.9]);
  fillRect(rgba, width, height, 36, 36, 2, height - 72, [34, 45, 66, 0.9]);
  fillRect(rgba, width, height, width - 38, 36, 2, height - 72, [34, 45, 66, 0.9]);

  // Flagship emblem centered at (240, 315), size 296x296
  const emblemSize = 296;
  const ex0 = 92;
  const ey0 = Math.floor((height - emblemSize) / 2);
  for (let py = ey0; py < ey0 + emblemSize; py++) {
    for (let px = ex0; px < ex0 + emblemSize; px++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const u = ((px - ex0 + (sx + 0.5) / 2) / emblemSize) * 32;
          const v = ((py - ey0 + (sy + 0.5) / 2) / emblemSize) * 32;
          const s = evalEmblemSample(u, v);
          sr += s[0] * s[3];
          sg += s[1] * s[3];
          sb += s[2] * s[3];
          sa += s[3];
        }
      }
      sa *= 0.25;
      if (sa > 1e-4) {
        const idx = (py * width + px) * 4;
        const dst = [rgba[idx], rgba[idx + 1], rgba[idx + 2], 1];
        const out = blendOver(dst, [(sr * 0.25) / sa, (sg * 0.25) / sa, (sb * 0.25) / sa, sa]);
        rgba[idx] = Math.round(out[0]);
        rgba[idx + 1] = Math.round(out[1]);
        rgba[idx + 2] = Math.round(out[2]);
        rgba[idx + 3] = 255;
      }
    }
  }

  // Right column content
  const textX = 442;

  // Gold championship pill bar
  fillRect(rgba, width, height, textX, 178, 304, 34, [245, 158, 11, 0.16]);
  fillRect(rgba, width, height, textX, 178, 304, 1, [245, 158, 11, 0.55]);
  fillRect(rgba, width, height, textX, 211, 304, 1, [245, 158, 11, 0.55]);
  fillRect(rgba, width, height, textX, 178, 1, 34, [245, 158, 11, 0.55]);
  fillRect(rgba, width, height, textX + 303, 178, 1, 34, [245, 158, 11, 0.55]);
  drawText(rgba, width, height, "SKILL GAMING ARENA", textX + 18, 188, 2, 4, [251, 191, 36, 1]);

  // Bold DERASARIUM wordmark
  drawText(rgba, width, height, "DERASARIUM", textX, 240, 10, 11, [243, 246, 252, 1]);

  // Competitive emerald accent divider
  fillRect(rgba, width, height, textX, 336, 148, 5, [16, 185, 129, 1]);
  fillRect(rgba, width, height, textX + 158, 336, 44, 5, [245, 158, 11, 1]);

  // Subtitle lines (comfortably inset from right frame)
  drawText(
    rgba,
    width,
    height,
    "1V1 DUELS AND KNOCKOUT TOURNAMENTS",
    textX,
    368,
    3,
    3,
    [203, 213, 225, 1],
  );
  drawText(
    rgba,
    width,
    height,
    "SERVER-AUTHORITATIVE FAIR PLAY",
    textX,
    408,
    3,
    3,
    [52, 211, 153, 1],
  );

  // Domain footer
  drawText(rgba, width, height, "DERASARIUM.COM", textX, 470, 3, 4, [139, 155, 180, 1]);

  return encodePng(width, height, rgba);
}

// ---------------------------------------------------------------------------
// Flagship favicon.svg (512x512 viewBox, zero purple/pink)
// ---------------------------------------------------------------------------

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <defs>
    <linearGradient id="derasarium-shield-bg" x1="64" y1="32" x2="448" y2="480" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#151d2e" />
      <stop offset="55%" stop-color="#0e1420" />
      <stop offset="100%" stop-color="#070a10" />
    </linearGradient>
    <linearGradient id="derasarium-shield-rim" x1="96" y1="24" x2="416" y2="488" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#34d399" />
      <stop offset="52%" stop-color="#10b981" />
      <stop offset="100%" stop-color="#222d42" />
    </linearGradient>
    <linearGradient id="derasarium-d-face" x1="160" y1="147" x2="346" y2="365" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#34d399" />
      <stop offset="100%" stop-color="#10b981" />
    </linearGradient>
    <linearGradient id="derasarium-gold-apex" x1="256" y1="80" x2="256" y2="140" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fbbf24" />
      <stop offset="100%" stop-color="#f59e0b" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#070a10" />
  <polygon
    points="256,24 440,83 472,256 410,419 256,488 102,419 40,256 72,83"
    fill="url(#derasarium-shield-bg)"
    stroke="url(#derasarium-shield-rim)"
    stroke-width="14"
    stroke-linejoin="miter"
  />
  <polygon
    points="256,58 410,107 437,256 382,395 256,454 130,395 75,256 102,107"
    stroke="#34d399"
    stroke-opacity="0.26"
    stroke-width="5"
    fill="none"
  />
  <polygon
    points="256,82 307,122 285,139 256,116 227,139 205,122"
    fill="url(#derasarium-gold-apex)"
  />
  <path
    fill-rule="evenodd"
    clip-rule="evenodd"
    d="M160 147H275L346 202V310L275 365H160V147ZM214 198V314H261L291 288V224L261 198H214Z"
    fill="url(#derasarium-d-face)"
  />
  <polygon
    points="256,400 280,422 256,442 232,422"
    fill="#f59e0b"
  />
</svg>
`;

function main() {
  writeFileSync(path.join(publicDir, "favicon.svg"), FAVICON_SVG, "utf8");
  writeFileSync(
    path.join(publicDir, "favicon-16x16.png"),
    renderIconPng(16, { bgColor: [7, 10, 16, 1], paddingFrac: 0.02, samples: 4 }),
  );
  writeFileSync(
    path.join(publicDir, "favicon-32x32.png"),
    renderIconPng(32, { bgColor: [7, 10, 16, 1], paddingFrac: 0.03, samples: 4 }),
  );
  writeFileSync(
    path.join(publicDir, "apple-touch-icon.png"),
    renderIconPng(180, { bgColor: [7, 10, 16, 1], paddingFrac: 0.09, samples: 3 }),
  );
  writeFileSync(
    path.join(publicDir, "icon-192.png"),
    renderIconPng(192, { bgColor: [7, 10, 16, 1], paddingFrac: 0.08, samples: 3 }),
  );
  writeFileSync(
    path.join(publicDir, "icon-512.png"),
    renderIconPng(512, { bgColor: [7, 10, 16, 1], paddingFrac: 0.08, samples: 2 }),
  );
  writeFileSync(path.join(publicDir, "og-image.png"), renderOgImagePng());
  console.log("Generated Derasarium flagship brand assets in packages/client/public/");
}

main();

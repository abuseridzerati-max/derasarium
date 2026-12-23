import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { TowerBlock, TowerPlacement, TowerSnapshot } from "@derasarium/shared";
import {
  ATMOSPHERE_LEVELS, CAMERA_Y, ELEVATION, HOVER, SLAB, TowerBackdrop, clamp, mixColor,
  project, slab2d, slabColor, slabY, type View,
} from "./scene-art";

const CAPACITY = 224;
const DIAGONAL = Math.SQRT1_2;
const PARTICLES = 36;

type Cut = { block: TowerBlock; time: number; axis: "x" | "z"; side: number };

function installCanvas(canvas: HTMLCanvasElement, host: HTMLElement): void {
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none",
  });
  host.appendChild(canvas);
}

function slabGeometry(): RoundedBoxGeometry {
  const geometry = new RoundedBoxGeometry(1, 1, 1, 2, 0.023);
  const positions = geometry.getAttribute("position");
  const values = new Float32Array(positions.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    const gain = 0.69 + 0.29 * clamp((y + 0.45) / 0.68) + (y > 0.45 ? 0.08 : 0);
    color.setRGB(gain, gain, gain);
    color.toArray(values, i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(values, 3));
  return geometry;
}

function contactTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const shadow = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
    shadow.addColorStop(0, "#000c");
    shadow.addColorStop(0.56, "#0007");
    shadow.addColorStop(1, "#0000");
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

class TowerWorld {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 31000);
  private readonly geometry = slabGeometry();
  private readonly material = new THREE.MeshStandardMaterial({ roughness: 0.68, vertexColors: true });
  private readonly slabs = new THREE.InstancedMesh(this.geometry, this.material, CAPACITY);
  private readonly brush = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly active = new THREE.Mesh(this.geometry, this.material.clone());
  private readonly debris = Array.from({ length: 8 }, () => new THREE.Mesh(this.geometry, this.material.clone()));
  private readonly shadowMap = contactTexture();
  private readonly shadowGeometry = new THREE.PlaneGeometry(1, 1);
  private readonly shadow = new THREE.Mesh(this.shadowGeometry, new THREE.MeshBasicMaterial({
    map: this.shadowMap, transparent: true, opacity: 0.79, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -1,
  }));
  private readonly guide = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: 0xffeed0, transparent: true, opacity: 0.66, depthWrite: false,
  }));
  private readonly guidePositions = new Float32Array(24 * 3);
  private readonly pulse = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: 0xffe4a3, transparent: true, depthWrite: false,
  }));
  private readonly pulsePositions = new Float32Array(4 * 3);
  private readonly particles = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
    color: 0xffdda2, size: 6, sizeAttenuation: false, transparent: true, depthWrite: false,
  }));
  private readonly particlePositions = new Float32Array(PARTICLES * 3);
  private readonly ambient = new THREE.HemisphereLight(0xffefd7, 0x3e6ba0, 2.1);
  private readonly sun = new THREE.DirectionalLight(0xffd6a6, 2.35);
  private readonly rooftop: THREE.Mesh<RoundedBoxGeometry, THREE.MeshStandardMaterial>[];
  private lastActiveLevel = -1;
  private syncedHeight = -1;
  private syncedFirst = -1;
  lost = false;

  constructor(host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setClearColor(0, 0);
    installCanvas(this.renderer.domElement, host);
    this.renderer.domElement.addEventListener("webglcontextlost", this.onLoss);
    this.renderer.domElement.addEventListener("webglcontextrestored", this.onRestore);
    this.scene.add(this.slabs, this.active, this.shadow, this.guide, this.pulse, this.particles, ...this.debris, this.ambient, this.sun);
    this.slabs.frustumCulled = false;
    this.guide.frustumCulled = this.pulse.frustumCulled = this.particles.frustumCulled = false;
    this.guide.geometry.setAttribute("position", new THREE.BufferAttribute(this.guidePositions, 3));
    this.pulse.geometry.setAttribute("position", new THREE.BufferAttribute(this.pulsePositions, 3));
    this.particles.geometry.setAttribute("position", new THREE.BufferAttribute(this.particlePositions, 3));
    this.sun.position.set(-370, 600, 320);
    this.shadow.rotation.x = -Math.PI / 2;

    this.rooftop = [
      [0, -530, 0, 406, 1006, 406, 0x1a3448],
      [0, -46, 0, 428, 38, 428, 0x567281],
      [0, -65, 0, 441, 12, 441, 0xc4a171],
      [0, -139, 0, 413, 8, 413, 0x355969],
      [0, -238, 0, 413, 8, 413, 0x355969],
      [-204, -98, 0, 8, 65, 320, 0x274b5b],
      [0, -98, 204, 320, 65, 8, 0x274b5b],
    ].map(([x, y, z, w, h, d, color]) => {
      const mesh = new THREE.Mesh(this.geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.86 }));
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, d);
      return mesh;
    });
    this.scene.add(...this.rooftop);
  }

  private readonly onLoss = (event: Event): void => {
    event.preventDefault();
    this.lost = true;
    this.renderer.domElement.style.visibility = "hidden";
  };

  private readonly onRestore = (): void => {
    this.lost = false;
    this.renderer.domElement.style.visibility = "";
  };

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
  }

  private lockSlabs(blocks: TowerBlock[], height: number, first: number): void {
    if (this.syncedHeight === height && this.syncedFirst === first) return;
    this.syncedHeight = height;
    this.syncedFirst = first;
    let instance = 0;
    for (const b of blocks) {
      if (b.level < first) continue;
      this.brush.position.set(b.x, slabY(b.level), b.z);
      this.brush.scale.set(b.w, SLAB, b.d);
      this.brush.updateMatrix();
      this.slabs.setMatrixAt(instance, this.brush.matrix);
      this.slabs.setColorAt(instance, this.color.setHex(slabColor(b.level)));
      instance++;
    }
    this.slabs.count = instance;
    this.slabs.instanceMatrix.needsUpdate = true;
    if (this.slabs.instanceColor) this.slabs.instanceColor.needsUpdate = true;
  }

  private alignGuides(top: TowerBlock, active: TowerBlock, axis: TowerSnapshot["axis"]): void {
    const y = slabY(top.level) + SLAB / 2 + 1.1;
    const left = top.x - top.w / 2 + 0.8;
    const right = top.x + top.w / 2 - 0.8;
    const front = top.z + top.d / 2 - 0.8;
    const back = top.z - top.d / 2 + 0.8;
    const arm = Math.min(22, top.w / 3, top.d / 3);
    const coords = this.guidePositions;
    coords.set([
      left + arm, y, front, left, y, front, left, y, front, left, y, front - arm,
      right - arm, y, front, right, y, front, right, y, front, right, y, front - arm,
      left + arm, y, back, left, y, back, left, y, back, left, y, back + arm,
      right - arm, y, back, right, y, back, right, y, back, right, y, back + arm,
    ]);

    const upper = slabY(active.level) + HOVER + SLAB / 2 + 0.6;
    const x1 = active.x - active.w * 0.483;
    const x2 = active.x + active.w * 0.483;
    const z1 = active.z - active.d * 0.483;
    const z2 = active.z + active.d * 0.483;
    coords.set([x1, upper, z2, x2, upper, z2, x2, upper, z2, x2, upper, z1], 48);
    const pad = 18;
    const dash = 18;
    coords.set(axis === "x"
      ? [left - pad - dash, y, top.z, left - pad, y, top.z, right + pad, y, top.z, right + pad + dash, y, top.z]
      : [top.x, y, back - pad - dash, top.x, y, back - pad, top.x, y, front + pad, top.x, y, front + pad + dash], 60);
    this.guide.geometry.getAttribute("position").needsUpdate = true;
  }

  draw(v: View, state: TowerSnapshot, blocks: TowerBlock[], top: TowerBlock, cuts: Cut[], effect: TowerPlacement | undefined,
    age: number, pullback: number, reduced: boolean): void {
    const viewWidth = v.width / v.scale;
    const viewHeight = v.height / v.scale;
    this.camera.left = -viewWidth / 2;
    this.camera.right = viewWidth / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
    this.camera.position.set(v.x + DIAGONAL * CAMERA_Y * 9000, v.y + ELEVATION * 9000, v.z + DIAGONAL * CAMERA_Y * 9000);
    this.camera.lookAt(v.x, v.y, v.z);
    this.camera.updateProjectionMatrix();
    this.lockSlabs(blocks, top.level, Math.max(0, top.level - Math.ceil(viewHeight / SLAB) - 7));
    for (const mesh of this.rooftop) mesh.visible = v.y - viewHeight < 500;
    const night = clamp(top.level / 170);
    this.sun.color.setHex(mixColor(0xffd6a6, 0xb8d9ff, night));
    this.ambient.color.setHex(mixColor(0xffefd7, 0xc3d7f4, night));

    const active = state.active;
    this.active.visible = !state.over;
    this.guide.visible = !state.over;
    this.shadow.visible = !state.over;
    if (!state.over) {
      this.active.position.set(active.x, slabY(active.level) + HOVER, active.z);
      this.active.scale.set(active.w, SLAB, active.d);
      if (this.lastActiveLevel !== active.level) {
        this.lastActiveLevel = active.level;
        this.active.material.color.setHex(slabColor(active.level));
      }
      this.alignGuides(top, active, state.axis);
      this.shadow.position.set(top.x, slabY(top.level) + SLAB / 2 + 0.4, top.z);
      this.shadow.scale.set(top.w, top.d, 1);
      const gap = Math.abs(active[state.axis] - top[state.axis]);
      this.shadow.material.opacity = clamp(0.68 * (1 - gap / top[state.axis === "x" ? "w" : "d"]));
    }

    for (const [i, mesh] of this.debris.entries()) {
      const cut = cuts[i];
      mesh.visible = !reduced && Boolean(cut) && pullback < 0.82;
      if (!cut || !mesh.visible) continue;
      const { block: b, time, axis, side } = cut;
      const drift = (48 * time + 17 * time ** 2) * side;
      mesh.position.set(b.x + (axis === "x" ? drift : 0), slabY(b.level) - 570 * time ** 2,
        b.z + (axis === "z" ? drift : 0));
      mesh.rotation.set(axis === "z" ? time * 2.5 * side : time * 0.5, time * 0.52, axis === "x" ? -time * 2.5 * side : time * 0.5);
      mesh.scale.set(b.w, SLAB, b.d);
      mesh.material.color.setHex(slabColor(b.level));
    }

    const milestone = effect && effect.grade !== "miss" && ATMOSPHERE_LEVELS.some((level) => level === effect.block.level);
    this.pulse.visible = Boolean(!reduced && (effect?.grade === "perfect" || milestone) && age < 0.61);
    this.particles.visible = this.pulse.visible;
    if (this.pulse.visible && effect) {
      const b = effect.block;
      const offset = 3 + age * 132;
      const y = slabY(b.level) + SLAB * 0.52 + age * 23;
      const x1 = b.x - b.w / 2 - offset;
      const x2 = b.x + b.w / 2 + offset;
      const z1 = b.z - b.d / 2 - offset;
      const z2 = b.z + b.d / 2 + offset;
      this.pulsePositions.set([x1, y, z1, x2, y, z1, x2, y, z2, x1, y, z2]);
      this.pulse.geometry.getAttribute("position").needsUpdate = true;
      this.pulse.material.opacity = clamp(0.92 - age * 1.57);
      for (let i = 0; i < PARTICLES; i++) {
        const angle = i * 2.3999632297;
        const distance = (milestone ? 260 : 147) * age * (0.75 + (i % 5) * 0.15);
        this.particlePositions[i * 3] = b.x + Math.cos(angle) * (b.w / 2 + distance);
        this.particlePositions[i * 3 + 1] = y + age * (i % 9) * 19;
        this.particlePositions[i * 3 + 2] = b.z + Math.sin(angle) * (b.d / 2 + distance);
      }
      this.particles.geometry.getAttribute("position").needsUpdate = true;
      this.particles.material.opacity = clamp(0.84 - age * 1.4);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("webglcontextlost", this.onLoss);
    canvas.removeEventListener("webglcontextrestored", this.onRestore);
    this.geometry.dispose();
    this.material.dispose();
    this.active.material.dispose();
    for (const mesh of [...this.debris, ...this.rooftop]) mesh.material.dispose();
    this.slabs.dispose();
    this.shadowMap.dispose();
    this.shadowGeometry.dispose();
    this.shadow.material.dispose();
    for (const object of [this.guide, this.pulse, this.particles]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    this.renderer.dispose();
    if (!this.lost) this.renderer.forceContextLoss();
    canvas.remove();
  }
}

export class TowerScene {
  private readonly host: HTMLElement;
  private readonly backdrop = new TowerBackdrop();
  private readonly canvas = document.createElement("canvas");
  private readonly context = this.canvas.getContext("2d", { alpha: false });
  private readonly world: TowerWorld | undefined;
  private readonly blocks: TowerBlock[] = [];
  private readonly cuts: Cut[] = [];
  private readonly v: View = { x: 0, y: 0, z: 0, width: 0, height: 0, scale: 1 };
  private lastFrame = 0;
  private backdropFrame = -Infinity;
  private backdropHeight = -1;
  private effect: TowerPlacement | undefined;
  private effectTime = 1;
  private time = 0;
  private lastTick = -1;
  private dpr = 1;
  private fallback = false;
  private lastReduced = false;

  constructor(host: HTMLElement) {
    this.host = host;
    installCanvas(this.canvas, host);
    try {
      this.world = new TowerWorld(host);
    } catch {
      this.world = undefined;
    }
  }

  draw(state: TowerSnapshot, reduced: boolean, outro: number, bestHeight: number): void {
    const top = state.blocks.at(-1);
    if (!top) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    if (!reduced) this.time += dt;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width < 1 || height < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75, Math.max(1, Math.sqrt(2100000 / (width * height))));
    const v = this.v;
    const resized = width !== v.width || height !== v.height || dpr !== this.dpr;
    if (resized) {
      v.width = width;
      v.height = height;
      this.dpr = dpr;
      this.canvas.width = Math.max(1, Math.floor(width * dpr));
      this.canvas.height = Math.max(1, Math.floor(height * dpr));
      this.world?.resize(width, height, dpr);
    }

    const reset = this.lastTick === -1 || state.tick < this.lastTick || top.level < (this.blocks.at(-1)?.level ?? 0);
    if (reset) {
      this.blocks.length = this.cuts.length = 0;
      this.effect = undefined;
    }
    this.lastTick = state.tick;
    for (const b of state.blocks) {
      if (b.level > (this.blocks.at(-1)?.level ?? -1)) this.blocks.push(b);
    }
    if (this.blocks.length > CAPACITY) this.blocks.splice(0, this.blocks.length - CAPACITY);

    const last = state.last;
    if (last && (this.effect?.block.level !== last.block.level || this.effect.grade !== last.grade)) {
      this.effect = last;
      this.effectTime = 0;
      const trim = last.trim ?? (last.grade === "miss" ? last.block : undefined);
      if (trim && !reduced) {
        if (this.cuts.length >= 8) this.cuts.shift();
        this.cuts.push({ block: trim, time: 0, axis: last.axis, side: Math.sign(last.offset) || 1 });
      }
    }
    this.effectTime += dt;
    for (const cut of this.cuts) cut.time += dt;
    while (this.cuts[0]?.time > 1.22) this.cuts.shift();

    const pullback = reduced ? 0 : 1 - (1 - clamp(outro)) ** 3;
    const baseScale = Math.min(width / 920, height / 735);
    const oldest = this.blocks[0];
    const visibleHeight = Math.min(top.level - oldest.level, 61) * SLAB;
    const wideScale = Math.min(baseScale * 0.72, height * 0.62 / Math.max(540, visibleHeight * CAMERA_Y + 260));
    v.scale = baseScale + (wideScale - baseScale) * pullback;
    const smoothing = reduced || reset || resized ? 1 : 1 - Math.exp(-dt * 8.2);
    const targetY = slabY(top.level) - height * 0.045 / baseScale - visibleHeight * 0.48 * pullback;
    v.x += (top.x + (oldest.x - top.x) * 0.4 * pullback - v.x) * smoothing;
    v.y += (targetY - v.y) * smoothing;
    v.z += (top.z + (oldest.z - top.z) * 0.4 * pullback - v.z) * smoothing;

    const fallback = !this.world || this.world.lost;
    if (this.context && (fallback || fallback !== this.fallback || resized || this.lastReduced !== reduced || top.level !== this.backdropHeight ||
      (!reduced && this.time - this.backdropFrame > 0.065))) {
      this.context.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.backdrop.draw(this.context, v, top.level, reduced ? 0 : this.time);
      this.backdropHeight = top.level;
      this.backdropFrame = this.time;
    }
    this.fallback = fallback;
    this.lastReduced = reduced;
    if (fallback && this.context) this.drawFallback(this.context, state, top, reduced);
    if (!fallback) this.world?.draw(v, state, this.blocks, top, this.cuts, this.effect, this.effectTime, pullback, reduced);

    if (this.recordMarker) this.recordMarker.style.display = "none";
    if (!state.over && bestHeight > top.level && bestHeight <= top.level + 7) {
      const [, y] = project(v, top.x, slabY(bestHeight) + SLAB / 2, top.z);
      if (y > 0.19 * height) this.drawRecordMarker(y);
    }
  }

  private recordMarker: HTMLDivElement | undefined;

  private drawRecordMarker(y: number): void {
    if (!this.recordMarker) {
      this.recordMarker = document.createElement("div");
      this.recordMarker.setAttribute("aria-hidden", "true");
      Object.assign(this.recordMarker.style, {
        position: "absolute", left: "6%", right: "6%", height: "1px",
        background: "repeating-linear-gradient(90deg,#fbbf247d 0 5px,transparent 5px 12px)",
        pointerEvents: "none",
      });
      this.host.appendChild(this.recordMarker);
    }
    this.recordMarker.style.display = "";
    this.recordMarker.style.top = `${y}px`;
  }

  private drawFallback(ctx: CanvasRenderingContext2D, state: TowerSnapshot, top: TowerBlock, reduced: boolean): void {
    const first = Math.max(0, top.level - Math.ceil(this.v.height / this.v.scale / SLAB) - 7);
    const v = this.v;
    for (const b of this.blocks) {
      if (b.level >= first) slab2d(ctx, v, b);
    }
    if (!state.over) {
      const y = slabY(top.level) + SLAB / 2 + 1;
      ctx.beginPath();
      for (const x of [-1, 1]) {
        for (const z of [-1, 1]) {
          const cornerX = top.x + top.w / 2 * x;
          const cornerZ = top.z + top.d / 2 * z;
          ctx.moveTo(...project(v, cornerX - Math.min(22, top.w / 3) * x, y, cornerZ));
          ctx.lineTo(...project(v, cornerX, y, cornerZ));
          ctx.lineTo(...project(v, cornerX, y, cornerZ - Math.min(22, top.d / 3) * z));
        }
      }
      ctx.strokeStyle = "#ffeed0aa";
      ctx.lineWidth = 1.15;
      ctx.stroke();
      slab2d(ctx, v, state.active, true);
    }
    if (reduced) return;
    for (const { block, time, side, axis } of this.cuts) {
      ctx.globalAlpha = clamp(1 - time * 0.75);
      slab2d(ctx, v, {
        ...block,
        [axis]: block[axis] + time * 60 * side,
      }, false, 570 * time ** 2);
    }
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    this.world?.dispose();
    this.canvas.remove();
    this.recordMarker?.remove();
  }
}

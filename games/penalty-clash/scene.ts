import * as T from "three";
import type { PenaltyClashKickRecord } from "@derasarium/shared";
import { BALL_RADIUS, buildEnvironment, GOAL_HEIGHT, HALF_GOAL, SPOT } from "./scene-environment";
import { buildBall, buildPlayer, pose, setKit } from "./scene-player";
import { drawFallback } from "./scene-fallback";

type Point = { x: number; y: number };
type Motion = Point & { t: number };

export type Frame = {
  phase: string;
  keeper: boolean;
  stance: number;
  aim: Point | null;
  power: number;
  run: number;
  ball: Motion | null;
  dive: Motion | null;
  record: PenaltyClashKickRecord | null;
  replay: number;
  reduced: boolean;
  won: boolean;
  home: boolean;
};

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const ease = (value: number) => 1 - (1 - clamp(value)) ** 3;

function surfaceCanvas() {
  const canvas = document.createElement("canvas");
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    display: "block",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
  });
  canvas.setAttribute("aria-hidden", "true");
  return canvas;
}

function disposeScene(scene: T.Scene) {
  const geometries = new Set<T.BufferGeometry>();
  const materials = new Set<T.Material>();
  const textures = new Set<T.Texture>();
  scene.traverse((item) => {
    if ("geometry" in item && item.geometry instanceof T.BufferGeometry) geometries.add(item.geometry);
    if ("material" in item) {
      const assigned = Array.isArray(item.material) ? item.material : [item.material];
      for (const material of assigned) if (material instanceof T.Material) materials.add(material);
    }
    if (item instanceof T.InstancedMesh) item.dispose();
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  scene.clear();
}

export class Stadium {
  private readonly scene = new T.Scene();
  private readonly camera = new T.PerspectiveCamera();
  private readonly crosshair = document.createElement("div");
  private readonly surface = surfaceCanvas();
  private readonly fallback = surfaceCanvas();
  private readonly environment = buildEnvironment(this.scene);
  private readonly striker = buildPlayer(this.scene, false);
  private readonly goalkeeper = buildPlayer(this.scene, true);
  private readonly shot = buildBall(this.scene);
  private readonly ray = new T.Raycaster();
  private readonly projected = new T.Vector3();
  private readonly targetPlane = new T.Plane(new T.Vector3(0, 0, 1), 0);
  private readonly pointer = new T.Vector2();
  private renderer: T.WebGLRenderer | null = null;
  private fallbackContext: CanvasRenderingContext2D | null = null;
  private width = 0;
  private height = 0;
  private dpr = Math.min(window.devicePixelRatio || 1, 1.6);
  private phase = "";
  private phaseAt = performance.now();
  private lastDraw = 0;
  private slowFrames = 0;
  private netInMotion = false;
  private home: boolean | null = null;
  private observedApproach = false;
  private contextLost = false;
  private disposed = false;

  private readonly host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;
    this.fallback.style.display = "none";
    host.append(this.surface, this.fallback, this.crosshair);
    Object.assign(this.crosshair.style, {
      position: "absolute",
      display: "none",
      width: "30px",
      height: "30px",
      transform: "translate(-50%, -50%)",
      border: "1.5px solid #fff1b9",
      borderRadius: "50%",
      background: "radial-gradient(circle, #fff7dc 0 1.7px, transparent 2px)",
      boxShadow: "0 0 0 1px #193731, 0 0 13px #eed99980",
      pointerEvents: "none",
    });
    this.crosshair.setAttribute("aria-hidden", "true");
    this.camera.near = .08;
    this.camera.far = 145;
    const context = this.surface.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "default" });
    if (context) {
      try {
        this.renderer = new T.WebGLRenderer({ canvas: this.surface, context });
        this.renderer.outputColorSpace = T.SRGBColorSpace;
        this.renderer.toneMapping = T.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.03;
        this.surface.addEventListener("webglcontextlost", this.onContextLost);
        this.surface.addEventListener("webglcontextrestored", this.onContextRestored);
      } catch {
        this.useFallback();
      }
    } else {
      this.useFallback();
    }
  }

  private useFallback() {
    this.fallbackContext ??= this.fallback.getContext("2d");
    this.surface.style.display = "none";
    this.fallback.style.display = "block";
  }

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    this.useFallback();
    this.resize(this.width, this.height);
  };

  private readonly onContextRestored = () => {
    this.contextLost = false;
    this.surface.style.display = "block";
    this.fallback.style.display = "none";
  };

  private resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (this.renderer && !this.contextLost) {
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(width, height, false);
    }
    if (this.fallbackContext) {
      this.fallback.width = width * this.dpr;
      this.fallback.height = height * this.dpr;
    }
  }

  private placeCamera(frame: Frame, elapsed: number) {
    const aspect = this.width / this.height;
    const replay = frame.phase === "replay" && !frame.reduced;
    const intro = frame.phase === "countdown" && !frame.reduced ? 1 - ease(elapsed / .65) : 0;
    const orbit = replay ? Math.sin(clamp(frame.replay) * Math.PI) : 0;
    const x = orbit * -3.8 - intro * 1.15;
    const portrait = clamp((1.15 - aspect) / .45);
    const y = (frame.keeper ? 2.16 : 2.31) + portrait * 1.04 + orbit * .31 + intro * .25;
    const z = (frame.keeper ? 20.5 : 22.25) + orbit * .9 + intro * 1.3;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, .34, 0);
    this.camera.aspect = aspect;
    const distance = Math.hypot(x, z);
    const halfWidth = HALF_GOAL / (aspect < 1.1 ? .84 : .76);
    const halfHeight = Math.max(halfWidth / aspect, 3.79);
    this.camera.fov = T.MathUtils.radToDeg(2 * Math.atan(halfHeight / distance));
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  point(clientX: number, clientY: number): Point | null {
    if (this.width <= 0 || this.height <= 0) return null;
    const bounds = this.host.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    this.pointer.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    const hit = this.ray.ray.intersectPlane(this.targetPlane, this.projected);
    if (!hit) return null;
    const x = hit.x / HALF_GOAL;
    const y = hit.y / GOAL_HEIGHT;
    return Math.abs(x) <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  }

  private animatePlayers(frame: Frame, clock: number, elapsed: number) {
    const resolved = frame.phase === "result" || frame.phase === "ended";
    const replay = frame.phase === "replay";
    const record = frame.record;
    const active = !record?.timedOut && (frame.phase === "flight" || resolved || replay);
    const celebrate = resolved && (frame.phase === "ended" ? frame.won === !frame.keeper : Boolean(record?.scored));
    const after = active && this.observedApproach ? Math.max(frame.ball?.t ?? 0, replay ? 0 : clamp(elapsed * 1.1)) : 0;
    const run = active ? 1 : clamp(frame.run);
    const stride = Math.sin(run * 14);
    const plant = ease((run - .78) / .22);
    const stop = ease(after * 1.8);
    const breath = frame.reduced ? 0 : Math.sin(clock * 3.8) * .025;
    const armsUp = celebrate ? ease(elapsed * 2.6) : 0;
    const narrow = clamp((1.15 - this.camera.aspect) / .45);
    const approachX = T.MathUtils.lerp(-2.55, -1.46, narrow);
    pose(this.striker, {
      x: T.MathUtils.lerp(approachX, -.13, run) + after * .42,
      y: .881 + (active ? .052 * Math.sin(after * Math.PI) : Math.abs(stride) * .065 * (1 - plant)) + breath + armsUp * .04,
      z: SPOT + 1.88 - run * 1.59 - after * .83,
      yaw: -.54 * (1 - run) + stop * .26,
      tilt: -.11 * run * (1 - stop),
      lean: .145 * run * (1 - stop),
      arms: [-stride * .35 * (1 - plant) - armsUp * 2.65, stride * .37 * (1 - plant) - armsUp * 2.65],
      elbows: [.15 + armsUp * .4, .2 + armsUp * .4],
      spread: .19 + plant * .32 + armsUp * .21,
      stride: [(stride * .49 * (1 - plant) + plant * .04) * (1 - stop), (-stride * .52 * (1 - plant) + plant * 1.02) * (1 - stop)],
      knees: [.17 + Math.max(0, -stride * .68) * (1 - plant), .13 + Math.max(0, stride * .77) * (1 - plant)],
      feet: .09,
    });

    const recordedDive = record && !record.timedOut && record.diveElapsedMs < record.trajectory.flightMs ? {
      x: record.diveReachX,
      y: record.diveReachY,
      t: resolved ? 1 : clamp(((frame.ball?.t ?? 0) * record.trajectory.flightMs - record.diveElapsedMs) / 460),
    } : null;
    const dive = frame.dive ?? recordedDive;
    const stance = active ? record?.keeperStartX ?? frame.stance : frame.stance;
    const side = Math.sign((dive?.x ?? stance) - stance);
    const launch = dive ? clamp(dive.t) : 0;
    const extension = ease((launch - .065) / .8);
    const lift = Math.sin(clamp((launch - .1) / .9) * Math.PI);
    const land = dive ? ease((launch - .72) / .28) : 0;
    const targetX = dive ? clamp(dive.x, -1.12, 1.12) * HALF_GOAL : stance * HALF_GOAL;
    const startX = stance * HALF_GOAL;
    const height = dive ? clamp(dive.y) : .42;
    const stretch = Math.abs(targetX - startX) > .35 ? 1 : .37;
    const diveTilt = side * extension * stretch * 1.27;
    const keeperPumps = resolved && (frame.phase === "ended" ? frame.won === frame.keeper : record?.outcome === "saved" || record?.outcome === "fingertip_save")
      ? ease((elapsed - .48) * 2.3) : 0;
    pose(this.goalkeeper, {
      x: T.MathUtils.lerp(startX, targetX - side * Math.min(Math.abs(targetX - startX) * .38, .64), extension),
      y: .82 + breath + lift * (.23 + height * .8) - land * .39 * stretch + keeperPumps * .31,
      z: .22 + (extension * .36) + land * .48,
      yaw: Math.PI - side * extension * .21,
      tilt: diveTilt * (1 - keeperPumps),
      lean: -.08 - extension * .18,
      arms: [extension * (-.3 - height * .44) - keeperPumps * 1.8, extension * (-.3 - height * .44) - keeperPumps * 1.8],
      elbows: [.59 - extension * .39, .63 - extension * .41],
      spread: .48 + extension * 1.6 - keeperPumps * .44,
      stride: [.21 + extension * .12, .22 - extension * .44],
      knees: [.37 + land * .24, .39 + extension * .22],
      feet: .29 - extension * .19,
    });
  }

  private animateBall(frame: Frame, elapsed: number) {
    const record = frame.record;
    const resolved = frame.phase === "result" || frame.phase === "ended";
    const replayBounce = frame.phase === "replay" ? clamp((frame.replay - .875) * 8) : 0;
    const ball = frame.ball ?? (resolved && record && !record.timedOut ? {
      x: record.trajectory.targetX,
      y: record.trajectory.targetY,
      t: 1,
    } : null);
    const position = this.shot.ball.position;
    if (ball) {
      const flight = clamp(ball.t);
      position.set(ball.x * HALF_GOAL, Math.max(BALL_RADIUS, ball.y * GOAL_HEIGHT), SPOT * (1 - flight));
      if (record && (resolved || replayBounce > 0)) {
        const bounce = frame.reduced && resolved ? 1 : resolved ? clamp(elapsed * .9) : replayBounce * .64;
        if (record.outcome === "post" || record.outcome === "crossbar") {
          position.x += bounce * (record.outcome === "post" ? (-Math.sign(ball.x) || -1) * 1.75 : .56);
          position.y = Math.max(BALL_RADIUS, position.y - bounce * bounce * 3.3 + Math.sin(bounce * Math.PI) * .21);
          position.z = bounce * 5.5;
        } else if (record.outcome === "fingertip_save") {
          position.x += (Math.sign(ball.x) || 1) * bounce * 3.8;
          position.y = Math.max(BALL_RADIUS, position.y - bounce * bounce * 3.6);
          position.z = bounce * 1.1;
        } else if (record.outcome === "saved") {
          position.lerp(this.goalkeeper.root.position, bounce * .78);
          position.y += .39 * bounce;
          position.z += .19 * bounce;
        } else if (record.scored) {
          position.y = Math.max(BALL_RADIUS, position.y - bounce * bounce * 2.7);
          position.z = -1.72 * ease(bounce);
          position.x *= 1 - bounce * .085;
        } else {
          position.z = -4.35 * bounce;
          position.y = Math.max(BALL_RADIUS, position.y - bounce * bounce * 2.78);
        }
      }
      const spin = frame.reduced ? 0 : flight * (8 + (record?.trajectory.power ?? frame.power) * 10) + (resolved ? elapsed * 3 : 0);
      this.shot.ball.rotation.set(spin, -spin * .47, spin * .22);
    } else {
      position.set(0, BALL_RADIUS, SPOT);
      this.shot.ball.rotation.set(.24, .36, .1);
    }
    this.shot.shadow.position.x = position.x;
    this.shot.shadow.position.z = position.z;
    this.shot.shadow.material.opacity = clamp(1 - position.y * .28, .25, 1);
    this.shot.shadow.scale.set(.37 + position.y * .17, .26 + position.y * .16, 1);
  }

  private moveEnvironment(frame: Frame, clock: number, elapsed: number) {
    if (!frame.reduced) this.environment.flags.forEach((points, flag) => {
      for (let j = 0; j < points.count; j += 1) {
        const x = points.getX(j);
        points.setZ(j, x * (.11 * Math.sin(clock * 3.9 - x * 8 + flag) + .09 * Math.sin(clock * 5.2 - x * 5 + flag * .45)));
      }
      points.needsUpdate = true;
    });
    const { positions, base } = this.environment.net;
    const waveAge = frame.phase === "replay" ? (frame.replay - .875) * 2.4 : elapsed;
    const ripple = !frame.reduced && frame.record?.scored && (frame.phase === "result" || frame.phase === "replay") && waveAge >= 0 && waveAge < 1.25;
    if (!ripple && !this.netInMotion) return;
    const impactX = (frame.record?.trajectory.targetX ?? 0) * HALF_GOAL;
    const impactY = (frame.record?.trajectory.targetY ?? 0) * GOAL_HEIGHT;
    for (let i = 0; i < base.length; i += 3) {
      const x = base[i] ?? 0;
      const y = base[i + 1] ?? 0;
      const z = base[i + 2] ?? 0;
      const distance = Math.hypot(x - impactX, y - impactY);
      const stretch = ripple ? -.38 * Math.sin(waveAge * 14 - distance * 3.5) * Math.exp(-waveAge * 3.2 - distance * 1.24) * clamp(-z) : 0;
      positions.setZ(i / 3, z + stretch);
    }
    positions.needsUpdate = true;
    this.netInMotion = Boolean(ripple);
  }

  private drawAim(frame: Frame) {
    const aim = frame.aim;
    if (!aim || frame.phase !== "aiming") {
      this.crosshair.style.display = "none";
      return;
    }
    const point = this.projected.set(aim.x * HALF_GOAL, aim.y * GOAL_HEIGHT, 0).project(this.camera);
    this.crosshair.style.display = "block";
    this.crosshair.style.left = `${(point.x + 1) * 50}%`;
    this.crosshair.style.top = `${(1 - point.y) * 50}%`;
    const diameter = 30 + clamp(frame.power) * 14;
    this.crosshair.style.width = `${diameter}px`;
    this.crosshair.style.height = `${diameter}px`;
  }

  draw(frame: Frame) {
    if (this.disposed) return;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (!width || !height) return;
    const now = performance.now();
    if (this.phase !== frame.phase) {
      this.phase = frame.phase;
      this.phaseAt = now;
      if (frame.phase === "countdown" || frame.phase === "aiming") this.observedApproach = true;
    }
    if (this.home !== frame.home) {
      this.home = frame.home;
      setKit(this.striker, frame.home);
      setKit(this.goalkeeper, !frame.home, true);
    }
    const interval = now - this.lastDraw;
    this.lastDraw = now;
    this.slowFrames = interval > 24 && interval < 65 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.dpr > 1 && this.slowFrames >= 48) {
      this.dpr = Math.max(1, this.dpr - .25);
      this.slowFrames = 0;
      this.resize(width, height);
    } else if (width !== this.width || height !== this.height) {
      this.resize(width, height);
    }
    const elapsed = (now - this.phaseAt) / 1000;
    this.placeCamera(frame, elapsed);
    this.animatePlayers(frame, now / 1000, elapsed);
    this.animateBall(frame, elapsed);
    if (this.renderer && !this.contextLost) {
      this.moveEnvironment(frame, now / 1000, elapsed);
      this.renderer.render(this.scene, this.camera);
    } else if (this.fallbackContext) {
      drawFallback(this.fallbackContext, this.width, this.height, this.dpr, this.camera, this.striker, this.goalkeeper, this.shot.ball.position);
    }
    this.drawAim(frame);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.surface.removeEventListener("webglcontextlost", this.onContextLost);
    this.surface.removeEventListener("webglcontextrestored", this.onContextRestored);
    disposeScene(this.scene);
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.surface.remove();
    this.fallback.remove();
    this.crosshair.remove();
  }
}


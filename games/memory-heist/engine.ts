import { HeistIllustration, paintVault } from "./art";
import {
  MEMORY_HEIST_DIFF_SPLIT_MS,
  MEMORY_HEIST_OBSERVE_MS,
  MEMORY_HEIST_QUESTION_MS,
  MEMORY_HEIST_REVEAL_MS,
  MEMORY_HEIST_ROUNDS,
  VIRTUAL_VIEWPORT,
  type MemoryHeistAnswerChoice,
  type MemoryHeistBlueprintPublic,
  type MemoryHeistPhase,
  type MemoryHeistQuestionPublic,
  type MemoryHeistRoundReveal,
  type MemoryHeistSceneCar,
  type MemoryHeistScenePerson,
  type MemoryHeistSceneProp,
  type MemoryHeistScenePublic,
  type MemoryHeistStatePayload,
} from "@derasarium/shared";
import {
  buildBlueprintForDiamond,
  encodeMemoryHeistMatchScore,
  generateMemoryHeistMatch,
  HEIST_COLORS,
  HEIST_LOCALES,
  sanitizeSceneForObserve,
  scoreMemoryHeistRound,
  toPublicQuestion,
  type MemoryHeistRoundSecret,
} from "./constants";

export type MemoryHeistInput = {
  moveLeft?: boolean;
  moveRight?: boolean;
  moveUp?: boolean;
  moveDown?: boolean;
  selectOption?: number | null;
  pinX?: number | null;
  pinY?: number | null;
  confirmPin?: boolean;
};

type PracticeRoundRecord = {
  roundIndex: number;
  correct: boolean;
  points: number;
  answerTimeMs: number;
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class MemoryHeistEngine {
  public readonly seed: number;
  public totalRounds: number;
  public width = VIRTUAL_VIEWPORT.width;
  public height = VIRTUAL_VIEWPORT.height;
  public tickCount = 0;
  public score = 0;
  public gameOver = false;
  public phase: MemoryHeistPhase = "observe";
  public roundIndex = 0;
  public difficulty = 1;
  public remainingMs = MEMORY_HEIST_OBSERVE_MS;
  public observeDurationMs = MEMORY_HEIST_OBSERVE_MS;
  public questionDurationMs = MEMORY_HEIST_QUESTION_MS;
  public revealDurationMs = MEMORY_HEIST_REVEAL_MS;

  // Practice standings
  public correctCount = 0;
  public correctAnswerMs = 0;
  public totalAnswerMs = 0;
  public practiceRecords: PracticeRoundRecord[] = [];

  // Visual state shared between Practice & PvP mirror
  public activeScene: MemoryHeistScenePublic | null = null;
  public activeBlueprint: MemoryHeistBlueprintPublic | null = null;
  public activeQuestion: MemoryHeistQuestionPublic | null = null;
  public activeReveal: MemoryHeistRoundReveal | null = null;
  public sceneVariant: "single" | "before" | "after" = "single";
  public reticleX = 0.5;
  public reticleY = 0.5;
  public lockedAnswer: MemoryHeistAnswerChoice | null = null;
  public pvpMode = false;
  public yourSeat: "p1" | "p2" = "p1";
  public p1Username = "You";
  public p2Username = "Vault AI";
  public yourCorrectCount = 0;
  public opponentCorrectCount = 0;
  public opponentSubmitted = false;

  private readonly rounds: MemoryHeistRoundSecret[];
  private phaseElapsedMs = 0;
  private animPhase = 0;

  constructor(seed: number, totalRounds = MEMORY_HEIST_ROUNDS) {
    this.seed = seed;
    this.totalRounds = totalRounds;
    this.rounds = generateMemoryHeistMatch(seed, totalRounds);
    this.loadPracticeRound(0);
  }

  public resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  public reset(): void {
    this.tickCount = 0;
    this.score = 0;
    this.gameOver = false;
    this.correctCount = 0;
    this.correctAnswerMs = 0;
    this.totalAnswerMs = 0;
    this.practiceRecords = [];
    this.yourCorrectCount = 0;
    this.opponentCorrectCount = 0;
    this.animPhase = 0;
    this.loadPracticeRound(0);
  }

  public getCurrentRoundSecret(): MemoryHeistRoundSecret | null {
    return this.rounds[this.roundIndex] ?? null;
  }

  public getPracticeQuestion(): MemoryHeistQuestionPublic | null {
    return this.phase === "question" ? this.activeQuestion : null;
  }

  private loadPracticeRound(idx: number): void {
    const r = this.rounds[idx];
    if (!r) {
      this.phase = "ended";
      this.gameOver = true;
      this.activeScene = null;
      this.activeQuestion = null;
      this.activeBlueprint = null;
      this.score = encodeMemoryHeistMatchScore(
        {
          correctCount: this.correctCount,
          correctAnswerMs: this.correctAnswerMs,
          totalAnswerMs: this.totalAnswerMs,
          forfeited: false,
        },
        this.totalRounds,
      );
      return;
    }
    this.roundIndex = idx;
    this.difficulty = r.difficulty;
    this.phase = "observe";
    this.phaseElapsedMs = 0;
    this.remainingMs = this.observeDurationMs;
    this.sceneVariant = r.kind === "missing_object" ? "before" : "single";
    this.activeScene = sanitizeSceneForObserve(r, this.sceneVariant);
    this.activeQuestion = null;
    this.activeBlueprint = null;
    this.activeReveal = null;
    this.lockedAnswer = null;
    this.reticleX = 0.5;
    this.reticleY = 0.5;
  }

  public submitPracticeAnswer(answer: MemoryHeistAnswerChoice): void {
    if (this.pvpMode || this.gameOver || this.phase !== "question" || this.lockedAnswer !== null) {
      return;
    }
    const r = this.rounds[this.roundIndex];
    if (!r) return;
    if (r.kind === "diamond_location" && answer.kind !== "diamond") return;
    if (r.kind !== "diamond_location" && answer.kind !== "mcq") return;

    this.lockedAnswer = answer;
    const elapsedMs = clamp(Math.round(this.phaseElapsedMs), 0, this.questionDurationMs);
    this.resolvePracticeRound(r, answer, elapsedMs);
  }

  private resolvePracticeRound(
    r: MemoryHeistRoundSecret,
    answer: MemoryHeistAnswerChoice | null,
    answerTimeMs: number,
  ): void {
    const scored = scoreMemoryHeistRound(r, answer, answerTimeMs, this.questionDurationMs);
    this.totalAnswerMs += scored.answerTimeMs;
    if (scored.correct) {
      this.correctCount += 1;
      this.correctAnswerMs += scored.answerTimeMs;
    }
    this.yourCorrectCount = this.correctCount;
    this.practiceRecords.push({
      roundIndex: r.roundIndex,
      correct: scored.correct,
      points: scored.points,
      answerTimeMs: scored.answerTimeMs,
    });
    this.score = this.practiceRecords.reduce((acc, item) => acc + item.points, 0);

    const p1Detail = {
      submitted: answer !== null,
      answer,
      correct: scored.correct,
      points: scored.points,
      answerTimeMs: scored.answerTimeMs,
      ...(scored.distancePx !== undefined ? { distancePx: scored.distancePx } : {}),
    };
    this.activeReveal = {
      roundIndex: r.roundIndex,
      difficulty: r.difficulty,
      kind: r.kind,
      prompt: r.prompt,
      ...(r.options ? { options: [...r.options] } : {}),
      ...(r.correctOptionIndex !== undefined ? { correctOptionIndex: r.correctOptionIndex } : {}),
      correctAnswerLabel: r.correctAnswerLabel,
      ...(r.diamondTarget ? { diamondTarget: { ...r.diamondTarget } } : {}),
      ...(r.missingProp ? { missingProp: { ...r.missingProp } } : {}),
      ...(r.highlightCarId ? { highlightCarId: r.highlightCarId } : {}),
      ...(r.highlightHats ? { highlightHats: true } : {}),
      revealScene: sanitizeSceneForObserve(r, r.kind === "missing_object" ? "before" : "single"),
      p1: p1Detail,
      p2: { submitted: false, answer: null, correct: false, points: 0, answerTimeMs: 0 },
    };
    this.activeScene = this.activeReveal.revealScene;
    this.phase = "reveal";
    this.phaseElapsedMs = 0;
    this.remainingMs = this.revealDurationMs;
  }

  public update(dtSec: number, input: MemoryHeistInput = {}): void {
    const safeDt = Math.max(0, Math.min(0.1, dtSec));
    this.tickCount += 1;
    this.animPhase += safeDt;

    if (this.pvpMode || this.gameOver) return;

    const dtMs = safeDt * 1000;
    this.phaseElapsedMs += dtMs;

    const r = this.rounds[this.roundIndex];
    if (!r) {
      this.gameOver = true;
      this.phase = "ended";
      return;
    }

    if (this.phase === "observe") {
      if (r.kind === "missing_object" && this.phaseElapsedMs >= MEMORY_HEIST_DIFF_SPLIT_MS && this.sceneVariant !== "after") {
        this.sceneVariant = "after";
        this.activeScene = sanitizeSceneForObserve(r, "after");
      }
      this.remainingMs = Math.max(0, this.observeDurationMs - this.phaseElapsedMs);
      if (this.phaseElapsedMs >= this.observeDurationMs) {
        this.phase = "question";
        this.phaseElapsedMs = 0;
        this.remainingMs = this.questionDurationMs;
        this.activeScene = null;
        this.activeQuestion = toPublicQuestion(r);
        this.activeBlueprint = r.kind === "diamond_location" ? buildBlueprintForDiamond(r) : null;
      }
      return;
    }

    if (this.phase === "question") {
      this.remainingMs = Math.max(0, this.questionDurationMs - this.phaseElapsedMs);
      if (r.kind === "diamond_location") {
        const moveSpeed = 0.55 * safeDt;
        if (input.moveLeft) this.reticleX = clamp(this.reticleX - moveSpeed, 0.05, 0.95);
        if (input.moveRight) this.reticleX = clamp(this.reticleX + moveSpeed, 0.05, 0.95);
        if (input.moveUp) this.reticleY = clamp(this.reticleY - moveSpeed, 0.14, 0.9);
        if (input.moveDown) this.reticleY = clamp(this.reticleY + moveSpeed, 0.14, 0.9);
        if (typeof input.pinX === "number" && typeof input.pinY === "number") {
          this.reticleX = clamp(input.pinX, 0.04, 0.96);
          this.reticleY = clamp(input.pinY, 0.12, 0.92);
          this.submitPracticeAnswer({ kind: "diamond", x: this.reticleX, y: this.reticleY });
          return;
        }
        if (input.confirmPin) {
          this.submitPracticeAnswer({ kind: "diamond", x: this.reticleX, y: this.reticleY });
          return;
        }
      } else if (
        typeof input.selectOption === "number" &&
        Number.isInteger(input.selectOption) &&
        input.selectOption >= 0 &&
        input.selectOption < (r.options?.length ?? 0)
      ) {
        this.submitPracticeAnswer({ kind: "mcq", choiceIndex: input.selectOption });
        return;
      }

      if (this.phaseElapsedMs >= this.questionDurationMs) {
        this.resolvePracticeRound(r, null, this.questionDurationMs);
      }
      return;
    }

    if (this.phase === "reveal") {
      this.remainingMs = Math.max(0, this.revealDurationMs - this.phaseElapsedMs);
      if (this.phaseElapsedMs >= this.revealDurationMs) {
        this.loadPracticeRound(this.roundIndex + 1);
      }
    }
  }

  public applyPvpState(state: MemoryHeistStatePayload, displayRemainingMs?: number): void {
    this.pvpMode = true;
    this.yourSeat = state.yourSeat;
    this.p1Username = state.p1Username;
    this.p2Username = state.p2Username;
    this.roundIndex = state.roundIndex;
    this.totalRounds = state.totalRounds;
    this.difficulty = state.difficulty;
    this.phase = state.phase;
    this.observeDurationMs = state.observeDurationMs;
    this.questionDurationMs = state.questionDurationMs;
    this.revealDurationMs = state.revealDurationMs;
    this.remainingMs = displayRemainingMs ?? state.remainingMs;
    this.sceneVariant = state.sceneVariant ?? "single";
    this.activeScene = state.scene;
    this.activeBlueprint = state.blueprint;
    this.activeQuestion = state.question;
    this.activeReveal = state.lastReveal;
    this.lockedAnswer = state.yourLockedAnswer;
    this.yourCorrectCount = state.yourCorrectCount;
    this.opponentCorrectCount = state.opponentCorrectCount;
    this.correctAnswerMs = state.yourCorrectAnswerMs;
    this.opponentSubmitted = state.opponentSubmitted;
    this.score = state.yourTotalScore;
    this.gameOver = state.ended;
  }

  public advanceVisual(dtSec: number): void {
    this.animPhase += Math.max(0, Math.min(0.1, dtSec));
  }

  private readonly illustration = new HeistIllustration();

  public render(ctx: CanvasRenderingContext2D): void {
    const W = VIRTUAL_VIEWPORT.width;
    const H = VIRTUAL_VIEWPORT.height;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = HEIST_COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    if (this.phase === "observe" && this.activeScene) {
      this.drawIllustratedScene(ctx, this.activeScene, W, H, null);
      this.drawObserveHud(ctx, this.activeScene, W, H);
    } else if (this.phase === "question") {
      if (this.activeQuestion?.kind === "diamond_location" && this.activeBlueprint) {
        this.drawDiamondBlueprint(ctx, this.activeBlueprint, W, H);
      } else {
        this.drawVaultClosedBackdrop(ctx, W, H);
      }
      this.drawQuestionHud(ctx, W, H);
    } else if (this.phase === "reveal" && this.activeReveal) {
      this.drawIllustratedScene(ctx, this.activeReveal.revealScene, W, H, this.activeReveal);
      this.drawRevealOverlay(ctx, this.activeReveal, W, H);
    } else {
      this.drawVaultClosedBackdrop(ctx, W, H);
      this.drawEndSummaryBanner(ctx, W, H);
    }
  }

  private drawIllustratedScene(
    ctx: CanvasRenderingContext2D,
    scene: MemoryHeistScenePublic,
    W: number,
    H: number,
    reveal: MemoryHeistRoundReveal | null,
  ): void {
    if (!this.illustration.paint(ctx, scene, reveal, W, H)) {
      this.drawFallbackScene(ctx, scene, W, H, reveal);
    }
    // Keep the actual target visible even when it shares a cell with a parked car.
    this.drawDiamond(ctx, scene.diamond.x * W, scene.diamond.y * H, scene.diamond.size, Boolean(reveal?.diamondTarget));
  }

  private drawFallbackScene(
    ctx: CanvasRenderingContext2D,
    scene: MemoryHeistScenePublic,
    W: number,
    H: number,
    reveal: MemoryHeistRoundReveal | null,
  ): void {
    const localeCfg =
      HEIST_LOCALES.find((l) => l.id === scene.locale) ?? HEIST_LOCALES[0];

    // Sky / upper wall bands
    ctx.fillStyle = localeCfg.skyTop;
    ctx.fillRect(0, 0, W, H * 0.34);
    ctx.fillStyle = localeCfg.skyBottom;
    ctx.fillRect(0, H * 0.34, W, H * 0.3);

    // Subtle atmospheric horizon accent strip
    ctx.fillStyle = localeCfg.trimColor;
    ctx.fillRect(0, H * 0.59, W, 14);

    // Floor / road / pier surface
    ctx.fillStyle = localeCfg.floorColor;
    ctx.fillRect(0, H * 0.61, W, H * 0.39);

    // Locale-specific architecture
    this.drawLocaleArchitecture(ctx, scene, W, H);

    // Props
    for (const prop of scene.props) {
      this.drawProp(ctx, prop, W, H, false);
    }

    // If reveal is for missing_object, draw a ghost highlight of the vanished prop
    if (reveal?.kind === "missing_object" && reveal.missingProp) {
      this.drawProp(ctx, reveal.missingProp, W, H, true);
    }

    // People (sorted back to front by y)
    const sortedPeople = [...scene.people].sort((a, b) => a.y - b.y);
    for (const person of sortedPeople) {
      const highlightHat = Boolean(reveal?.highlightHats && person.hat !== "none");
      this.drawPerson(ctx, person, W, H, highlightHat);
    }

    // Parked cars (foreground curb/driveway)
    for (const car of scene.cars) {
      const highlightCar = Boolean(reveal?.highlightCarId && reveal.highlightCarId === car.id);
      this.drawCar(ctx, car, W, H, highlightCar);
    }
  }

  private drawLocaleArchitecture(
    ctx: CanvasRenderingContext2D,
    scene: MemoryHeistScenePublic,
    W: number,
    H: number,
  ): void {
    // Moon / skylight glow
    ctx.fillStyle = "#1e3a5f";
    ctx.beginPath();
    ctx.arc(W * 0.86, H * 0.16, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.arc(W * 0.86, H * 0.16, 26, 0, Math.PI * 2);
    ctx.fill();

    if (scene.locale === "midnight-street") {
      // Buildings along boulevard
      const buildings = [
        { x: 60, y: 120, w: 190, h: 315, c: "#121b2c" },
        { x: 270, y: 175, w: 300, h: 260, c: "#162236" },
        { x: 590, y: 145, w: 265, h: 290, c: "#131e30" },
        { x: 880, y: 165, w: 280, h: 270, c: "#162133" },
      ];
      for (const b of buildings) {
        ctx.fillStyle = b.c;
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = "#263650";
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        // Lit windows
        ctx.fillStyle = "#f59e0b";
        for (let wx = b.x + 22; wx < b.x + b.w - 30; wx += 48) {
          for (let wy = b.y + 34; wy < b.y + b.h - 90; wy += 52) {
            ctx.fillRect(wx, wy, 24, 30);
          }
        }
      }
      // Clock tower dial
      this.drawClockDial(ctx, 155, 195, 34, scene.clockHour, scene.clockMinute);
      // Cafe awning
      ctx.fillStyle = "#10b981";
      ctx.fillRect(285, 315, 270, 26);
      // Road lane stripes
      ctx.fillStyle = "#fbbf24";
      for (let lx = 60; lx < W - 60; lx += 130) {
        ctx.fillRect(lx, H * 0.84, 72, 6);
      }
    } else if (scene.locale === "museum-gallery") {
      // Skylight dome ribs
      ctx.fillStyle = "#162740";
      ctx.fillRect(W * 0.25, 86, W * 0.5, 64);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(W * 0.25, 86, W * 0.5, 64);
      // Classical columns
      const colXs = [90, 310, 540, 770, 990, 1170];
      for (const cx of colXs) {
        ctx.fillStyle = "#1e2c42";
        ctx.fillRect(cx - 18, 150, 36, 290);
        ctx.fillStyle = "#334155";
        ctx.fillRect(cx - 26, 146, 52, 16);
        ctx.fillRect(cx - 26, 428, 52, 16);
      }
      // Velvet rope barriers
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(140, 415);
      ctx.lineTo(1140, 415);
      ctx.stroke();
      // Marble floor grid lines
      ctx.strokeStyle = "#243248";
      ctx.lineWidth = 1.5;
      for (let gx = 80; gx < W; gx += 120) {
        ctx.beginPath();
        ctx.moveTo(gx, H * 0.61);
        ctx.lineTo(gx - 40, H);
        ctx.stroke();
      }
    } else if (scene.locale === "harbor-dock") {
      // Water band & shimmering reflections
      ctx.fillStyle = "#0a2239";
      ctx.fillRect(0, H * 0.44, W, H * 0.17);
      ctx.fillStyle = "#38bdf8";
      for (let rx = 90; rx < W - 90; rx += 140) {
        ctx.fillRect(rx, H * 0.5, 64, 3);
        ctx.fillRect(rx + 28, H * 0.55, 42, 3);
      }
      // Cargo crane gantry
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(120, 440);
      ctx.lineTo(165, 130);
      ctx.lineTo(360, 180);
      ctx.stroke();
      // Warehouse
      ctx.fillStyle = "#17263a";
      ctx.fillRect(420, 210, 380, 225);
      ctx.strokeStyle = "#2b4260";
      ctx.lineWidth = 2;
      ctx.strokeRect(420, 210, 380, 225);
      // Lighthouse
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(1020, 150, 56, 285);
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(1020, 210, 56, 42);
      ctx.fillRect(1020, 300, 56, 42);
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(1048, 146, 22, 0, Math.PI * 2);
      ctx.fill();
      // Pier planks
      ctx.strokeStyle = "#243447";
      ctx.lineWidth = 2;
      for (let px = 40; px < W; px += 64) {
        ctx.beginPath();
        ctx.moveTo(px, H * 0.61);
        ctx.lineTo(px, H);
        ctx.stroke();
      }
    } else if (scene.locale === "grand-station") {
      // Arched iron train shed
      ctx.strokeStyle = "#2a3b55";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.58, 520, Math.PI, Math.PI * 2);
      ctx.stroke();
      // Departure board
      ctx.fillStyle = "#0b1220";
      ctx.fillRect(420, 118, 440, 108);
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 3;
      ctx.strokeRect(420, 118, 440, 108);
      ctx.fillStyle = "#fbbf24";
      ctx.font = "bold 18px monospace";
      ctx.textAlign = "center";
      ctx.fillText("EXPRESS 04 · PLATFORM 2 · ON TIME", W * 0.5, 162);
      ctx.fillStyle = "#34d399";
      ctx.fillText("VAULT LINE 09 · DEPARTING 23:45", W * 0.5, 198);
      this.drawClockDial(ctx, 215, 220, 42, scene.clockHour, scene.clockMinute);
      // Ticket booth
      ctx.fillStyle = "#182538";
      ctx.fillRect(110, 285, 240, 155);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(110, 285, 240, 155);
    } else {
      // Rooftop Vault Terrace
      // Distant skyline silhouettes
      const towers = [
        { x: 50, y: 170, w: 95, h: 270 },
        { x: 170, y: 120, w: 110, h: 320 },
        { x: 960, y: 135, w: 120, h: 305 },
        { x: 1110, y: 185, w: 115, h: 255 },
      ];
      for (const t of towers) {
        ctx.fillStyle = "#0f1a2b";
        ctx.fillRect(t.x, t.y, t.w, t.h);
      }
      // Central vault dome
      ctx.fillStyle = "#16253b";
      ctx.beginPath();
      ctx.arc(W * 0.5, 420, 200, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 3;
      ctx.stroke();
      // Laser grid beams across dome
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(460, 260);
      ctx.lineTo(820, 390);
      ctx.moveTo(820, 260);
      ctx.lineTo(460, 390);
      ctx.stroke();
      // Helipad H marking
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(220, 560, 56, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawClockDial(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    hour: number,
    minute: number,
  ): void {
    ctx.fillStyle = "#0b1220";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 3;
    ctx.stroke();
    const hAngle = ((hour % 12) / 12) * Math.PI * 2 - Math.PI / 2;
    const mAngle = (minute / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = "#f3f6fc";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(hAngle) * (r * 0.52), cy + Math.sin(hAngle) * (r * 0.52));
    ctx.stroke();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(mAngle) * (r * 0.76), cy + Math.sin(mAngle) * (r * 0.76));
    ctx.stroke();
  }

  private drawProp(
    ctx: CanvasRenderingContext2D,
    prop: MemoryHeistSceneProp,
    W: number,
    H: number,
    isGhostMissing: boolean,
  ): void {
    const px = prop.x * W;
    const py = prop.y * H;
    const s = prop.scale;

    ctx.save();
    if (isGhostMissing) {
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(px, py, 44 * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
      ctx.fill();
    }

    // Pedestal / shadow plate
    ctx.fillStyle = "#0b111d";
    ctx.fillRect(px - 28 * s, py + 22 * s, 56 * s, 10 * s);

    ctx.fillStyle = prop.accentHex;
    ctx.strokeStyle = "#0b111d";
    ctx.lineWidth = 2;

    if (prop.kind === "briefcase") {
      ctx.fillRect(px - 22 * s, py - 10 * s, 44 * s, 30 * s);
      ctx.strokeRect(px - 22 * s, py - 10 * s, 44 * s, 30 * s);
      ctx.strokeStyle = "#f3f6fc";
      ctx.strokeRect(px - 8 * s, py - 18 * s, 16 * s, 8 * s);
    } else if (prop.kind === "painting") {
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(px - 24 * s, py - 24 * s, 48 * s, 42 * s);
      ctx.fillStyle = "#0f2942";
      ctx.fillRect(px - 18 * s, py - 18 * s, 36 * s, 30 * s);
      ctx.fillStyle = "#34d399";
      ctx.beginPath();
      ctx.moveTo(px - 16 * s, py + 10 * s);
      ctx.lineTo(px - 2 * s, py - 6 * s);
      ctx.lineTo(px + 14 * s, py + 10 * s);
      ctx.closePath();
      ctx.fill();
    } else if (prop.kind === "vase") {
      ctx.beginPath();
      ctx.arc(px, py + 4 * s, 16 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(px - 7 * s, py - 22 * s, 14 * s, 18 * s);
      ctx.fillRect(px - 11 * s, py - 24 * s, 22 * s, 5 * s);
    } else if (prop.kind === "lantern") {
      ctx.fillStyle = "#334155";
      ctx.fillRect(px - 14 * s, py - 20 * s, 28 * s, 40 * s);
      ctx.fillStyle = "#fbbf24";
      ctx.fillRect(px - 9 * s, py - 12 * s, 18 * s, 24 * s);
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.arc(px, py, 6 * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (prop.kind === "crown") {
      ctx.beginPath();
      ctx.moveTo(px - 20 * s, py + 14 * s);
      ctx.lineTo(px - 22 * s, py - 12 * s);
      ctx.lineTo(px - 8 * s, py + 2 * s);
      ctx.lineTo(px, py - 18 * s);
      ctx.lineTo(px + 8 * s, py + 2 * s);
      ctx.lineTo(px + 22 * s, py - 12 * s);
      ctx.lineTo(px + 20 * s, py + 14 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (prop.kind === "safe") {
      ctx.fillStyle = "#334155";
      ctx.fillRect(px - 22 * s, py - 20 * s, 44 * s, 42 * s);
      ctx.strokeStyle = "#38bdf8";
      ctx.strokeRect(px - 18 * s, py - 16 * s, 36 * s, 34 * s);
      ctx.beginPath();
      ctx.arc(px + 4 * s, py + 1 * s, 8 * s, 0, Math.PI * 2);
      ctx.stroke();
    } else if (prop.kind === "telescope") {
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px, py + 2 * s);
      ctx.lineTo(px - 14 * s, py + 22 * s);
      ctx.moveTo(px, py + 2 * s);
      ctx.lineTo(px + 14 * s, py + 22 * s);
      ctx.stroke();
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(px - 18 * s, py + 4 * s);
      ctx.lineTo(px + 22 * s, py - 14 * s);
      ctx.stroke();
    } else if (prop.kind === "statue") {
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.arc(px, py - 10 * s, 11 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(px - 14 * s, py + 2 * s, 28 * s, 20 * s);
    } else if (prop.kind === "blueprint") {
      ctx.fillStyle = "#0369a1";
      ctx.fillRect(px - 24 * s, py - 16 * s, 48 * s, 34 * s);
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px - 18 * s, py - 10 * s, 36 * s, 22 * s);
      ctx.beginPath();
      ctx.moveTo(px - 18 * s, py + 1 * s);
      ctx.lineTo(px + 18 * s, py + 1 * s);
      ctx.stroke();
    } else if (prop.kind === "clock") {
      this.drawClockDial(ctx, px, py, 20 * s, 10, 10);
    } else if (prop.kind === "chalice") {
      ctx.fillRect(px - 14 * s, py - 18 * s, 28 * s, 16 * s);
      ctx.fillRect(px - 4 * s, py - 2 * s, 8 * s, 18 * s);
      ctx.fillRect(px - 14 * s, py + 14 * s, 28 * s, 6 * s);
    } else {
      // Spy camera
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(px - 20 * s, py - 12 * s, 40 * s, 26 * s);
      ctx.fillStyle = "#14b8a6";
      ctx.beginPath();
      ctx.arc(px, py + 1 * s, 9 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(px + 13 * s, py - 6 * s, 3 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // Small crisp tag below prop during reveal
    if (isGhostMissing) {
      ctx.fillStyle = "#070a10";
      ctx.fillRect(px - 68, py - 58, 136, 24);
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.strokeRect(px - 68, py - 58, 136, 24);
      ctx.fillStyle = "#fbbf24";
      ctx.font = "bold 13px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`MISSING: ${prop.label.toUpperCase()}`, px, py - 41);
    }
    ctx.restore();
  }

  private drawPerson(
    ctx: CanvasRenderingContext2D,
    person: MemoryHeistScenePerson,
    W: number,
    H: number,
    highlightHat: boolean,
  ): void {
    const px = person.x * W;
    const py = person.y * H;
    const s = person.scale;

    ctx.save();
    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(px - 18 * s, py + 48 * s, 36 * s, 8 * s);

    // Legs
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(px - 11 * s, py + 18 * s, 9 * s, 32 * s);
    ctx.fillRect(px + 2 * s, py + 18 * s, 9 * s, 32 * s);

    // Coat / torso
    ctx.fillStyle = person.coatColor;
    ctx.beginPath();
    ctx.moveTo(px - 17 * s, py - 18 * s);
    ctx.lineTo(px + 17 * s, py - 18 * s);
    ctx.lineTo(px + 22 * s, py + 22 * s);
    ctx.lineTo(px - 22 * s, py + 22 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#0b111d";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Head
    ctx.fillStyle = "#e2c3a4";
    ctx.beginPath();
    ctx.arc(px, py - 32 * s, 12 * s, 0, Math.PI * 2);
    ctx.fill();

    // Optional bag or umbrella
    if (person.carrying === "bag") {
      ctx.fillStyle = "#78350f";
      ctx.fillRect(px + person.facing * 18 * s - 7 * s, py + 6 * s, 14 * s, 16 * s);
    } else if (person.carrying === "umbrella") {
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px + person.facing * 20 * s, py - 6 * s);
      ctx.lineTo(px + person.facing * 20 * s, py + 46 * s);
      ctx.stroke();
    }

    // Distinct unmistakable hats
    if (person.hat !== "none") {
      ctx.fillStyle = person.hatColor;
      ctx.strokeStyle = "#070a10";
      ctx.lineWidth = 2;
      if (person.hat === "fedora") {
        ctx.fillRect(px - 22 * s, py - 42 * s, 44 * s, 6 * s);
        ctx.fillRect(px - 13 * s, py - 56 * s, 26 * s, 15 * s);
        ctx.strokeRect(px - 13 * s, py - 56 * s, 26 * s, 15 * s);
      } else if (person.hat === "tophat") {
        ctx.fillRect(px - 20 * s, py - 42 * s, 40 * s, 5 * s);
        ctx.fillRect(px - 12 * s, py - 64 * s, 24 * s, 23 * s);
        ctx.strokeRect(px - 12 * s, py - 64 * s, 24 * s, 23 * s);
      } else if (person.hat === "beanie") {
        ctx.beginPath();
        ctx.arc(px, py - 39 * s, 13 * s, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py - 53 * s, 4.5 * s, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // cap
        ctx.beginPath();
        ctx.arc(px, py - 39 * s, 13 * s, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(px + (person.facing > 0 ? 0 : -20 * s), py - 42 * s, 20 * s, 5 * s);
      }

      if (highlightHat) {
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(px, py - 46 * s, 26 * s, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawCar(
    ctx: CanvasRenderingContext2D,
    car: MemoryHeistSceneCar,
    W: number,
    H: number,
    highlight: boolean,
  ): void {
    const cx = car.x * W;
    const cy = car.y * H;
    const s = car.scale;

    ctx.save();
    if (highlight) {
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 4;
      ctx.strokeRect(cx - 102 * s, cy - 56 * s, 204 * s, 94 * s);
    }

    // Ground shadow
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(cx - 90 * s, cy + 20 * s, 180 * s, 14 * s);

    // Lower body
    ctx.fillStyle = car.colorHex;
    ctx.strokeStyle = "#070a10";
    ctx.lineWidth = 2.5;
    ctx.fillRect(cx - 88 * s, cy - 12 * s, 176 * s, 36 * s);
    ctx.strokeRect(cx - 88 * s, cy - 12 * s, 176 * s, 36 * s);

    // Cabin roof
    ctx.beginPath();
    ctx.moveTo(cx - 56 * s, cy - 12 * s);
    ctx.lineTo(cx - 34 * s, cy - 42 * s);
    ctx.lineTo(cx + 38 * s, cy - 42 * s);
    ctx.lineTo(cx + 62 * s, cy - 12 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Windshield & side windows
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(cx - 46 * s, cy - 14 * s);
    ctx.lineTo(cx - 28 * s, cy - 35 * s);
    ctx.lineTo(cx + 32 * s, cy - 35 * s);
    ctx.lineTo(cx + 50 * s, cy - 14 * s);
    ctx.closePath();
    ctx.fill();

    // Headlight & taillight
    const frontX = car.facing > 0 ? cx + 80 * s : cx - 88 * s;
    const rearX = car.facing > 0 ? cx - 88 * s : cx + 80 * s;
    ctx.fillStyle = car.headlightsOn ? "#fef08a" : "#94a3b8";
    ctx.fillRect(frontX, cy - 4 * s, 8 * s, 10 * s);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(rearX, cy - 4 * s, 8 * s, 10 * s);

    // Wheels & alloy rims
    for (const wx of [cx - 52 * s, cx + 52 * s]) {
      ctx.fillStyle = "#090d14";
      ctx.beginPath();
      ctx.arc(wx, cy + 24 * s, 18 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.arc(wx, cy + 24 * s, 8 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawDiamond(
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    size: number,
    emphasize: boolean,
  ): void {
    ctx.save();
    const pulse = emphasize ? 1.25 : 1 + Math.sin(this.animPhase * 4) * 0.08;
    const r = size * pulse;

    // Subtle sparkle aura
    ctx.fillStyle = emphasize ? "rgba(56, 189, 248, 0.32)" : "rgba(56, 189, 248, 0.16)";
    ctx.beginPath();
    ctx.arc(dx, dy, r * 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Diamond faceted polygon
    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#e0f2fe";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dx, dy - r);
    ctx.lineTo(dx + r * 0.88, dy - r * 0.2);
    ctx.lineTo(dx, dy + r);
    ctx.lineTo(dx - r * 0.88, dy - r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright facet
    ctx.fillStyle = "#e0f2fe";
    ctx.beginPath();
    ctx.moveTo(dx, dy - r * 0.72);
    ctx.lineTo(dx + r * 0.42, dy - r * 0.18);
    ctx.lineTo(dx, dy + r * 0.35);
    ctx.lineTo(dx - r * 0.42, dy - r * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawObserveHud(
    ctx: CanvasRenderingContext2D,
    scene: MemoryHeistScenePublic,
    W: number,
    _H: number,
  ): void {
    ctx.save();
    ctx.fillStyle = "#081422";
    ctx.fillRect(0, 0, W, 68);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f7cd7b";
    ctx.font = "bold 24px monospace";
    ctx.fillText(`0${this.roundIndex + 1} / 0${this.totalRounds}`, 26, 42);
    ctx.fillStyle = "#fff0d2";
    ctx.font = "bold 31px Georgia, serif";
    ctx.fillText(scene.localeTitle, 164, 43);
    ctx.textAlign = "center";
    ctx.fillStyle = "#c0e8e7";
    ctx.font = "bold 22px sans-serif";
    const hint = this.sceneVariant === "before" ? "1 / 2   Memorize the objects"
      : this.sceneVariant === "after" ? "2 / 2   What disappeared?" : "Study the scene";
    ctx.fillText(hint, W * 0.68, 41);
    ctx.textAlign = "right";
    ctx.fillStyle = this.remainingMs <= 2500 ? HEIST_COLORS.goldLight : HEIST_COLORS.emeraldLight;
    ctx.font = "bold 35px monospace";
    ctx.fillText((Math.max(0, this.remainingMs) / 1000).toFixed(1) + "s", W - 26, 44);
    const ratio = clamp(this.remainingMs / Math.max(1, this.observeDurationMs), 0, 1);
    ctx.fillStyle = "#40382c";
    ctx.fillRect(0, 63, W, 5);
    ctx.fillStyle = this.sceneVariant === "after" ? HEIST_COLORS.gold : HEIST_COLORS.emerald;
    ctx.fillRect(0, 63, W * ratio, 5);
    ctx.restore();
  }

  private drawDiamondBlueprint(
    ctx: CanvasRenderingContext2D,
    blueprint: MemoryHeistBlueprintPublic,
    W: number,
    H: number,
  ): void {
    // Dark tactical architectural grid (ZERO scene props/people/cars/diamond)
    ctx.fillStyle = "#08121f";
    ctx.fillRect(0, 0, W, H);

    const illustrated = this.illustration.paintBlueprint(ctx, blueprint.locale, this.roundIndex, W, H);
    ctx.strokeStyle = illustrated ? "rgba(127, 211, 252, 0.25)" : "#13263d";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 70);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 70; y <= H; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Static landmark outlines only
    for (const lm of illustrated ? [] : blueprint.landmarks) {
      const lx = lm.x * W;
      const ly = lm.y * H;
      const lw = lm.w * W;
      const lh = lm.h * H;
      ctx.fillStyle = "rgba(14, 30, 50, 0.55)";
      ctx.fillRect(lx, ly, lw, lh);
      ctx.strokeStyle = "#2b4d70";
      ctx.lineWidth = 2;
      ctx.strokeRect(lx, ly, lw, lh);
      ctx.fillStyle = "#7dd3fc";
      ctx.font = "bold 14px monospace";
      ctx.textAlign = "center";
      ctx.fillText(lm.label, lx + lw / 2, ly + lh / 2 + 5);
    }

    // Draw locked pin or active crosshair reticle
    const pin =
      this.lockedAnswer && this.lockedAnswer.kind === "diamond"
        ? { x: this.lockedAnswer.x, y: this.lockedAnswer.y, locked: true }
        : { x: this.reticleX, y: this.reticleY, locked: false };
    const rx = pin.x * W;
    const ry = pin.y * H;
    const color = pin.locked ? HEIST_COLORS.emeraldLight : HEIST_COLORS.goldLight;

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(rx, ry, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rx - 36, ry);
    ctx.lineTo(rx - 10, ry);
    ctx.moveTo(rx + 10, ry);
    ctx.lineTo(rx + 36, ry);
    ctx.moveTo(rx, ry - 36);
    ctx.lineTo(rx, ry - 10);
    ctx.moveTo(rx, ry + 10);
    ctx.lineTo(rx, ry + 36);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawVaultClosedBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    ctx.fillStyle = "#080d16";
    ctx.fillRect(0, 0, W, H);
    if (paintVault(ctx, W, H)) return;
    // Subtle geometric vault rings
    ctx.strokeStyle = "#162235";
    ctx.lineWidth = 2;
    for (const radius of [120, 220, 320]) {
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.54, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawQuestionHud(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    ctx.fillStyle = "rgba(7, 10, 16, 0.92)";
    ctx.fillRect(0, 0, W, 74);
    ctx.fillStyle = HEIST_COLORS.border;
    ctx.fillRect(0, 73, W, 2);

    ctx.textAlign = "left";
    ctx.fillStyle = HEIST_COLORS.goldLight;
    ctx.font = "bold 18px sans-serif";
    ctx.fillText(
      `ROUND ${this.roundIndex + 1}/${this.totalRounds} · QUESTION PHASE`,
      24,
      31,
    );
    ctx.fillStyle = HEIST_COLORS.textMuted;
    ctx.font = "14px sans-serif";
    const statusText = this.lockedAnswer
      ? "ANSWER LOCKED IN — WAITING FOR RESULT"
      : this.activeQuestion?.kind === "diamond_location"
        ? "CLICK / TAP THE BLUEPRINT (OR ARROWS + ENTER) TO DROP YOUR PIN"
        : "PRESS 1–4 OR CLICK AN ANSWER BELOW · ACCURACY FIRST, SPEED BREAKS TIES";
    ctx.fillText(statusText, 24, 54);

    const secLeft = (Math.max(0, this.remainingMs) / 1000).toFixed(1);
    ctx.textAlign = "right";
    ctx.fillStyle = this.remainingMs <= 3_000 ? HEIST_COLORS.crimson : HEIST_COLORS.emeraldLight;
    ctx.font = "bold 28px monospace";
    ctx.fillText(`${secLeft}s`, W - 24, 46);

    const ratio = clamp(this.remainingMs / Math.max(1, this.questionDurationMs), 0, 1);
    ctx.fillStyle = "#162033";
    ctx.fillRect(0, 68, W, 6);
    ctx.fillStyle = this.remainingMs <= 3_000 ? HEIST_COLORS.crimson : HEIST_COLORS.gold;
    ctx.fillRect(0, 68, W * ratio, 6);

    if (this.activeQuestion && this.activeQuestion.kind !== "diamond_location") {
      // Prompt card in center of canvas for clear visibility
      const cardW = 1020;
      const cardH = 190;
      const cardX = (W - cardW) / 2;
      const cardY = H * 0.34;
      ctx.fillStyle = "rgba(5, 16, 30, 0.96)";
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.strokeStyle = "#c79b59";
      ctx.lineWidth = 2;
      ctx.strokeRect(cardX, cardY, cardW, cardH);

      ctx.fillStyle = HEIST_COLORS.sky;
      ctx.font = "bold 22px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#f6ca7b";
      ctx.fillText("MEMORY HEIST   /   ROUND " + (this.roundIndex + 1), W * 0.5, cardY + 46);

      ctx.fillStyle = HEIST_COLORS.textPrimary;
      ctx.font = "bold 42px Georgia, serif";
      ctx.fillText(this.activeQuestion.prompt, W * 0.5, cardY + 115, cardW - 48);

      if (this.lockedAnswer && this.lockedAnswer.kind === "mcq" && this.activeQuestion.options) {
        const picked = this.activeQuestion.options[this.lockedAnswer.choiceIndex] ?? "";
        ctx.fillStyle = HEIST_COLORS.emeraldLight;
        ctx.font = "bold 18px sans-serif";
        ctx.fillText(`LOCKED: ${picked}`, W * 0.5, cardY + 156);
      }
    } else if (this.activeQuestion?.kind === "diamond_location") {
      ctx.fillStyle = "rgba(7, 10, 16, 0.85)";
      ctx.fillRect(W * 0.5 - 280, 86, 560, 44);
      ctx.strokeStyle = HEIST_COLORS.sky;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(W * 0.5 - 280, 86, 560, 44);
      ctx.fillStyle = HEIST_COLORS.textPrimary;
      ctx.font = "bold 22px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(this.activeQuestion.prompt, W * 0.5, 116);
    }
  }

  private drawRevealOverlay(
    ctx: CanvasRenderingContext2D,
    reveal: MemoryHeistRoundReveal,
    W: number,
    H: number,
  ): void {
    // If diamond reveal, draw hit radius ring and both player pins
    if (reveal.diamondTarget) {
      const tx = reveal.diamondTarget.x * W;
      const ty = reveal.diamondTarget.y * H;
      ctx.strokeStyle = HEIST_COLORS.emeraldLight;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(tx, ty, reveal.diamondTarget.hitRadiusPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
      ctx.fill();

      const drawPin = (detail: MemoryHeistRoundReveal["p1"], color: string, label: string) => {
        if (!detail.answer || detail.answer.kind !== "diamond") return;
        const px = detail.answer.x * W;
        const py = detail.answer.y * H;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#070a10";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = "bold 13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(label, px, py - 15);
      };
      drawPin(reveal.p1, "#34d399", this.pvpMode ? this.p1Username : "YOU");
      if (this.pvpMode) {
        drawPin(reveal.p2, "#fbbf24", this.p2Username);
      }
    }

    // Top reveal banner
    const yourDetail = this.yourSeat === "p2" && this.pvpMode ? reveal.p2 : reveal.p1;
    ctx.fillStyle = "rgba(7, 10, 16, 0.9)";
    ctx.fillRect(0, 0, W, 80);
    ctx.fillStyle = yourDetail.correct ? HEIST_COLORS.emerald : HEIST_COLORS.crimson;
    ctx.fillRect(0, 76, W, 4);

    ctx.textAlign = "left";
    ctx.fillStyle = yourDetail.correct ? HEIST_COLORS.emeraldLight : HEIST_COLORS.crimson;
    ctx.font = "bold 22px sans-serif";
    ctx.fillText(
      yourDetail.correct
        ? `CORRECT! +${yourDetail.points.toLocaleString()} PTS (${(yourDetail.answerTimeMs / 1000).toFixed(2)}s)`
        : "MISSED THIS ROUND · 0 PTS",
      24,
      34,
    );
    ctx.fillStyle = HEIST_COLORS.textPrimary;
    ctx.font = "16px sans-serif";
    ctx.fillText(`ANSWER: ${reveal.correctAnswerLabel}`, 24, 60);

    ctx.textAlign = "right";
    ctx.fillStyle = HEIST_COLORS.textMuted;
    ctx.font = "bold 16px monospace";
    const nextHint =
      this.roundIndex + 1 >= this.totalRounds
        ? "FINALIZING HEIST..."
        : `NEXT ROUND IN ${(Math.max(0, this.remainingMs) / 1000).toFixed(1)}s`;
    ctx.fillText(nextHint, W - 24, 48);

    // Bottom subtle scoreboard bar
    ctx.fillStyle = "rgba(7, 10, 16, 0.82)";
    ctx.fillRect(0, H - 44, W, 44);
    ctx.textAlign = "center";
    ctx.fillStyle = HEIST_COLORS.textPrimary;
    ctx.font = "bold 16px monospace";
    const scoreText = this.pvpMode
      ? `${this.p1Username}: ${this.yourSeat === "p1" ? this.yourCorrectCount : this.opponentCorrectCount}/${this.roundIndex + 1}  ·  ${this.p2Username}: ${this.yourSeat === "p2" ? this.yourCorrectCount : this.opponentCorrectCount}/${this.roundIndex + 1}`
      : `ACCURACY: ${this.correctCount}/${this.roundIndex + 1}  ·  SCORE: ${this.score.toLocaleString()}`;
    ctx.fillText(scoreText, W * 0.5, H - 16);
  }

  private drawEndSummaryBanner(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    ctx.fillStyle = "#0e1420";
    ctx.fillRect(W * 0.5 - 320, H * 0.5 - 90, 640, 180);
    ctx.strokeStyle = HEIST_COLORS.emerald;
    ctx.lineWidth = 2;
    ctx.strokeRect(W * 0.5 - 320, H * 0.5 - 90, 640, 180);

    ctx.textAlign = "center";
    ctx.fillStyle = HEIST_COLORS.emeraldLight;
    ctx.font = "bold 28px sans-serif";
    ctx.fillText("MEMORY HEIST COMPLETE", W * 0.5, H * 0.5 - 24);
    ctx.fillStyle = HEIST_COLORS.textPrimary;
    ctx.font = "bold 20px monospace";
    ctx.fillText(
      `ACCURACY: ${this.yourCorrectCount}/${this.totalRounds}  ·  SPEED: ${(this.correctAnswerMs / 1000).toFixed(2)}s`,
      W * 0.5,
      H * 0.5 + 24,
    );
  }
}

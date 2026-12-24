import { HeistIllustration, heistArtworkStatus, loadHeistArt, loadHeistPhotos, loadPracticeScene, paintVault, warmHeistVault } from "./art";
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
  type MemoryHeistMode,
  type MemoryHeistQuestionKind,
  type MemoryHeistQuestionPublic,
  type MemoryHeistRoundReveal,
  type MemoryHeistScenePublic,
  type MemoryHeistStatePayload,
} from "@derasarium/shared";
import {
  buildBlueprintForDiamond,
  encodeMemoryHeistMatchScore,
  generateMemoryHeistMatch,
  HEIST_COLORS,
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
  public cleanStage = false;
  public revealPresentation: "vault" | "search" | "evidence" = "evidence";
  public revealVariant: "before" | "after" = "before";
  public showRevealPins = true;

  private readonly rounds: MemoryHeistRoundSecret[];
  private phaseElapsedMs = 0;
  private readonly illustration = new HeistIllustration();

  constructor(
    seed: number,
    totalRounds = MEMORY_HEIST_ROUNDS,
    mode: MemoryHeistMode = "standard",
    lesson?: MemoryHeistQuestionKind,
  ) {
    this.seed = seed;

    this.rounds = generateMemoryHeistMatch(seed, totalRounds, mode, lesson);
    this.totalRounds = this.rounds.length;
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
    this.illustration.reset();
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
    this.sceneVariant = r.sceneAfter ? "before" : "single";
    this.revealVariant = "before";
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
      ...(r.evidence ? { evidence: r.evidence.map((item) => ({ ...item })) } : {}),
      ...(r.sceneAfter ? { revealSceneAfter: sanitizeSceneForObserve(r, "after") } : {}),
      revealScene: sanitizeSceneForObserve(r, r.sceneAfter ? "before" : "single"),
      p1: p1Detail,
      p2: { submitted: false, answer: null, correct: false, points: 0, answerTimeMs: 0 },
    };
    this.activeScene = this.activeReveal.revealScene;
    this.phase = "reveal";
    this.phaseElapsedMs = 0;
    this.remainingMs = this.revealDurationMs;
  }

  public update(dtSec: number, input: MemoryHeistInput = {}): void {
    const safeDt = Number.isFinite(dtSec) ? Math.max(0, Math.min(0.1, dtSec)) : 0;
    this.tickCount += 1;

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
      if (r.sceneAfter && this.phaseElapsedMs >= MEMORY_HEIST_DIFF_SPLIT_MS && this.sceneVariant !== "after") {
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
        if (Number.isFinite(input.pinX) && Number.isFinite(input.pinY)) {
          this.reticleX = clamp(input.pinX!, 0.03, 0.97);
          this.reticleY = clamp(input.pinY!, 0.06, 0.94);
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

  public skipReveal(): void {
    if (!this.pvpMode && this.phase === "reveal") this.loadPracticeRound(this.roundIndex + 1);
  }

  public applyPvpState(state: MemoryHeistStatePayload, displayRemainingMs?: number): void {
    if (this.roundIndex !== state.roundIndex) this.revealVariant = "before";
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
    if (state.lastReveal) void loadHeistPhotos([state.lastReveal.revealScene.locale]);
    this.lockedAnswer = state.yourLockedAnswer;
    this.yourCorrectCount = state.yourCorrectCount;
    this.opponentCorrectCount = state.opponentCorrectCount;
    this.correctAnswerMs = state.yourCorrectAnswerMs;
    this.opponentSubmitted = state.opponentSubmitted;
    this.score = state.yourTotalScore;
    this.gameOver = state.ended;
  }

  public advanceVisual(_dtSec: number): void {
    // The renderer has no frame-dependent state.
  }

  public get artworkStatus() {
    return heistArtworkStatus();
  }

  public async loadPracticeArtwork(index: number): Promise<boolean> {
    const round = this.rounds[index];
    if (this.pvpMode || !round) return false;
    return loadPracticeScene(round.sceneBefore.locale);
  }

  public preparePracticeExtras(index: number): void {
    if (this.pvpMode) return;
    if (index === 0) warmHeistVault();
    if (index + 1 < this.totalRounds) void this.loadPracticeArtwork(index + 1);
  }

  public async loadArtwork(retry = false): Promise<boolean> {
    const ids = this.pvpMode ? [] : this.rounds.map(round => round.sceneBefore.locale);
    const results = await Promise.all([loadHeistArt(retry),loadHeistPhotos(ids)]);
    return results.every(Boolean);
  }

  public async retryArtwork(): Promise<boolean> {
    const loaded = await this.loadArtwork(true);
    if (loaded && this.phase === "ended") this.illustration.reset();
    return loaded;
  }

  public render(ctx: CanvasRenderingContext2D): void {
    const W = VIRTUAL_VIEWPORT.width;
    const H = VIRTUAL_VIEWPORT.height;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = HEIST_COLORS.bg;
    ctx.fillRect(0, 0, W, H);

    if (this.phase === "observe" && this.activeScene) {
      this.illustration.paint(ctx, this.activeScene, null);
      if (!this.cleanStage) this.drawObserveHud(ctx, this.activeScene, W, H);
    } else if (this.phase === "question") {
      if (this.activeQuestion?.kind === "diamond_location" && this.activeBlueprint) {
        this.drawDiamondBlueprint(ctx, this.activeBlueprint, W, H);
      } else {
        this.drawVaultClosedBackdrop(ctx, W, H);
      }
      if (!this.cleanStage) this.drawQuestionHud(ctx, W, H);
    } else if (this.phase === "reveal" && this.activeReveal) {
      const reveal = this.activeReveal;
      if (this.revealPresentation === "vault") {
        this.drawVaultClosedBackdrop(ctx, W, H);
        return;
      }
      const scene = this.revealVariant === "after" && reveal.revealSceneAfter ? reveal.revealSceneAfter : reveal.revealScene;
      const evidence = this.revealPresentation === "evidence";
      this.illustration.paint(ctx, scene, evidence ? reveal : null);
      if (evidence) this.drawRevealOverlay(ctx, reveal, W, H);
    } else {
      this.drawVaultClosedBackdrop(ctx, W, H);
      if (!this.cleanStage) this.drawEndSummaryBanner(ctx, W, H);
    }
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
      if (!this.cleanStage) ctx.fillText(lm.label, lx + lw / 2, ly + lh / 2 + 5);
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
    if (reveal.diamondTarget && this.showRevealPins) {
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
        if (!this.cleanStage) ctx.fillText(label, px, py - 15);
      };
      drawPin(reveal.p1, "#34d399", this.pvpMode ? this.p1Username : "YOU");
      if (this.pvpMode) {
        drawPin(reveal.p2, "#fbbf24", this.p2Username);
      }
    }

    if (this.cleanStage) return;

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

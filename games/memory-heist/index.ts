import {
  createFixedTimestepLoop,
  FIXED_TIMESTEP_SEC,
  VIRTUAL_VIEWPORT,
  type FixedTimestepLoop,
  type GameMode,
  type GameModule,
  type GameModuleFactory,
  type GameOverPayload,
  type MemoryHeistQuestionPublic,
} from "@derasarium/shared";
import { clientPointToHeistCoords, HEIST_COLORS } from "./constants";
import { MemoryHeistEngine, type MemoryHeistInput } from "./engine";

export class MemoryHeistModule extends EventTarget implements GameModule {
  private container!: HTMLElement;
  private root!: HTMLDivElement;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private dock!: HTMLDivElement;
  private mode: GameMode = "practice";
  private seed = 1;
  private engine!: MemoryHeistEngine;
  private loop!: FixedTimestepLoop;
  private resizeObserver: ResizeObserver | null = null;
  private starting = false;
  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private ready = false;
  private gameOverEmitted = false;
  private lastRenderedQuestionKey = "";

  private heldKeys = { left: false, right: false, up: false, down: false };
  private pendingSelect: number | null = null;
  private pendingPin: { x: number; y: number } | null = null;
  private pendingConfirmPin = false;

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (this.destroyed || !this.ready || this.engine.phase !== "question") return;
    if (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,button")) return;
    if (e.code === "Digit1" || e.code === "Numpad1") { e.preventDefault(); this.pendingSelect = 0; }
    else if (e.code === "Digit2" || e.code === "Numpad2") { e.preventDefault(); this.pendingSelect = 1; }
    else if (e.code === "Digit3" || e.code === "Numpad3") { e.preventDefault(); this.pendingSelect = 2; }
    else if (e.code === "Digit4" || e.code === "Numpad4") { e.preventDefault(); this.pendingSelect = 3; }
    else if (e.code === "ArrowLeft" || e.code === "KeyA") { e.preventDefault(); this.heldKeys.left = true; }
    else if (e.code === "ArrowRight" || e.code === "KeyD") { e.preventDefault(); this.heldKeys.right = true; }
    else if (e.code === "ArrowUp" || e.code === "KeyW") { e.preventDefault(); this.heldKeys.up = true; }
    else if (e.code === "ArrowDown" || e.code === "KeyS") { e.preventDefault(); this.heldKeys.down = true; }
    else if (e.code === "Space" || e.code === "Enter") {
      if (this.engine?.phase === "question" && this.engine.activeQuestion?.kind === "diamond_location") {
        e.preventDefault();
        this.pendingConfirmPin = true;
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") this.heldKeys.left = false;
    else if (e.code === "ArrowRight" || e.code === "KeyD") this.heldKeys.right = false;
    else if (e.code === "ArrowUp" || e.code === "KeyW") this.heldKeys.up = false;
    else if (e.code === "ArrowDown" || e.code === "KeyS") this.heldKeys.down = false;
  };

  private readonly onBlur = () => {
    this.heldKeys = { left: false, right: false, up: false, down: false };
  };

  private readonly onCanvasPointerDown = (e: PointerEvent) => {
    if (this.destroyed || !this.ready || this.engine.phase !== "question") return;
    if (this.engine.activeQuestion?.kind !== "diamond_location") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const coords = clientPointToHeistCoords(this.canvas.getBoundingClientRect(), e.clientX, e.clientY);
    if (coords) {
      this.pendingPin = coords;
    }
  };

  public init(
    container: HTMLElement,
    mode: GameMode,
    _opponentSocket: WebSocket | null,
    seed: number,
  ): void {
    this.container = container;
    this.mode = mode;
    this.seed = seed;
    this.destroyed = false;
    this.ready = false;
    this.starting = false;
    this.gameOverEmitted = false;
    this.engine = new MemoryHeistEngine(this.seed);
    this.engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);

    this.root = document.createElement("div");
    this.root.className = "memory-heist-root ac-game-surface";
    this.root.style.cssText =
      `position:relative;width:100%;height:100%;display:flex;flex-direction:column;background:${HEIST_COLORS.bg};overflow:hidden;user-select:none;`;

    this.canvas = document.createElement("canvas");
    this.canvas.width = VIRTUAL_VIEWPORT.width;
    this.canvas.height = VIRTUAL_VIEWPORT.height;
    this.canvas.style.cssText =
      "flex:1;min-height:0;width:100%;height:100%;object-fit:contain;display:block;touch-action:none;";

    this.dock = document.createElement("div");
    this.dock.className = "heist-dock";
    this.dock.style.cssText =
      `display:flex;flex-wrap:wrap;gap:10px;justify-content:center;align-items:center;padding:12px 16px;min-height:76px;background:${HEIST_COLORS.surface};border-top:1px solid ${HEIST_COLORS.border};`;

    const title = document.createElement("div");
    title.className = "heist-title";
    title.textContent = "Memory Heist";
    this.root.appendChild(title);
    this.root.appendChild(this.canvas);
    this.root.appendChild(this.dock);
    this.container.appendChild(this.root);

    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Unable to initialize 2D context for Memory Heist");
    this.ctx = ctx;

    this.canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        if (this.destroyed) return;
        const rect = entries[0]?.contentRect;
        if (rect && (rect.width <= 0 || rect.height <= 0)) return;
        this.canvas.width = VIRTUAL_VIEWPORT.width;
        this.canvas.height = VIRTUAL_VIEWPORT.height;
        this.engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
        if (this.ready && typeof this.ctx.clearRect === "function") {
          this.engine.render(this.ctx);
        }
      });
      this.resizeObserver.observe(this.root);
    }

    this.loop = createFixedTimestepLoop({
      update: () => this.step(FIXED_TIMESTEP_SEC),
      render: () => this.renderFrame(),
    });

    this.dock.textContent = "Opening the case…";
  }

  public start(): void {
    if (this.destroyed || this.ready || this.starting) return;
    if (typeof Image === "undefined") {
      this.starting = true;
      this.countdownTimer = setTimeout(() => this.begin(), 3_500);
      return;
    }
    void this.startAfterArt();
  }

  private async startAfterArt(retry = false): Promise<void> {
    this.starting = true;
    this.dock.textContent = "Loading artwork…";
    const engine = this.engine;
    const loaded = await (retry ? engine.retryArtwork() : engine.loadArtwork());
    if (this.destroyed || engine !== this.engine) return;
    this.starting = false;
    if (!loaded) {
      const message = document.createElement("span");
      message.textContent = "The artwork could not load.";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ac-btn ac-btn--primary";
      button.textContent = "Retry";
      button.addEventListener("click", () => { void this.startAfterArt(true); }, { once: true });
      this.dock.replaceChildren(message, button);
      return;
    }
    this.begin();
  }

  private begin(): void {
    if (this.countdownTimer !== null) clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
    this.starting = false;
    if (this.destroyed || this.ready) return;
    this.ready = true;
    this.lastRenderedQuestionKey = "";
    this.syncDock();
    this.loop.start();
  }

  public pause(): void {
    this.loop?.stop();
  }

  public resume(): void {
    if (this.ready && !this.destroyed && !this.gameOverEmitted) {
      this.loop?.start();
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.countdownTimer !== null) clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
    this.loop?.stop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.canvas?.removeEventListener("pointerdown", this.onCanvasPointerDown);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.root?.remove();
  }

  private step(dtSec: number): void {
    const input: MemoryHeistInput = {
      moveLeft: this.heldKeys.left,
      moveRight: this.heldKeys.right,
      moveUp: this.heldKeys.up,
      moveDown: this.heldKeys.down,
      selectOption: this.pendingSelect,
      pinX: this.pendingPin?.x ?? null,
      pinY: this.pendingPin?.y ?? null,
      confirmPin: this.pendingConfirmPin,
    };
    this.pendingSelect = null;
    this.pendingPin = null;
    this.pendingConfirmPin = false;

    this.engine.update(dtSec, input);
    this.syncDock();

    if (this.engine.gameOver && !this.gameOverEmitted) {
      this.gameOverEmitted = true;
      this.loop.stop();
      const detail = {
        practiceSummary: {
          correct: this.engine.correctCount,
          total: this.engine.totalRounds,
          points: this.engine.practiceRecords.reduce((sum, item) => sum + item.points, 0),
        },
        score: this.engine.score,
        reason: "completed",
        durationMs: Math.round(this.engine.tickCount * (1000 / 60)),
        seed: this.seed,
      };
      this.dispatchEvent(new CustomEvent<GameOverPayload>("gameOver", { detail }));
    }
  }

  private renderFrame(): void {
    if (this.destroyed) return;
    this.engine.render(this.ctx);
  }

  private syncDock(): void {
    if (!this.dock) return;
    const q: MemoryHeistQuestionPublic | null = this.engine.getPracticeQuestion();
    const key = `${this.engine.phase}:${this.engine.roundIndex}:${this.engine.sceneVariant}:${this.engine.revealVariant}:${q?.kind ?? "none"}:${Boolean(this.engine.lockedAnswer)}`;
    if (key === this.lastRenderedQuestionKey) return;
    this.lastRenderedQuestionKey = key;

    this.dock.textContent = "";
    if (this.engine.phase === "observe") {
      const hint = document.createElement("span");
      hint.style.cssText = `color:${HEIST_COLORS.textMuted};font-size:14px;font-weight:600;`;
      hint.textContent =
        this.engine.sceneVariant === "before"
          ? "Study the first view."
          : this.engine.sceneVariant === "after"
            ? "Look for what changed."
            : "Study the people, valuables and diamond.";
      this.dock.appendChild(hint);
      return;
    }

    if (this.engine.phase === "question" && q) {
      const prompt = document.createElement("strong");
      prompt.className = "heist-prompt";
      prompt.textContent = q.prompt;
      this.dock.appendChild(prompt);
      if (q.kind === "diamond_location") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ac-btn ac-btn--primary";
        btn.style.cssText = "min-height:44px;min-width:220px;font-size:15px;font-weight:700;";
        btn.textContent = this.engine.lockedAnswer
          ? "Pin Locked!"
          : "Confirm pin";
        btn.disabled = Boolean(this.engine.lockedAnswer);
        btn.addEventListener("click", () => {
          this.pendingConfirmPin = true;
        });
        this.dock.appendChild(btn);
        return;
      }

      if (q.options) {
        q.options.forEach((opt, idx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ac-btn ac-btn--secondary";
          btn.style.cssText =
            "min-height:48px;min-width:0;flex:1 1 138px;max-width:280px;padding:10px 8px;font-size:15px;font-weight:700;";
          btn.textContent = `${idx + 1}. ${opt}`;
          btn.disabled = Boolean(this.engine.lockedAnswer);
          btn.addEventListener("click", () => {
            this.pendingSelect = idx;
          });
          this.dock.appendChild(btn);
        });
      }
      return;
    }

    const status = document.createElement("span");
    status.style.cssText = `color:${HEIST_COLORS.emeraldLight};font-size:14px;font-weight:700;`;
    status.textContent =
      this.engine.phase === "reveal"
        ? `Round ${this.engine.roundIndex + 1} complete — ${this.engine.correctCount}/${this.engine.roundIndex + 1} accurate (${this.mode} mode)`
        : `Final Accuracy: ${this.engine.correctCount}/${this.engine.totalRounds}`;
    this.dock.appendChild(status);
    if (this.engine.phase === "reveal") {
      const reveal = this.engine.activeReveal;
      if (reveal?.revealSceneAfter) {
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "ac-btn ac-btn--secondary";
        toggle.textContent = this.engine.revealVariant === "before" ? "Show second view" : "Show first view";
        toggle.addEventListener("click", () => {
          this.engine.revealVariant = this.engine.revealVariant === "before" ? "after" : "before";
          this.syncDock();
        });
        this.dock.appendChild(toggle);
      }
      const next = document.createElement("button");
      next.type = "button";
      next.className = "ac-btn ac-btn--primary";
      next.textContent = this.engine.roundIndex + 1 === this.engine.totalRounds ? "See results" : "Next round";
      next.addEventListener("click", () => {
        this.engine.skipReveal();
        this.syncDock();
      });
      this.dock.appendChild(next);
    }
  }
}

const createMemoryHeistModule: GameModuleFactory = () => new MemoryHeistModule();
export default createMemoryHeistModule;

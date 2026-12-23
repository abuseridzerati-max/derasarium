import {
  createFixedTimestepLoop,
  FIXED_TIMESTEP_SEC,
  VIRTUAL_VIEWPORT,
  type FixedTimestepLoop,
  type GameMode,
  type GameModule,
  type GameModuleFactory,
  type GameOverPayload,
  type PracticeOutcome,
} from "@derasarium/shared";
import { PrismDropEngine, type PrismDropInput } from "./engine";

const COUNTDOWN_STEPS = ["3", "2", "1", "GO!"];
const COUNTDOWN_STEP_MS = 700;
const DAS_DELAY_TICKS = 9;
const ARR_INTERVAL_TICKS = 3;

type ModuleState = "idle" | "countdown" | "running" | "paused" | "ended";

export class PrismDropModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private countdownEl: HTMLDivElement | null = null;
  private pauseOverlay: HTMLDivElement | null = null;

  private engine!: PrismDropEngine;
  private resizeObserver: ResizeObserver | null = null;

  private state: ModuleState = "idle";
  private fixedLoop: FixedTimestepLoop | null = null;
  private runStartTime = 0;
  private countdownTimeoutId: ReturnType<typeof setTimeout> | null = null;

  private seed = 0;
  private mode: GameMode = "practice";

  // Held directional state for crisp DAS/ARR horizontal movement & soft drop
  private heldLeft = false;
  private heldRight = false;
  private heldSoftDrop = false;
  private leftHoldTicks = 0;
  private rightHoldTicks = 0;

  // Discrete one-shot pulses consumed on the next fixed tick
  private pulses: PrismDropInput = {
    moveLeft: false,
    moveRight: false,
    softDrop: false,
    hardDrop: false,
    rotateCw: false,
    rotateCcw: false,
    holdPiece: false,
  };

  private clearInputs = () => {
    this.heldLeft = false;
    this.heldRight = false;
    this.heldSoftDrop = false;
    this.leftHoldTicks = 0;
    this.rightHoldTicks = 0;
    this.pulses = {
      moveLeft: false,
      moveRight: false,
      softDrop: false,
      hardDrop: false,
      rotateCw: false,
      rotateCcw: false,
      holdPiece: false,
    };
  };

  private syncCanvasResolution() {
    if (!this.canvas) return;
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const targetW = Math.round(VIRTUAL_VIEWPORT.width * dpr);
    const targetH = Math.round(VIRTUAL_VIEWPORT.height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    if (this.state !== "running") return;
    if (e.code === "ArrowLeft" || e.code === "KeyA") {
      e.preventDefault();
      if (!this.heldLeft) {
        this.heldLeft = true;
        this.leftHoldTicks = 0;
        this.pulses.moveLeft = true;
      }
    } else if (e.code === "ArrowRight" || e.code === "KeyD") {
      e.preventDefault();
      if (!this.heldRight) {
        this.heldRight = true;
        this.rightHoldTicks = 0;
        this.pulses.moveRight = true;
      }
    } else if (e.code === "ArrowDown" || e.code === "KeyS") {
      e.preventDefault();
      this.heldSoftDrop = true;
    } else if (!e.repeat && (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "KeyX")) {
      e.preventDefault();
      this.pulses.rotateCw = true;
    } else if (!e.repeat && e.code === "KeyZ") {
      e.preventDefault();
      this.pulses.rotateCcw = true;
    } else if (!e.repeat && e.code === "Space") {
      e.preventDefault();
      this.pulses.hardDrop = true;
    } else if (!e.repeat && (e.code === "KeyC" || e.code === "ShiftLeft" || e.code === "ShiftRight")) {
      e.preventDefault();
      this.pulses.holdPiece = true;
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") {
      this.heldLeft = false;
      this.leftHoldTicks = 0;
    } else if (e.code === "ArrowRight" || e.code === "KeyD") {
      this.heldRight = false;
      this.rightHoldTicks = 0;
    } else if (e.code === "ArrowDown" || e.code === "KeyS") {
      this.heldSoftDrop = false;
    }
  };

  private handleVisibilityChange = () => {
    if (document.hidden) {
      this.clearInputs();
      if (this.state === "running") {
        if (this.mode === "match") {
          this.endRun("backgrounded");
          this.dispatchEvent(new CustomEvent("visibilityHidden", { detail: { matchForfeited: true } }));
        } else {
          this.pause();
        }
      }
    }
  };

  private createTouchButton(
    label: string,
    ariaLabel: string,
    onPress: () => void,
    onRelease?: () => void,
    extraClass = "",
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ac-touch-btn ${extraClass}`.trim();
    btn.textContent = label;
    btn.style.cssText = "min-width:52px;min-height:48px;border-radius:10px;font-size:15px;font-weight:700;";
    if (typeof btn.setAttribute === "function") {
      btn.setAttribute("aria-label", ariaLabel);
    }

    const release = () => {
      btn.classList?.remove("is-pressed");
      onRelease?.();
    };

    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        btn.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      btn.classList?.add("is-pressed");
      if (this.state === "running") {
        onPress();
      }
    });
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("lostpointercapture", release);

    return btn;
  }

  init(container: HTMLElement, mode: GameMode, _opponentSocket: WebSocket | null, seed: number): void {
    this.seed = seed;
    this.mode = mode;
    this.engine = new PrismDropEngine(this.seed);

    this.root = document.createElement("div");
    this.root.className = "prism-drop-root ac-game-surface";
    this.root.style.cssText =
      "position:relative;width:100%;height:100%;background:#070a10;overflow:hidden;display:flex;flex-direction:column;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none;";

    this.canvas = document.createElement("canvas");
    this.canvas.style.cssText =
      "display:block;flex:1;min-height:0;width:100%;height:100%;object-fit:contain;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none;";
    this.ctx = this.canvas.getContext("2d");

    this.countdownEl = document.createElement("div");
    this.countdownEl.style.cssText =
      "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);font-family:sans-serif;font-size:72px;font-weight:bold;color:#10b981;display:none;pointer-events:none;";

    this.pauseOverlay = document.createElement("div");
    this.pauseOverlay.style.cssText =
      "position:absolute;top:0;left:0;width:100%;height:100%;background:rgba(7,10,16,0.85);display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;color:#fff;z-index:10;";
    this.pauseOverlay.innerHTML = `<h2 style="font-size:36px;margin:0;">GAME PAUSED</h2>`;
    const resumeBtn = document.createElement("button");
    resumeBtn.textContent = "RESUME";
    resumeBtn.style.cssText =
      "padding:12px 24px;min-height:44px;font-size:18px;font-weight:bold;background:#10b981;color:#070a10;border:none;border-radius:6px;cursor:pointer;";
    resumeBtn.onclick = () => this.resume();
    this.pauseOverlay.appendChild(resumeBtn);

    const touchDock = document.createElement("div");
    touchDock.className = "ac-touch-dock ac-touch-dock--hopper";
    touchDock.style.cssText = "display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:8px;";
    if (typeof touchDock.setAttribute === "function") {
      touchDock.setAttribute("aria-label", "Touch controls");
    }
    touchDock.appendChild(
      this.createTouchButton(
        "◀",
        "Move Left",
        () => {
          this.heldLeft = true;
          this.leftHoldTicks = 0;
          this.pulses.moveLeft = true;
        },
        () => {
          this.heldLeft = false;
          this.leftHoldTicks = 0;
        },
      ),
    );
    touchDock.appendChild(
      this.createTouchButton(
        "▶",
        "Move Right",
        () => {
          this.heldRight = true;
          this.rightHoldTicks = 0;
          this.pulses.moveRight = true;
        },
        () => {
          this.heldRight = false;
          this.rightHoldTicks = 0;
        },
      ),
    );
    touchDock.appendChild(
      this.createTouchButton(
        "▼",
        "Soft Drop",
        () => {
          this.heldSoftDrop = true;
        },
        () => {
          this.heldSoftDrop = false;
        },
      ),
    );
    touchDock.appendChild(
      this.createTouchButton("↻", "Rotate", () => {
        this.pulses.rotateCw = true;
      }),
    );
    touchDock.appendChild(
      this.createTouchButton("HOLD", "Hold Piece", () => {
        this.pulses.holdPiece = true;
      }),
    );
    touchDock.appendChild(
      this.createTouchButton(
        "DROP",
        "Hard Drop",
        () => {
          this.pulses.hardDrop = true;
        },
        undefined,
        "ac-touch-btn--fire",
      ),
    );

    this.root.appendChild(this.canvas);
    this.root.appendChild(this.countdownEl);
    this.root.appendChild(touchDock);
    this.root.appendChild(this.pauseOverlay);
    container.appendChild(this.root);

    this.syncCanvasResolution();
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          this.syncCanvasResolution();
        }
      }
    });
    this.resizeObserver.observe(container);

    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.clearInputs);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  start(): void {
    if (this.state !== "idle") return;
    this.state = "countdown";
    this.runStartTime = performance.now();
    this.runCountdown(0);
  }

  private runCountdown(stepIndex: number) {
    if (!this.countdownEl) return;
    if (stepIndex >= COUNTDOWN_STEPS.length) {
      this.countdownEl.style.display = "none";
      this.beginRun();
      return;
    }
    this.countdownEl.style.display = "block";
    this.countdownEl.textContent = COUNTDOWN_STEPS[stepIndex];
    this.countdownTimeoutId = setTimeout(() => this.runCountdown(stepIndex + 1), COUNTDOWN_STEP_MS);
  }

  private beginRun() {
    this.state = "running";
    this.runStartTime = performance.now();
    this.engine.reset();
    this.fixedLoop = createFixedTimestepLoop({
      update: (tick) => this.tick(tick),
      render: () => this.render(),
    });
    this.fixedLoop.start();
  }

  private tick(_tick: number) {
    let moveLeft = Boolean(this.pulses.moveLeft);
    let moveRight = Boolean(this.pulses.moveRight);

    if (this.heldLeft && !this.heldRight) {
      this.leftHoldTicks++;
      if (
        this.leftHoldTicks >= DAS_DELAY_TICKS &&
        (this.leftHoldTicks - DAS_DELAY_TICKS) % ARR_INTERVAL_TICKS === 0
      ) {
        moveLeft = true;
      }
    } else {
      this.leftHoldTicks = 0;
    }

    if (this.heldRight && !this.heldLeft) {
      this.rightHoldTicks++;
      if (
        this.rightHoldTicks >= DAS_DELAY_TICKS &&
        (this.rightHoldTicks - DAS_DELAY_TICKS) % ARR_INTERVAL_TICKS === 0
      ) {
        moveRight = true;
      }
    } else {
      this.rightHoldTicks = 0;
    }

    const frameInput: PrismDropInput = {
      moveLeft,
      moveRight,
      softDrop: this.heldSoftDrop,
      hardDrop: Boolean(this.pulses.hardDrop),
      rotateCw: Boolean(this.pulses.rotateCw),
      rotateCcw: Boolean(this.pulses.rotateCcw),
      holdPiece: Boolean(this.pulses.holdPiece),
    };

    this.pulses.moveLeft = false;
    this.pulses.moveRight = false;
    this.pulses.hardDrop = false;
    this.pulses.rotateCw = false;
    this.pulses.rotateCcw = false;
    this.pulses.holdPiece = false;

    const result = this.engine.update(FIXED_TIMESTEP_SEC, frameInput);
    if (result === "collision") {
      this.endRun("collision", {
        game: "prism-drop",
        cause: this.engine.ticksRemaining <= 0 ? "time" : "top_out",
        linesCleared: this.engine.linesCleared,
      });
    }
  }

  private render() {
    if (this.ctx) this.engine.render(this.ctx);
  }

  private resume() {
    if (this.state !== "paused") return;
    this.state = "running";
    if (this.pauseOverlay) this.pauseOverlay.style.display = "none";
    this.fixedLoop?.start();
  }

  pause(): void {
    if (this.mode === "match") return;
    if (this.state !== "running") return;
    this.state = "paused";
    this.fixedLoop?.stop();
    if (this.pauseOverlay) this.pauseOverlay.style.display = "flex";
  }

  private endRun(reason: "collision" | "quit" | "backgrounded", practiceOutcome?: PracticeOutcome) {
    this.state = "ended";
    this.fixedLoop?.stop();
    if (this.pauseOverlay) this.pauseOverlay.style.display = "none";

    const payload: GameOverPayload = {
      score: this.engine.score,
      reason,
      ...(this.mode === "practice" && practiceOutcome ? { practiceOutcome } : {}),
      durationMs: Math.round(performance.now() - this.runStartTime),
      seed: this.seed,
    };
    this.dispatchEvent(new CustomEvent("gameOver", { detail: payload }));
  }

  destroy(): void {
    this.fixedLoop?.stop();
    this.fixedLoop = null;
    if (this.countdownTimeoutId !== null) {
      clearTimeout(this.countdownTimeoutId);
      this.countdownTimeoutId = null;
    }
    this.clearInputs();
    this.resizeObserver?.disconnect();
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.clearInputs);
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.root?.remove();
  }
}

const createPrismDropModule: GameModuleFactory = () => new PrismDropModule();
export default createPrismDropModule;

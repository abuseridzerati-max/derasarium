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
import { clientPointToGoalNormalized } from "./constants";
import { PenaltyClashEngine, type PenaltyClashLocalInput } from "./engine";

const COUNTDOWN_STEPS = ["3", "2", "1", "KICK!"];
const COUNTDOWN_STEP_MS = 700;

type ModuleState = "idle" | "countdown" | "running" | "paused" | "ended";

const DIVE_KEY_MAP: Readonly<Record<string, { x: number; y: number }>> = {
  KeyQ: { x: -0.82, y: 0.82 },
  KeyE: { x: 0.82, y: 0.82 },
  KeyA: { x: -0.82, y: 0.45 },
  KeyD: { x: 0.82, y: 0.45 },
  KeyZ: { x: -0.82, y: 0.14 },
  KeyC: { x: 0.82, y: 0.14 },
  KeyW: { x: 0, y: 0.82 },
  KeyS: { x: 0, y: 0.2 },
};

export class PenaltyClashModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private countdownEl: HTMLDivElement | null = null;
  private pauseOverlay: HTMLDivElement | null = null;

  private engine!: PenaltyClashEngine;
  private resizeObserver: ResizeObserver | null = null;

  private state: ModuleState = "idle";
  private fixedLoop: FixedTimestepLoop | null = null;
  private runStartTime = 0;
  private countdownTimeoutId: ReturnType<typeof setTimeout> | null = null;

  private seed = 0;
  private mode: GameMode = "practice";

  private held = {
    aimLeft: false,
    aimRight: false,
    aimUp: false,
    aimDown: false,
    chargeHeld: false,
  };

  private pointerGoal: { x: number; y: number } | null = null;
  private pulses = {
    timingTap: false,
    diveTrigger: false,
    diveX: 0,
    diveY: 0.45,
    skipReplay: false,
    replayLast: false,
  };

  private clearInputs = () => {
    this.held = { aimLeft: false, aimRight: false, aimUp: false, aimDown: false, chargeHeld: false };
    this.pulses = { timingTap: false, diveTrigger: false, diveX: 0, diveY: 0.45, skipReplay: false, replayLast: false };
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

    if (this.engine.phase === "replay" && (e.code === "Space" || e.code === "Enter")) {
      e.preventDefault();
      this.pulses.skipReplay = true;
      return;
    }

    if (this.engine.phase === "result" && e.code === "KeyR" && !e.repeat) {
      e.preventDefault();
      this.pulses.replayLast = true;
      return;
    }

    // Keeping dive shortcuts during flight (or pre-commit with Shift + dive key)
    if (this.engine.keeperSeat === "p1" && this.engine.phase === "flight") {
      const preset = DIVE_KEY_MAP[e.code];
      if (preset) {
        e.preventDefault();
        this.pulses.diveTrigger = true;
        this.pulses.diveX = preset.x;
        this.pulses.diveY = preset.y;
        return;
      }
      if (e.code === "ArrowLeft") {
        e.preventDefault();
        this.pulses.diveTrigger = true;
        this.pulses.diveX = -0.82;
        this.pulses.diveY = 0.5;
        return;
      }
      if (e.code === "ArrowRight") {
        e.preventDefault();
        this.pulses.diveTrigger = true;
        this.pulses.diveX = 0.82;
        this.pulses.diveY = 0.5;
        return;
      }
      if (e.code === "ArrowUp") {
        e.preventDefault();
        this.pulses.diveTrigger = true;
        this.pulses.diveX = this.engine.keeperStanceX;
        this.pulses.diveY = 0.84;
        return;
      }
      if (e.code === "ArrowDown") {
        e.preventDefault();
        this.pulses.diveTrigger = true;
        this.pulses.diveX = this.engine.keeperStanceX;
        this.pulses.diveY = 0.14;
        return;
      }
    }

    if (e.code === "ArrowLeft" || e.code === "KeyA") {
      e.preventDefault();
      this.held.aimLeft = true;
    } else if (e.code === "ArrowRight" || e.code === "KeyD") {
      e.preventDefault();
      this.held.aimRight = true;
    } else if (e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      this.held.aimUp = true;
    } else if (e.code === "ArrowDown" || e.code === "KeyS") {
      e.preventDefault();
      this.held.aimDown = true;
    } else if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      if (this.engine.shooterSeat === "p1" && this.engine.phase === "aiming") {
        if (this.engine.shootSubStage === "timing_bar") {
          if (!e.repeat) this.pulses.timingTap = true;
        } else {
          this.held.chargeHeld = true;
        }
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") this.held.aimLeft = false;
    else if (e.code === "ArrowRight" || e.code === "KeyD") this.held.aimRight = false;
    else if (e.code === "ArrowUp" || e.code === "KeyW") this.held.aimUp = false;
    else if (e.code === "ArrowDown" || e.code === "KeyS") this.held.aimDown = false;
    else if (e.code === "Space" || e.code === "Enter") this.held.chargeHeld = false;
  };

  private handleCanvasPointerMove = (e: PointerEvent) => {
    if (this.state !== "running" || !this.canvas) return;
    const pt = clientPointToGoalNormalized(this.canvas.getBoundingClientRect(), e.clientX, e.clientY);
    if (pt) {
      this.pointerGoal = { x: pt.nx, y: pt.ny };
    }
  };

  private handleCanvasPointerDown = (e: PointerEvent) => {
    if (this.state !== "running" || !this.canvas) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();

    if (this.engine.phase === "replay") {
      this.pulses.skipReplay = true;
      return;
    }

    const pt = clientPointToGoalNormalized(this.canvas.getBoundingClientRect(), e.clientX, e.clientY);
    if (pt) {
      this.pointerGoal = { x: pt.nx, y: pt.ny };
    }

    if (this.engine.shooterSeat === "p1" && this.engine.phase === "aiming") {
      if (this.engine.shootSubStage === "timing_bar") {
        this.pulses.timingTap = true;
      } else {
        this.held.chargeHeld = true;
      }
    } else if (this.engine.keeperSeat === "p1" && (this.engine.phase === "flight" || this.engine.phase === "aiming")) {
      if (pt) {
        this.pulses.diveTrigger = true;
        this.pulses.diveX = pt.nx;
        this.pulses.diveY = pt.ny;
      }
    }
  };

  private handleCanvasPointerUp = () => {
    this.held.chargeHeld = false;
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

  private createTouchBtn(
    label: string,
    ariaLabel: string,
    onDown: () => void,
    onUp?: () => void,
    extraClass = "",
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ac-touch-btn ${extraClass}`.trim();
    btn.textContent = label;
    btn.style.cssText = "min-width:60px;min-height:48px;border-radius:10px;font-size:14px;font-weight:700;";
    if (typeof btn.setAttribute === "function") {
      btn.setAttribute("aria-label", ariaLabel);
    }
    const release = () => {
      btn.classList?.remove("is-pressed");
      onUp?.();
    };
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        btn.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
      btn.classList?.add("is-pressed");
      if (this.state === "running") onDown();
    });
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("lostpointercapture", release);
    return btn;
  }

  init(container: HTMLElement, mode: GameMode, _opponentSocket: WebSocket | null, seed: number): void {
    this.seed = seed;
    this.mode = mode;
    this.engine = new PenaltyClashEngine(this.seed);

    this.root = document.createElement("div");
    this.root.className = "penalty-clash-root ac-game-surface";
    this.root.style.cssText =
      "position:relative;width:100%;height:100%;background:#070a10;overflow:hidden;display:flex;flex-direction:column;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none;";

    this.canvas = document.createElement("canvas");
    this.canvas.style.cssText =
      "display:block;flex:1;min-height:0;width:100%;height:100%;object-fit:contain;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none;cursor:crosshair;";
    this.ctx = this.canvas.getContext("2d");

    this.canvas.addEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas.addEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas.addEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas.addEventListener("pointercancel", this.handleCanvasPointerUp);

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
      this.createTouchBtn(
        "◀",
        "Move Left",
        () => {
          this.held.aimLeft = true;
        },
        () => {
          this.held.aimLeft = false;
        },
      ),
    );
    touchDock.appendChild(
      this.createTouchBtn(
        "▶",
        "Move Right",
        () => {
          this.held.aimRight = true;
        },
        () => {
          this.held.aimRight = false;
        },
      ),
    );
    touchDock.appendChild(
      this.createTouchBtn(
        "SHOOT / TIME",
        "Charge Shot or Lock Timing",
        () => {
          if (this.engine.phase === "replay") {
            this.pulses.skipReplay = true;
          } else if (this.engine.shootSubStage === "timing_bar") {
            this.pulses.timingTap = true;
          } else {
            this.held.chargeHeld = true;
          }
        },
        () => {
          this.held.chargeHeld = false;
        },
        "ac-touch-btn--fire",
      ),
    );
    touchDock.appendChild(
      this.createTouchBtn("REPLAY", "Replay Last Kick", () => {
        this.pulses.replayLast = true;
      }),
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
    const input: PenaltyClashLocalInput = {
      aimLeft: this.held.aimLeft,
      aimRight: this.held.aimRight,
      aimUp: this.held.aimUp,
      aimDown: this.held.aimDown,
      pointerGoalX: this.pointerGoal?.x,
      pointerGoalY: this.pointerGoal?.y,
      chargeHeld: this.held.chargeHeld,
      timingTap: this.pulses.timingTap,
      diveTrigger: this.pulses.diveTrigger,
      diveX: this.pulses.diveX,
      diveY: this.pulses.diveY,
      skipReplay: this.pulses.skipReplay,
      replayLast: this.pulses.replayLast,
    };

    this.pulses.timingTap = false;
    this.pulses.diveTrigger = false;
    this.pulses.skipReplay = false;
    this.pulses.replayLast = false;

    const result = this.engine.update(FIXED_TIMESTEP_SEC, input);
    if (result === "collision") {
      this.endRun("collision", {
        game: "penalty-clash",
        won: this.engine.winnerSeat === "p1",
        cause: this.engine.endReason,
        goals: this.engine.p1Goals,
        opponentGoals: this.engine.p2Goals,
        saves: this.engine.p1Saves,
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
    this.canvas?.removeEventListener("pointermove", this.handleCanvasPointerMove);
    this.canvas?.removeEventListener("pointerdown", this.handleCanvasPointerDown);
    this.canvas?.removeEventListener("pointerup", this.handleCanvasPointerUp);
    this.canvas?.removeEventListener("pointercancel", this.handleCanvasPointerUp);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.clearInputs);
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.root?.remove();
  }
}

const createPenaltyClashModule: GameModuleFactory = () => new PenaltyClashModule();
export default createPenaltyClashModule;

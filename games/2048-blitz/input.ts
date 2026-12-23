export type Dir = "up" | "down" | "left" | "right";

const KEYS: Readonly<Record<string, Dir>> = {
  ArrowUp: "up", w: "up",
  ArrowDown: "down", s: "down",
  ArrowLeft: "left", a: "left",
  ArrowRight: "right", d: "right",
};

interface Swipe {
  id: number;
  x: number;
  y: number;
  threshold: number;
  consumed: boolean;
}

export class BlitzInput {
  private readonly listeners = new AbortController();
  private swipe: Swipe | undefined;

  constructor(board: HTMLElement, move: (direction: Dir) => void, mute: () => void, blocked: () => boolean, canMove: () => boolean) {
    const signal = this.listeners.signal;
    window.addEventListener("keydown", (event) => {
      if (blocked() || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role='textbox'], dialog"))) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key === "m" && !event.repeat) {
        event.preventDefault();
        mute();
      }
      if (canMove() && Object.hasOwn(KEYS, key)) {
        event.preventDefault();
        if (!event.repeat) move(KEYS[key]);
      }
    }, { signal });

    board.addEventListener("pointerdown", (event) => {
      if (blocked() || !canMove() || this.swipe || event.button !== 0 || event.isPrimary === false) return;
      const threshold = Math.max(12, Math.min(30, board.clientWidth * .065));
      this.swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, threshold, consumed: false };
      board.setPointerCapture?.(event.pointerId);
    }, { signal });
    const readSwipe = (event: PointerEvent) => {
      const swipe = this.swipe;
      if (!swipe || swipe.id !== event.pointerId || swipe.consumed || blocked() || !canMove()) return;
      const dx = event.clientX - swipe.x;
      const dy = event.clientY - swipe.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < swipe.threshold) return;
      swipe.consumed = true;
      move(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down"));
    };
    const endSwipe = (event: PointerEvent) => {
      if (this.swipe?.id === event.pointerId) this.swipe = undefined;
    };
    board.addEventListener("pointermove", readSwipe, { signal });
    board.addEventListener("pointerup", (event) => {
      readSwipe(event);
      endSwipe(event);
    }, { signal });
    board.addEventListener("pointercancel", endSwipe, { signal });
    board.addEventListener("lostpointercapture", endSwipe, { signal });
    window.addEventListener("blur", () => { this.swipe = undefined; }, { signal });
  }

  dispose(): void {
    this.listeners.abort();
  }
}

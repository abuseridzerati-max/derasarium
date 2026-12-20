import type { GameMode, GameModule, GameModuleFactory } from "@derasarium/shared";

/**
 * Minimal GameModule bridge for PeakGuess.
 * PeakGuess is 100% server-authoritative (no answer dataset ever ships to the browser):
 * - 1v1 matches are hosted by `PeakGuessMatch.tsx` over Socket.IO (`peakguess:*`).
 * - Solo Practice is hosted by `PeakGuessPractice.tsx` over `/api/peakguess/practice/*`.
 */
export class PeakGuessModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null;

  init(container: HTMLElement, _mode: GameMode, _opponentSocket: WebSocket | null, _seed: number): void {
    this.destroy();
    const root = document.createElement("div");
    root.style.cssText = "width:100%;height:100%;background:#070a10;";
    container.appendChild(root);
    this.root = root;
  }

  start(): void {
    // Hosted directly by PeakGuessMatch / PeakGuessPractice React components.
  }

  pause(): void {
    // No-op: round timers are server-authoritative.
  }

  destroy(): void {
    this.root?.remove();
    this.root = null;
  }
}

export const createPeakGuessModule: GameModuleFactory = () => new PeakGuessModule();

export default createPeakGuessModule;

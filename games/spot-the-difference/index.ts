import type { GameMode, GameModule, GameModuleFactory } from "@derasarium/shared";

/**
 * Minimal GameModule bridge for Spot the Difference.
 * Spot is 100% server-authoritative (no answer dataset ever ships to the browser):
 * - 1v1 matches are hosted by `SpotMatch.tsx` over Socket.IO (`spot:*`).
 * - Solo Practice is hosted by `SpotPractice.tsx` over `/api/spot-the-difference/practice/*`.
 */
export class SpotModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null;

  init(container: HTMLElement, _mode: GameMode, _opponentSocket: WebSocket | null, _seed: number): void {
    this.destroy();
    const root = document.createElement("div");
    root.style.cssText = "width:100%;height:100%;background:#070a10;";
    container.appendChild(root);
    this.root = root;
  }

  start(): void {
    // Hosted directly by SpotMatch / SpotPractice React components.
  }

  pause(): void {
    // No-op: round timers are server-authoritative.
  }

  destroy(): void {
    this.root?.remove();
    this.root = null;
  }
}

export const createSpotModule: GameModuleFactory = () => new SpotModule();

export default createSpotModule;

import type { GameMode, GameModule, GameModuleFactory } from "@derasarium/shared";

/**
 * Minimal GameModule bridge for LexiDuel.
 * LexiDuel is 100% server-authoritative (no target words or dictionary ever run in the browser):
 * - 1v1 matches are hosted by `LexiDuelMatch.tsx` over Socket.IO (`lexiduel:*`).
 * - Solo Practice is hosted by `LexiDuelPractice.tsx` over `/api/lexiduel/practice/*`.
 */
export class LexiDuelModule extends EventTarget implements GameModule {
  private root: HTMLDivElement | null = null;

  init(container: HTMLElement, _mode: GameMode, _opponentSocket: WebSocket | null, _seed: number): void {
    this.destroy();
    const root = document.createElement("div");
    root.style.cssText = "width:100%;height:100%;background:#070a10;";
    container.appendChild(root);
    this.root = root;
  }

  start(): void {
    // Hosted directly by LexiDuelMatch / LexiDuelPractice React components.
  }

  pause(): void {
    // No-op: timers are server-authoritative.
  }

  destroy(): void {
    this.root?.remove();
    this.root = null;
  }
}

export const createLexiDuelModule: GameModuleFactory = () => new LexiDuelModule();

export default createLexiDuelModule;

// Exercise real module initialization, ResizeObserver callbacks and teardown.
// Engine-only tests cannot detect a host passing physical pixels into physics.
import { VIRTUAL_VIEWPORT, type GameOverPayload } from '@derasarium/shared';
import { describePracticeResult, isPracticeAbandoned } from '../packages/client/src/game-loader/practiceResult';
import { PrismDropModule } from '../games/prism-drop';
import { PrismDropEngine } from '../games/prism-drop/engine';
import { PenaltyClashModule } from '../games/penalty-clash';
import { PenaltyClashEngine } from '../games/penalty-clash/engine';
import { StackTowerModule } from '../games/stack-tower';
import { StackTowerEngine } from '../games/stack-tower/engine';
import { Blitz2048Module, BlitzRun } from '../games/2048-blitz';
import { Blitz2048Engine } from '../games/2048-blitz/engine';
import { NeonSnakeModule } from '../games/neon-snake';
import { NeonSnakeEngine } from '../games/neon-snake/engine';
import { GRID_COLS, MATCH_DURATION_TICKS as SNAKE_DURATION_TICKS } from '../games/neon-snake/constants';
import { MemoryHeistModule } from '../games/memory-heist';
import { MemoryHeistEngine } from '../games/memory-heist/engine';
import { BrickBreakerModule } from '../games/brick-breaker';
import { BrickBreakerEngine } from '../games/brick-breaker/engine';
import { BlitzChessModule } from '../games/blitz-chess';
import { BlitzChessEngine } from '../games/blitz-chess/engine';
import { Connect4Module } from '../games/connect-4';
import { Connect4Engine } from '../games/connect-4/engine';
import { CheckersModule } from '../games/checkers';
import { CheckersEngine } from '../games/checkers/engine';

let passed = 0, failed = 0;
function check(label: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  ok ? passed++ : failed++;
}

class ElementFixture extends EventTarget {
  style = { cssText: '', display: '' };
  children: ElementFixture[] = [];
  parent: ElementFixture | null = null;
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  width = 0; height = 0; textContent = ''; innerHTML = ''; className = '';
  constructor(readonly tagName = 'div') { super(); }
  appendChild(child: ElementFixture) { child.parent = this; this.children.push(child); return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  // A game may paint the arena while the countdown is visible.
  drawCount = 0;
  getContext() {
    return {
      canvas: this,
      save() {}, restore() {}, setTransform() {}, transform() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {},
      fill() {}, stroke() {}, fillText() {}, strokeRect() {},
      fillRect: () => { this.drawCount++; },
    };
  }
  findCanvas(): ElementFixture | undefined {
    if (this.tagName === 'canvas') return this;
    for (const child of this.children) {
      const canvas = child.findCanvas();
      if (canvas) return canvas;
    }
  }
  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
    if (!listener) return;
    const set = this.listeners.get(type) ?? new Set(); set.add(listener); this.listeners.set(type, set);
    super.addEventListener(type, listener);
  }
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
    if (!listener) return;
    this.listeners.get(type)?.delete(listener); super.removeEventListener(type, listener);
  }
  get listenerCount() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
}

const originals = new Map<string, PropertyDescriptor | undefined>();
function replaceGlobal(name: string, value: unknown) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const windowFixture = new ElementFixture();
const documentFixture = Object.assign(new ElementFixture(), { hidden: false, createElement: (tag: string) => new ElementFixture(tag) });
const timers = new Map<number, unknown>();
let nextTimer = 0;
const observers: ObserverFixture[] = [];
class ObserverFixture {
  connected = false;
  constructor(readonly callback: ResizeObserverCallback) { observers.push(this); }
  observe() { this.connected = true; }
  disconnect() { this.connected = false; }
  resize(width: number, height: number) {
    if (this.connected) this.callback([{ contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}

replaceGlobal('window', windowFixture);
replaceGlobal('document', documentFixture);
replaceGlobal('ResizeObserver', ObserverFixture);
replaceGlobal('setTimeout', (callback: unknown) => { const id = ++nextTimer; timers.set(id, callback); return id; });
replaceGlobal('clearTimeout', (id: number) => { timers.delete(id); });

try {
  for (const [name, Module, Engine] of [
    ['prism-drop', PrismDropModule, PrismDropEngine],
    ['penalty-clash', PenaltyClashModule, PenaltyClashEngine],
    ['stack-tower', StackTowerModule, StackTowerEngine],
    ['2048-blitz', Blitz2048Module, Blitz2048Engine],
    ['neon-snake', NeonSnakeModule, NeonSnakeEngine],
    ['memory-heist', MemoryHeistModule, MemoryHeistEngine],
    ['brick-breaker', BrickBreakerModule, BrickBreakerEngine],
    ['blitz-chess', BlitzChessModule, BlitzChessEngine],
    ['connect-4', Connect4Module, Connect4Engine],
    ['checkers', CheckersModule, CheckersEngine],
  ] as const) {
    const calls: number[][] = [];
    const prototype: { resize(width: number, height: number): void } = Engine.prototype;
    const originalResize = prototype.resize;
    prototype.resize = function(width: number, height: number) {
      calls.push([width, height]); originalResize.call(this, width, height);
    };
    const module = new Module();
    const container = new ElementFixture();
    try {
      module.init(container as unknown as HTMLElement, 'practice', null, 424242);
      const observer = observers.at(-1)!;
      const canvas = container.findCanvas()!;
      const canonical = () => calls.at(-1)?.[0] === VIRTUAL_VIEWPORT.width && calls.at(-1)?.[1] === VIRTUAL_VIEWPORT.height;
      check(`${name}: initialization uses canonical physics coordinates`, canonical());
      observer.resize(375, 812);
      check(`${name}: mobile resize preserves canonical physics coordinates`, canonical());
      observer.resize(2560, 1080);
      check(`${name}: ultrawide resize preserves canonical physics coordinates`, canonical());
      const beforeHidden = calls.length; observer.resize(0, 0);
      check(`${name}: hidden container does not resize physics`, calls.length === beforeHidden);
      check(`${name}: canvas backing dimensions remain 1280x720`, canvas.width === 1280 && canvas.height === 720);
      check(`${name}: canvas preserves contained presentation`, canvas.style.cssText.includes('object-fit:contain'));
      module.start();
      if (name === "neon-snake") check("Neon Snake draws its arena during countdown", canvas.drawCount > 0);
      check(`${name}: start schedules one countdown`, timers.size === 1);
      let detail: GameOverPayload | undefined;
      module.addEventListener('gameOver', (event) => { detail = (event as CustomEvent<GameOverPayload>).detail; });
      if (name === 'blitz-chess' || name === 'connect-4' || name === 'checkers') {
        // Fast-forward the player's clock and exercise the actual terminal tick.
        const practice = module as unknown as {
          engine: { whiteClockTicks?: number; p1ClockTicks?: number };
          tick(tick: number): void;
        };
        if (name === 'blitz-chess') practice.engine.whiteClockTicks = 1;
        else practice.engine.p1ClockTicks = 1;
        practice.tick(1);
        check(`${name}: the result reports a player timeout and retains its legacy reason`,
          !!detail && describePracticeResult(detail).headline === 'Your clock ran out' && detail.reason === 'collision');
      }
      if (name === '2048-blitz') {
        const practice = module as unknown as { run: BlitzRun; tick(): void };
        const board=Array.from({ length: 16 }, (_, index) => (index + Math.floor(index / 4)) % 2 ? 2 : 4);
        practice.run=new BlitzRun(424242,120000,board);
        practice.tick();
        // Flush the final-board hold.
        (timers.values().next().value as () => void)();
        check('2048 Blitz: a blocked board reports no moves and the highest tile',
          !!detail && describePracticeResult(detail).headline === 'No moves left' &&
          describePracticeResult(detail).summary === 'Highest tile 4');
      }
      if (name === 'neon-snake') {
        const practice = module as unknown as { engine: NeonSnakeEngine; tick(tick: number): void };
        practice.engine.snake[0].x = GRID_COLS - 1;
        practice.engine.stepIntervalTicks = 1;
        practice.engine.tickCount = SNAKE_DURATION_TICKS - 1;
        practice.tick(1);
        check('Neon Snake: a wall collision on the final tick takes precedence over the timer',
          !!detail && describePracticeResult(detail).headline === 'Hit the wall');
      }
      if (name === 'prism-drop') {
        const practice = module as unknown as { engine: PrismDropEngine; tick(tick: number): void };
        practice.engine.linesCleared = 18;
        practice.engine.ticksRemaining = 1;
        practice.tick(1);
        check('Prism Drop: the timer result includes the actual number of lines cleared',
          !!detail && describePracticeResult(detail).headline === 'Time up' &&
          describePracticeResult(detail).summary === '18 lines cleared');
      }
      if (name === "memory-heist") {
        let frame: FrameRequestCallback | undefined;
        replaceGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
        replaceGlobal('cancelAnimationFrame', () => { frame = undefined; });
        const render = MemoryHeistEngine.prototype.render;
        let left = 0;
        MemoryHeistEngine.prototype.render = function () { left = this.remainingMs; };
        try {
          (timers.values().next().value as () => void)();
          const t = performance.now();
          for (let i = 1; i <= 60; i++) frame?.(t + i * 1000 / 60);
          check("Memory Heist practice leaves seven seconds after one second of observation", Math.abs(left - 7000) < 40);
        } finally {
          MemoryHeistEngine.prototype.render = render;
        }
      }
      module.destroy();
      check(`${name}: destroy cancels countdown`, timers.size === 0);
      check(`${name}: destroy removes input listeners`, windowFixture.listenerCount === 0 && documentFixture.listenerCount === 0 && canvas.listenerCount === 0);
      check(`${name}: destroy removes DOM and disconnects observer`, container.children.length === 0 && !observer.connected);
    } finally {
      module.destroy(); prototype.resize = originalResize;
    }
  }
  const result = { reason: 'collision', score: 1230, durationMs: 1000, seed: 1 };
  check('Blitz Chess: a player win reports White checkmate',
    describePracticeResult({ ...result, practiceOutcome: { game: 'blitz-chess', outcome: 'player_win' } }).headline ===
    'Checkmate · White wins');
  check('Connect 4: a player win reports four in a row',
    describePracticeResult({ ...result, practiceOutcome: { game: 'connect-4', outcome: 'player_win' } }).headline ===
    'Four in a row · You win');
  check('Checkers: a loss without a capture finish reports the blocked side',
    describePracticeResult({ ...result, practiceOutcome: {
      game: 'checkers', outcome: 'opponent_win', allPiecesCaptured: false,
    } }).headline === 'Black wins · Red has no legal move');
  check('Penalty Clash: a shootout result shows goals separately from points',
    describePracticeResult({ ...result, practiceOutcome: {
      game: 'penalty-clash', won: true, cause: 'early_clinch', goals: 4, opponentGoals: 2, saves: 1,
    } }).headline === 'You won 4–2');
  check('Memory Heist: the completed result includes correct answers out of the full run',
    describePracticeResult({ ...result, reason: 'completed', practiceSummary: { correct: 2, total: 4, points: 1230 } }).summary ===
    '2 of 4 correct');
  check('Practice abandonment: quit and background events have distinct explanations and cannot count as finishes',
    describePracticeResult({ ...result, reason: 'quit' }).headline === 'You left the run' &&
    describePracticeResult({ ...result, reason: 'backgrounded' }).headline === 'Run ended when you left the tab' &&
    isPracticeAbandoned('quit') && isPracticeAbandoned('backgrounded'));
} finally {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
}
console.log(`Game module lifecycle: ${passed} PASS, ${failed} FAIL`);
if (failed) process.exitCode = 1;

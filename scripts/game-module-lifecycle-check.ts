// Exercise real module initialization, ResizeObserver callbacks and teardown.
// Engine-only tests cannot detect a host passing physical pixels into physics.
import { VIRTUAL_VIEWPORT } from '@derasarium/shared';
import { PrismDropModule } from '../games/prism-drop';
import { PrismDropEngine } from '../games/prism-drop/engine';
import { PenaltyClashModule } from '../games/penalty-clash';
import { PenaltyClashEngine } from '../games/penalty-clash/engine';
import { StackTowerModule } from '../games/stack-tower';
import { StackTowerEngine } from '../games/stack-tower/engine';
import { Blitz2048Module } from '../games/2048-blitz';
import { Blitz2048Engine } from '../games/2048-blitz/engine';
import { NeonSnakeModule } from '../games/neon-snake';
import { NeonSnakeEngine } from '../games/neon-snake/engine';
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
} finally {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
}
console.log(`Game module lifecycle: ${passed} PASS, ${failed} FAIL`);
if (failed) process.exitCode = 1;

export interface BlitzSlide {
  from: number;
  to: number;
  value: number;
  merged: boolean;
}

export interface TileFrame {
  board: number[];
  moves?: number;
  slides?: BlitzSlide[];
  spawn?: number;
}

const SIDE = 4;
const CELL_COUNT = SIDE * SIDE;
const SLIDE_MS = 96;
const tileSizes = (value: number) => value >= 10000 ? "wide" : value >= 1000 ? "long" : value >= 100 ? "medium" : "short";

function createDiv(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function animate(element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
  return element.animate?.(frames, options);
}

export class TileBoard {
  readonly element = createDiv("blitz-board");
  private readonly rack = createDiv("blitz-rack");
  private readonly wells: HTMLDivElement[] = [];
  private readonly layer = createDiv("blitz-tile-layer");
  private readonly effects = createDiv("blitz-effects");
  private tiles = new Map<number, HTMLDivElement>();
  private ghosts = new Set<HTMLDivElement>();
  private values: number[] = [];
  private moves: number | undefined;
  private reduced = false;
  private readonly reducePreference = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : undefined;

  constructor(host: HTMLElement) {
    this.rack.setAttribute("role", "grid");
    this.rack.setAttribute("aria-label", "2048 board");
    this.layer.setAttribute("aria-hidden", "true");
    this.effects.setAttribute("aria-hidden", "true");
    for (let row = 0; row < SIDE; row++) {
      const rowEl = createDiv("blitz-rack-row");
      rowEl.setAttribute("role", "row");
      for (let column = 0; column < SIDE; column++) {
        const cell = createDiv("blitz-well");
        cell.setAttribute("role", "gridcell");
        this.wells.push(cell);
        rowEl.append(cell);
      }
      this.rack.append(rowEl);
    }
    this.element.append(this.rack, this.layer, this.effects);
    host.append(this.element);
  }

  draw(frame: TileFrame, reduced: boolean): void {
    reduced ||= this.reducePreference?.matches === true;
    const before = this.values;
    const after = Array.from({ length: CELL_COUNT }, (_, i) => frame.board[i] || 0);
    const motionChanged = reduced !== this.reduced;
    this.reduced = reduced;
    if (!motionChanged && before.length && after.every((value, i) => value === before[i]) && this.moves === frame.moves) return;

    for (const ghost of this.ghosts) ghost.remove();
    this.ghosts.clear();
    const sequential = !reduced && frame.slides?.length && before.length &&
      (this.moves === undefined || frame.moves === undefined || frame.moves === this.moves + 1);
    const slides = sequential ? frame.slides ?? [] : [];
    if (!sequential) this.effects.replaceChildren();
    const destinations = new Map<number, HTMLDivElement>();
    const mergers = new Map<number, BlitzSlide[]>();
    const used = new Set<HTMLDivElement>();
    const span = this.wells[1].offsetLeft - this.wells[0].offsetLeft;

    for (const slide of slides) {
      if (slide.merged) {
        const incoming = mergers.get(slide.to) ?? [];
        incoming.push(slide);
        mergers.set(slide.to, incoming);
        continue;
      }
      const tile = this.tiles.get(slide.from);
      if (tile && before[slide.from] === slide.value && after[slide.to] === slide.value) {
        this.slide(tile, slide.from, slide.to, span);
        used.add(tile);
        destinations.set(slide.to, tile);
      }
    }

    for (const [index, incoming] of mergers) {
      for (const slide of incoming) {
        const tile = this.tiles.get(slide.from);
        if (tile && !used.has(tile) && before[slide.from] === slide.value) {
          used.add(tile);
          this.ghosts.add(tile);
          const travel = this.slide(tile, slide.from, index, span);
          if (travel) travel.onfinish = () => { tile.remove(); this.ghosts.delete(tile); };
          else { tile.remove(); this.ghosts.delete(tile); }
        }
      }
    }

    for (let i = 0; i < CELL_COUNT; i++) {
      const value = after[i];
      if (value !== before[i]) this.wells[i].setAttribute("aria-label", value ? String(value) : "Empty");
      if (!value || destinations.has(i)) continue;
      const prior = this.tiles.get(i);
      if (!mergers.has(i) && prior && !used.has(prior) && !this.ghosts.has(prior) && sequential && value === before[i]) {
        destinations.set(i, prior);
        used.add(prior);
        continue;
      }
      const tile = this.makeTile(i, value);
      destinations.set(i, tile);
      this.layer.append(tile);
      if (mergers.has(i)) this.merge(tile, i, value);
      else if (sequential && i === frame.spawn) this.spawn(tile);
    }

    for (const tile of this.tiles.values()) {
      if (!used.has(tile)) tile.remove();
    }
    this.tiles = destinations;
    this.values = after;
    this.moves = frame.moves;

  }

  private makeTile(index: number, value: number): HTMLDivElement {
    const tile = createDiv("blitz-tile");
    tile.dataset.tier = String(Math.min(value, 4096));
    tile.dataset.digits = tileSizes(value);
    this.place(tile, index);
    const number = document.createElement("span");
    number.textContent = String(value);
    tile.append(number);
    return tile;
  }

  private place(tile: HTMLElement, index: number): void {
    tile.style.setProperty("--blitz-col", String(index % SIDE));
    tile.style.setProperty("--blitz-row", String(Math.floor(index / SIDE)));
  }

  private slide(tile: HTMLDivElement, from: number, to: number, span: number): Animation | undefined {
    const existing = tile.getAnimations?.() ?? [];
    const x = (from % SIDE - to % SIDE) * span;
    const y = (Math.floor(from / SIDE) - Math.floor(to / SIDE)) * span;
    const transform = existing.length ? getComputedStyle(tile).transform : "none";
    for (const animation of existing) animation.cancel();
    this.place(tile, to);
    if (x === 0 && y === 0 && transform === "none") return undefined;
    return animate(tile, [
      { transform: `translate(${x}px, ${y}px) ${transform === "none" ? "" : transform}` },
      { transform: x ? "scaleX(.93)" : "scaleY(.93)", offset: .84 },
      { transform: "none" },
    ], { duration: SLIDE_MS, easing: "cubic-bezier(.16,.7,.25,1)" });
  }

  private spawn(tile: HTMLElement): void {
    animate(tile, [
      { transform: "scale(.3)", opacity: 0 },
      { transform: "scale(1.06)", opacity: 1, offset: .74 },
      { transform: "scale(1)", opacity: 1 },
    ], { duration: 126, delay: SLIDE_MS * .55, fill: "backwards", easing: "ease-out" });
  }

  private merge(tile: HTMLElement, index: number, value: number): void {
    animate(tile, [
      { transform: "scale(.88)", opacity: 0 },
      { transform: "scale(1.12)", opacity: 1, offset: .38 },
      { transform: "scale(1)", opacity: 1 },
    ], { duration: 170, delay: SLIDE_MS * .9, fill: "backwards", easing: "ease-out" });
    const burst = createDiv("blitz-burst");
    const points = document.createElement("span");
    points.className = "blitz-points";
    points.textContent = `+${value}`;
    this.place(burst, index);
    for (let ray = 0; ray < 6; ray++) {
      const spark = document.createElement("i");
      spark.style.setProperty("--blitz-rotate", `${ray * 60 + 12}deg`);
      burst.append(spark);
    }
    burst.append(points);
    this.effects.append(burst);
    const fade = animate(points, [
      { transform: "translateY(0) scale(.8)", opacity: 0 },
      { transform: "translateY(-8px) scale(1)", opacity: 1, offset: .18 },
      { transform: "translateY(-45px)", opacity: 0 },
    ], { delay: SLIDE_MS * .9, duration: 520, fill: "backwards" });
    if (fade) fade.onfinish = () => burst.remove();
    else burst.remove();
  }

  nudge(direction: "up" | "down" | "left" | "right"): void {
    if (this.reduced) return;
    const x = direction === "left" ? -4 : direction === "right" ? 4 : 0;
    const y = direction === "up" ? -4 : direction === "down" ? 4 : 0;
    this.layer.getAnimations?.().forEach(animation => animation.cancel());
    animate(this.layer, [
      { transform: "none" },
      { transform: `translate(${x}px,${y}px)`, offset: .25 },
      { transform: `translate(${-x / 2}px,${-y / 2}px)`, offset: .6 },
      { transform: "none" },
    ], { duration: 145 });
  }

  highlight(indices: number[]): void {
    const selected = new Set(indices);
    this.wells.forEach((well, index) => well.classList.toggle("blitz-well--hint", selected.has(index)));
    this.tiles.forEach((tile, index) => tile.classList.toggle("blitz-tile--hint", selected.has(index)));
  }

  dispose(): void {
    this.element.remove();
    this.ghosts.clear();
    this.tiles.clear();
  }
}

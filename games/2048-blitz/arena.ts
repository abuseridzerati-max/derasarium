import { BlitzAudio } from "./audio";
import { BlitzInput, type Dir } from "./input";
import { TileBoard, type BlitzSlide } from "./tiles";

export type { Dir } from "./input";

export interface BlitzArenaState {
  board: number[];
  score: number;
  bestTile: number;
  moves: number;
  invalid: number;
  merges: number;
  streak: number;
  bestStreak: number;
  bestMove: number;
  maxMerges: number;
  escaped: boolean;
  slides: BlitzSlide[];
  spawn: number;
  points: number;
  over: boolean;
  elapsed: number;
  cause?: "time" | "no_moves";
}

interface Actions {
  move: (dir: Dir) => void;
  pause?: () => void;
  undo?: () => void;
  hint?: () => void;
  restart?: () => void;
  next?: () => void;
}

interface Rival {
  name: string;
  score: number;
  bestTile: number;
  board: number[];
  finished: boolean;
}

interface Settings extends Record<VolumeKey, number> {
  motion: boolean;
  haptics: boolean;
  dpad: boolean;
  music: boolean;
  effects: boolean;
  muted: boolean;
}

type VolumeKey = "musicVolume" | "effectsVolume";

const VOLUME_LABELS = { musicVolume: "Music volume", effectsVolume: "Effects volume" } as const;
const MERGE_NAMES = ["", "", "Double merge", "Triple merge", "Quad merge"];
const UNRANKED_MODES = new Set(["Tutorial", "Training", "Daily retry", "Duel", "Tournament"]);

const SETTINGS_KEY = "derasarium.2048-blitz.settings";
const DIRECTIONS = { up: "↑", left: "←", down: "↓", right: "→" } as const;
const NUMBER = new Intl.NumberFormat("en");
const SETTINGS_LABELS = {
  motion: "Reduce motion", haptics: "Vibration", dpad: "Direction buttons", music: "Music", effects: "Sound effects",
} as const;
type ToggleKey = keyof typeof SETTINGS_LABELS | "muted";

function loadSettings(): Settings {
  const defaults: Settings = { motion: false, haptics: false, dpad: false, music: false, effects: true, muted: false, musicVolume: 65, effectsVolume: 85 };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings> | null;
    for (const key of [...Object.keys(SETTINGS_LABELS), "muted"] as ToggleKey[]) {
      const value = saved?.[key];
      if (typeof value === "boolean") defaults[key] = value;
    }
    for (const key of Object.keys(VOLUME_LABELS) as VolumeKey[]) {
      const value = saved?.[key];
      if (typeof value === "number" && Number.isFinite(value)) defaults[key] = Math.min(100, Math.max(0, Math.round(value)));
    }
  } catch {
    // These controls also work when browser storage is unavailable.
  }
  return defaults;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, content?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function text(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

function button(label: string, action: () => void): HTMLButtonElement {
  const node = element("button", "blitz-button", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function stat(parent: HTMLElement, label: string, className = ""): HTMLSpanElement {
  const cell = element("div", `blitz-stat ${className}`);
  const value = element("span", "blitz-stat-value", "0");
  cell.append(element("span", "blitz-stat-label", label), value);
  parent.append(cell);
  return value;
}

function timerText(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export class BlitzArena {
  private readonly host: HTMLElement;
  private readonly actions: Actions;
  private readonly root = element("div", "blitz-2048-root blitz-arena");
  private readonly layout = element("div", "blitz-layout");
  private readonly stage = element("div", "blitz-stage");
  private readonly hud = element("div", "blitz-hud");
  private readonly score = stat(this.hud, "Score", "blitz-stat--score");
  private readonly record: HTMLSpanElement;
  private readonly showRecord: boolean;
  private readonly bestTile: HTMLSpanElement;

  private readonly clock = element("div", "blitz-clock");
  private readonly timer = element("span", "blitz-clock-time");
  private readonly meter = element("div", "blitz-clock-meter");
  private readonly status = element("div", "blitz-status");
  private readonly messages = element("div", "blitz-message");
  private readonly feedback = element("p", "blitz-feedback");
  private readonly instructions = element("p", "blitz-note");
  private readonly settings = loadSettings();
  private readonly reducePreference = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : undefined;
  private readonly controls = element("div", "blitz-controls");
  private readonly shortcuts = element("div", "blitz-actions");
  private readonly pad = element("div", "blitz-pad");
  private readonly board = new TileBoard(this.stage);
  private readonly input: BlitzInput;
  private readonly audio = new BlitzAudio(() => !this.finished && !this.blocked() && !document.hidden);
  private readonly events = new AbortController();
  private readonly mute: HTMLButtonElement;
  private readonly settingsInputs = new Map<ToggleKey, HTMLInputElement>();
  private readonly settingsOverlay = element("div", "blitz-settings-overlay");
  private readonly settingsButton: HTMLButtonElement;
  private readonly closeSettingsButton = button("Close", () => this.closeSettings());
  private readonly timers: number[] = [];
  private best: number;
  private rival?: { panel: HTMLElement; name: HTMLElement; score: HTMLElement; detail: HTMLElement; status: HTMLElement; board: TileBoard };
  private state?: BlitzArenaState;
  private direction: Dir = "left";
  private finished = false;
  private endFeedback = false;
  private recordAnnounced = false;
  private highlighted: number[] = [];

  constructor(host: HTMLElement, mode: string, actions: Actions, best: number) {
    this.host = host;
    this.actions = actions;
    this.best = best;
    this.showRecord = !UNRANKED_MODES.has(mode);
    this.record = stat(this.hud, this.showRecord ? "Best score" : "Moves");
    this.bestTile = stat(this.hud, "Best tile");
    this.root.dataset.mode = mode;
    this.root.setAttribute("aria-label", "2048 Blitz");
    this.hud.setAttribute("aria-label", "Run statistics");
    if (this.showRecord) text(this.record, NUMBER.format(best));

    const progress = element("span", "blitz-clock-fill");
    this.meter.append(progress);
    this.meter.setAttribute("aria-hidden", "true");
    this.timer.setAttribute("role", "timer");
    this.clock.append(element("span", "blitz-stat-label", "Time left"), this.timer, this.meter);
    this.status.append(this.hud, this.clock);
    this.feedback.setAttribute("role", "status");
    this.instructions.setAttribute("aria-live", "polite");
    const guide = element("p", "blitz-guide", "Swipe or use arrow keys / WASD");
    this.messages.append(this.feedback, this.instructions, guide);

    this.pad.setAttribute("role", "group");
    this.pad.setAttribute("aria-label", "Slide tiles");
    for (const direction of Object.keys(DIRECTIONS) as Dir[]) {
      const key = button(DIRECTIONS[direction], () => this.move(direction));
      key.setAttribute("aria-label", `Slide ${direction}`);
      key.dataset.direction = direction;
      this.pad.append(key);
    }

    const addAction = (label: string, action: (() => void) | undefined) => {
      if (action) this.shortcuts.append(button(label, () => {
        this.audio.unlock();
        if (!this.blocked()) action();
      }));
    };
    addAction("Pause", actions.pause);
    addAction("Undo", actions.undo);
    addAction("Hint", actions.hint);
    addAction("Restart", actions.restart);
    addAction("Next", actions.next);

    this.mute = button("Mute", () => this.toggleMute());
    this.mute.setAttribute("aria-keyshortcuts", "M");
    this.settingsButton = button("Settings", () => this.openSettings());
    this.settingsButton.setAttribute("aria-haspopup", "dialog");
    this.buildSettings();
    this.shortcuts.append(this.mute, this.settingsButton);
    this.controls.append(this.shortcuts, this.pad);
    this.layout.append(this.status, this.stage, this.messages, this.controls);
    this.root.append(this.layout, this.settingsOverlay);
    this.host.append(this.root);
    this.input = new BlitzInput(this.board.element, (direction) => this.move(direction), () => this.toggleMute(),
      () => this.blocked() || !this.settingsOverlay.hidden, () => !this.finished);
    this.updateSettings(false);
    this.root.addEventListener("pointerdown", () => this.audio.unlock(), { signal: this.events.signal });
    this.reducePreference?.addEventListener("change", () => {
      this.updateSettings(false);
      if (this.state) this.board.draw(this.state, this.reduced);
    }, { signal: this.events.signal });
  }

  private buildSettings(): void {
    const overlay = this.settingsOverlay;
    const panel = element("section", "blitz-settings-panel");
    const header = element("header", "blitz-settings-header");
    const menu = element("div", "blitz-menu");
    overlay.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "2048 Blitz settings");
    header.append(element("h2", "blitz-settings-title", "Settings"), this.closeSettingsButton);

    for (const key of Object.keys(SETTINGS_LABELS) as (keyof typeof SETTINGS_LABELS)[]) {
      const label = element("label", "blitz-option");
      const check = element("input", "blitz-checkbox");
      check.type = "checkbox";
      this.settingsInputs.set(key, check);
      check.addEventListener("change", () => {
        this.settings[key] = check.checked;
        this.updateSettings(true);
        this.audio.unlock();
        if (this.state) this.board.draw(this.state, this.reduced);
      });
      label.append(check, document.createTextNode(SETTINGS_LABELS[key]));
      menu.append(label);
      if (key === "music") menu.append(this.volumeControl("musicVolume"));
      if (key === "effects") menu.append(this.volumeControl("effectsVolume"));
    }
    panel.append(header, menu);
    overlay.append(panel);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) this.closeSettings();
    });
    panel.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") this.closeSettings();
      if (event.key.toLowerCase() === "m" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) this.toggleMute();
      if (event.key !== "Tab") return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button, input:not(:disabled)"));
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    });
  }

  private volumeControl(key: VolumeKey): HTMLElement {
    const label = element("label", "blitz-slider-row");
    const name = element("span", "blitz-slider-name", VOLUME_LABELS[key]);
    const slider = element("input", "blitz-volume");
    const level = element("output", "blitz-slider-level", this.settings[key] + "%");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.value = String(this.settings[key]);
    slider.setAttribute("aria-label", VOLUME_LABELS[key]);
    slider.addEventListener("input", () => {
      this.settings[key] = slider.valueAsNumber;
      text(level, slider.value + "%");
      this.updateSettings(false);
    });
    slider.addEventListener("change", () => this.updateSettings(true));
    label.append(name, level, slider);
    return label;
  }

  private openSettings(): void {
    if (this.blocked()) return;
    this.settingsOverlay.hidden = false;
    this.layout.inert = true;
    this.closeSettingsButton.focus({ preventScroll: true });
  }

  private closeSettings(): void {
    if (this.settingsOverlay.hidden) return;
    this.settingsOverlay.hidden = true;
    this.layout.inert = false;
    this.settingsButton.focus({ preventScroll: true });
  }

  private get reduced(): boolean {
    return this.settings.motion || this.reducePreference?.matches === true;
  }

  private blocked(): boolean {
    return this.host.dataset.blocked === "true";
  }

  private move(direction: Dir): void {
    if (this.blocked() || this.finished) return;
    this.audio.unlock();
    this.direction = direction;
    this.actions.move(direction);
  }

  private toggleMute(): void {
    if (this.blocked()) return;
    this.settings.muted = !this.settings.muted;
    this.updateSettings(true);
    this.audio.unlock();
  }

  private updateSettings(save: boolean): void {
    this.root.dataset.reduced = String(this.reduced);
    this.pad.hidden = !this.settings.dpad;
    this.audio.mix(this.settings);
    this.mute.setAttribute("aria-pressed", String(this.settings.muted));
    for (const [key, check] of this.settingsInputs) {
      check.checked = key === "motion" ? this.reduced : this.settings[key];
      check.disabled = key === "motion" && this.reducePreference?.matches === true;
    }
    if (save) {
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch {
        // Keep the preference for the current session.
      }
    }
  }

  draw(state: BlitzArenaState, remainingMs: number | null, durationMs: number, rival?: Rival): void {
    const previous = this.state;
    const changed = previous !== undefined && state.moves > previous.moves;
    const invalid = previous !== undefined && state.invalid > previous.invalid;
    this.state = { ...state };
    const reset = previous && !state.over && (previous.over || state.moves === 0 && previous.moves > 0);
    const rewound = previous && state.moves < previous.moves;
    if (reset) {
      this.endFeedback = false;
      this.recordAnnounced = false;
      this.feedback.classList.remove("blitz-feedback--end");
    }
    if (reset || rewound) this.announce("");
    this.setFinished(this.endFeedback || state.over);
    text(this.score, NUMBER.format(state.score));
    text(this.bestTile, NUMBER.format(state.bestTile));
    if (!this.showRecord) text(this.record, NUMBER.format(state.moves));
    const record = this.showRecord && state.score > this.best;
    if (record) {
      this.best = state.score;
      text(this.record, NUMBER.format(this.best));
    }

    this.board.draw(state, this.reduced);
    if (this.highlighted.length) this.board.highlight(this.highlighted);
    this.drawClock(remainingMs, durationMs);
    if (rival) this.drawRival(rival, state.score);
    this.audio.tick(remainingMs === null ? null : Math.max(0, Math.ceil(remainingMs / 1000)), !this.finished && !this.blocked());

    if (changed || invalid) this.react(state, previous, changed, invalid, record);
  }

  private drawClock(remaining: number | null, duration: number): void {
    this.clock.hidden = remaining === null;
    if (remaining === null) return;
    const seconds = Math.max(0, Math.ceil(remaining / 1000));
    text(this.timer, timerText(seconds));
    const urgency = seconds <= 5 ? "final" : seconds <= 10 ? "critical" : seconds <= 30 ? "warning" : "normal";
    if (this.clock.dataset.urgency !== urgency) this.clock.dataset.urgency = urgency;
    this.meter.style.setProperty("--blitz-progress", String(duration > 0 ? Math.max(0, Math.min(1, remaining / duration)) : 0));
  }

  private drawRival(rival: Rival, playerScore: number): void {
    if (!this.rival) {
      const panel = element("aside", "blitz-rival");
      const name = element("strong", "blitz-rival-name");
      const score = element("span", "blitz-rival-score");
      const detail = element("span", "blitz-rival-detail");
      const status = element("span", "blitz-rival-state");
      panel.append(name, score, detail, status);
      const board = new TileBoard(panel);
      board.element.classList.add("blitz-board--mini");
      panel.setAttribute("aria-label", "Rival");
      this.layout.append(panel);
      this.layout.classList.add("blitz-layout--rival");
      this.rival = { panel, name, score, detail, status, board };
    }
    text(this.rival.name, rival.name);
    text(this.rival.score, NUMBER.format(rival.score));
    const difference = playerScore - rival.score;
    text(this.rival.detail, difference === 0 ? "Tied" : difference > 0
      ? `Lead by ${NUMBER.format(difference)}` : `Trail by ${NUMBER.format(-difference)}`);
    text(this.rival.status, rival.finished ? "Finished" : "Playing");
    this.rival.board.draw(rival, true);
  }

  private react(state: BlitzArenaState, previous: BlitzArenaState, changed: boolean, invalid: boolean, record: boolean): void {
    if (!changed && invalid) {
      this.board.nudge(this.direction);
      this.audio.move(0, 0, 0, true);
      this.announce("No slide in that direction");
      this.vibrate(20);
      return;
    }
    const merges = Math.max(0, state.merges - previous.merges);
    this.audio.move(state.points, state.streak, merges, false);
    if (merges > 0) this.vibrate(merges > 1 ? [18, 25, 18] : 18);
    const messages: string[] = [];
    if (state.escaped && !previous.escaped) messages.push("Great Escape");
    if (merges > 1) messages.push(MERGE_NAMES[merges] ?? "Mega merge");
    else if (state.streak > 1 && state.points > 0) messages.push(`${state.streak} move streak`);
    if (state.bestTile >= 128 && state.bestTile > previous.bestTile) messages.push(`${NUMBER.format(state.bestTile)} tile`);
    if (messages.length && (state.bestTile > previous.bestTile || state.escaped && !previous.escaped)) this.audio.milestone();
    if (record && !this.recordAnnounced) messages.push("New best score");
    if (state.points > 0) messages.push(`+${NUMBER.format(state.points)}`);
    if (messages.length) this.announce(messages.join(" · "));
    this.recordAnnounced ||= record;
  }

  private vibrate(pattern: number | number[]): void {
    if (this.settings.haptics) navigator.vibrate?.(pattern);
  }

  private announce(message: string): void {
    this.timers.splice(0).forEach(id => window.clearTimeout(id));
    text(this.feedback, message);
    if (!this.endFeedback) this.timers.push(window.setTimeout(() => text(this.feedback, ""), 1400));
  }

  note(message: string): void {
    text(this.instructions, message);
  }

  highlight(indices: number[]): void {
    this.highlighted = indices;
    this.board.highlight(indices);
  }

  result(win: boolean): void {
    if (this.endFeedback) return;
    this.setFinished(true);
    this.endFeedback = true;
    this.feedback.classList.add("blitz-feedback--end");
    const label = this.rival ? (win ? "Victory" : "Defeat") :
      win ? "Run complete" : this.state?.cause === "time" ? "Time expired" :
      this.state?.cause === "no_moves" ? "No moves left" : "Run ended";
    this.announce(label);
    this.audio.result(win);
  }

  private setFinished(finished: boolean): void {
    if (finished === this.finished) return;
    this.finished = finished;
    this.pad.querySelectorAll("button").forEach(key => { key.disabled = finished; });
  }

  dispose(): void {
    this.events.abort();
    this.input.dispose();
    this.audio.dispose();
    this.board.dispose();
    this.rival?.board.dispose();
    this.timers.forEach(id => window.clearTimeout(id));
    this.root.remove();
  }
}

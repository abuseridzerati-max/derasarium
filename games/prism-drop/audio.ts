import { getPrismDropSettings } from "./settings";
import type { ActivePrismPiece, PrismDropEngine, PrismDropInput } from "./engine";

interface AudioSettings {
  music: boolean;
  sfx: boolean;
  haptics: boolean;
}

const PROGRESSION = [
  [45, 52, 60, 64, 67, 71],
  [41, 48, 57, 60, 64, 67],
  [48, 55, 60, 64, 67, 74],
  [43, 50, 59, 62, 67, 69],
] as const;
const FIGURE = [2, 4, 3, 5, 4, 2, 5, 3] as const;
const SEMITONE = 2 ** (1 / 12);

export class PrismDropAudio {
  private settings: AudioSettings = { music: false, sfx: true, haptics: true };
  private context: AudioContext | null = null;
  private music: GainNode | null = null;
  private effects: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextNote = 0;
  private running = false;
  private disposed = false;
  private danger = false;
  private intensity = 1;
  private tick = -1;
  private placed = 0;
  private lines = 0;
  private locked = false;
  private previous: ActivePrismPiece | null = null;
  private lastMove = -10;

  configure(settings: AudioSettings): void {
    const wasMusic = this.settings.music;
    this.settings = settings;
    if (!settings.haptics && typeof navigator !== "undefined") navigator.vibrate?.(0);
    if (this.context && this.music && this.effects) {
      const now = this.context.currentTime;
      this.music.gain.setTargetAtTime(settings.music && this.running ? 0.24 : 0, now, 0.025);
      this.effects.gain.setTargetAtTime(settings.sfx && this.running ? 0.65 : 0, now, 0.02);
    }
    if (wasMusic !== settings.music) this.syncSchedule();
  }

  unlock(): void {
    if (this.disposed || (!this.settings.sfx && !this.settings.music)) return;
    if (!this.context) {
      const Audio = globalThis.AudioContext;
      if (typeof Audio !== "function") return;
      try {
        const context = new Audio();
        const music = context.createGain();
        const effects = context.createGain();
        music.gain.value = 0;
        effects.gain.value = 0;
        music.connect(context.destination);
        effects.connect(context.destination);
        this.context = context;
        this.music = music;
        this.effects = effects;
        this.configure(this.settings);
      } catch {
        return;
      }
    }
    if (this.context.state === "suspended") void this.context.resume().catch(() => undefined);
    this.syncSchedule();
  }

  start(): void {
    this.running = true;
    this.configure(this.settings);
    this.syncSchedule();
  }

  pause(): void {
    this.running = false;
    this.configure(this.settings);
    this.syncSchedule();
    this.vibrate(0);
  }

  dispose(): void {
    this.pause();
    this.disposed = true;
    const context = this.context;
    this.music?.disconnect();
    this.effects?.disconnect();
    this.context = null;
    this.music = null;
    this.effects = null;
    if (context && context.state !== "closed") void context.close().catch(() => undefined);
  }

  finish(outcome: "win" | "loss" | "draw") {
    this.pause();
    if (!this.settings.sfx || !this.context || !this.effects || this.disposed) return;
    const now = this.context.currentTime;
    this.effects.gain.setTargetAtTime(0.55, now, 0.015);
    const phrase = outcome === "win" ? [64, 71, 76, 80, 83] : outcome === "draw" ? [67, 74, 72] : [67, 64, 60];
    phrase.forEach((pitch, i) => this.tone(this.effects, pitch, now + i * 0.095, 0.32, 0.13, "triangle"));
  }

  private syncSchedule(): void {
    if (this.running && this.settings.music && this.context && !this.disposed) {
      if (this.timer === null) {
        this.nextNote = this.context.currentTime + 0.04;
        this.timer = setInterval(() => this.schedule(), 90);
      }
    } else if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tone(
    bus: GainNode | null, midi: number, time: number, duration: number, volume: number,
    type: OscillatorType = "sine", endMidi = midi,
  ): void {
    const context = this.context;
    if (!context || !bus || context.state !== "running") return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(440 * SEMITONE ** (midi - 69), time);
    oscillator.frequency.exponentialRampToValueAtTime(440 * SEMITONE ** (endMidi - 69), time + duration);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(0.022, duration / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(gain);
    gain.connect(bus);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(time);
    oscillator.stop(time + duration + 0.01);
  }

  private schedule(): void {
    const context = this.context;
    if (!context || context.state !== "running") return;
    const now = context.currentTime;
    const beat = 60 / (this.danger ? 126 : Math.min(114, 94 + this.intensity * 3));
    if (this.nextNote < now - 0.25) this.nextNote = now + 0.02;
    while (this.nextNote < now + 0.14) {
      const chord = PROGRESSION[Math.floor(this.step / 8) % PROGRESSION.length];
      const eighth = this.step % 8;
      const time = Math.max(now, this.nextNote);
      this.tone(this.music, chord[FIGURE[eighth]], time, beat * (eighth % 2 ? 0.37 : 0.71), 0.115, "triangle");
      if (eighth === 0 || eighth === 4) {
        this.tone(this.music, chord[this.danger && eighth === 4 ? 1 : 0] - 12, time, beat * 1.25, 0.21);
        this.tone(this.music, chord[3] - 12, time, beat * 1.2, 0.047, "triangle");
      }
      if (this.danger && eighth % 2 === 0) this.tone(this.music, 34, time, 0.105, 0.14, "sine", 26);
      this.nextNote += beat / 2;
      this.step++;
    }
  }

  private vibrate(duration: number | number[]): void {
    if (this.settings.haptics && typeof navigator !== "undefined") navigator.vibrate?.(duration);
  }

  observe(game: PrismDropEngine, input?: PrismDropInput): void {
    if (!this.running || game.tickCount === this.tick) return;
    if (game.tickCount < this.tick) {
      this.step = 0;
      this.lines = 0;
      this.placed = 0;
      this.locked = false;
      this.previous = null;
      this.lastMove = -10;
    }
    const nextDanger = !game.unlimited && game.ticksRemaining <= 15 * 60;
    const enteredDanger = nextDanger && !this.danger;
    this.danger = nextDanger;
    this.intensity = game.level + Math.max(0, game.combo);
    const cleared = game.linesCleared - this.lines;
    const landed = game.piecesPlaced > this.placed;
    const held = game.holdLocked && !this.locked;
    const piece = game.activePiece;
    const now = this.context?.currentTime ?? 0;
    const bus = this.settings.sfx && this.running ? this.effects : null;

    if (cleared > 0) {
      const harmony = game.bannerText.startsWith("PERFECT") ? [67,72,76,79,83,88] : cleared >= 4 ? [72, 76, 79, 84, 88] : [67, 72, 76, 79].slice(0, cleared + 1);
      for (const [i, note] of harmony.entries()) this.tone(bus, note + Math.min(7, Math.max(0,game.combo)), now + i * 0.045, 0.24, 0.13, "triangle");
      this.vibrate(cleared >= 4 ? [24, 35, 28] : 19);
    } else if (landed) {
      this.tone(bus, input?.hardDrop ? 49 : 43, now, 0.13, 0.24, "sine", 30);
      this.tone(bus, 71, now, 0.09, 0.09, "triangle", 60);
      if (input?.hardDrop) this.vibrate(12);
    } else if (held) {
      this.tone(bus, 57, now, 0.12, 0.12, "triangle", 65);
    } else if (piece && this.previous && piece.type === this.previous.type) {
      if (piece.rot !== this.previous.rot) {
        this.tone(bus, 76, now, 0.07, 0.087, "triangle", 81);
      } else if (piece.x !== this.previous.x && game.tickCount - this.lastMove >= 3) {
        this.tone(bus, 64, now, 0.043, 0.054, "triangle", 61);
        this.lastMove = game.tickCount;
      }
    }
    if (enteredDanger) {
      this.tone(bus, 48, now, 0.24, 0.19, "triangle", 45);
      this.tone(bus, 48, now + 0.2, 0.24, 0.19, "triangle", 45);
    }

    if (!game.unlimited && game.ticksRemaining > 0 && game.ticksRemaining <= 600 &&
        Math.ceil((game.ticksRemaining + game.tickCount - this.tick)/60) !== Math.ceil(game.ticksRemaining/60)) {
      this.tone(bus,game.ticksRemaining<=180 ? 81 : 76,now,0.07,0.08,"sine");
    }
    if (cleared && Math.floor(this.lines / 10) < Math.floor(game.linesCleared / 10)) {
      this.tone(bus,84,now+0.23,0.28,0.10,"triangle",91);
    }
    this.tick = game.tickCount;
    this.placed = game.piecesPlaced;
    this.lines = game.linesCleared;
    this.locked = game.holdLocked;
    this.previous = piece ? { ...piece } : null;
  }
}

// A casual result replaces the board and its AudioContext immediately.
export function playPrismResult(outcome: "win" | "loss" | "draw") {
  const settings = getPrismDropSettings();
  if (!settings.sfx || document.hidden) return;
  const cue = new PrismDropAudio();
  cue.configure({sfx:true,music:false,haptics:false});
  cue.unlock();
  cue.finish(outcome);
  const timer = setTimeout(() => cue.dispose(), 950);
  return () => { clearTimeout(timer); cue.dispose(); };
}

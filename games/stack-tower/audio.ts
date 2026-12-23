import type { TowerSnapshot } from "@derasarium/shared";

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const LANDMARKS = new Set([10, 25, 50, 75, 100, 150, 200]);
const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export class TowerAudio {
  private context: AudioContext | undefined;
  private musicBus: GainNode | undefined;
  private effectsBus: GainNode | undefined;
  private readonly atmosphere: OscillatorNode[] = [];
  private noise: AudioBuffer | undefined;
  private musicVolume = 0.5;
  private effectsVolume = 0.75;
  private disposed = false;
  private lastTick = -1;
  private lastLevel = -1;
  private lastGrade = "";
  private lastBand = -1;

  unlock(): void {
    if (this.disposed) return;
    if (!this.context) {
      const Audio = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const ctx = this.context;
      this.musicBus = ctx.createGain();
      this.effectsBus = ctx.createGain();
      this.musicBus.gain.value = this.musicVolume;
      this.effectsBus.gain.value = this.effectsVolume;
      this.musicBus.connect(ctx.destination);
      this.effectsBus.connect(ctx.destination);

      const drift = ctx.createBiquadFilter();
      drift.type = "lowpass";
      drift.frequency.value = 320;
      drift.Q.value = 0.6;
      drift.connect(this.musicBus);
      for (const [i, note] of [38, 45, 50].entries()) {
        const pad = ctx.createOscillator();
        const gain = ctx.createGain();
        pad.type = i === 0 ? "sine" : "triangle";
        pad.frequency.value = hz(note);
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.018 / (i + 1), ctx.currentTime + 1.4 + i * 0.45);
        pad.connect(gain);
        gain.connect(drift);
        pad.start();
        this.atmosphere.push(pad);
      }
      this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.24), ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === "suspended") void this.context.resume().catch(() => {});
  }

  volume(music: number, effects: number): void {
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.effectsVolume = Math.max(0, Math.min(1, effects));
    const now = this.context?.currentTime ?? 0;
    this.musicBus?.gain.setTargetAtTime(this.musicVolume, now, 0.055);
    this.effectsBus?.gain.setTargetAtTime(this.effectsVolume, now, 0.055);
  }

  place(state: TowerSnapshot): void {
    if (state.tick < this.lastTick) {
      this.lastLevel = -1;
      this.lastGrade = "";
    }
    this.lastTick = state.tick;
    const event = state.last;
    const ctx = this.context;
    if (!ctx) return;
    const height = state.blocks.at(-1)?.level ?? 0;
    const band = Math.floor(height / 10);
    if (band !== this.lastBand) {
      this.lastBand = band;
      const root = 38 + SCALE[band % 7];
      const intervals = [0, 7, 12 + (height >= 50 ? 4 : 0)];
      this.atmosphere.forEach((oscillator, i) => oscillator.frequency.setTargetAtTime(hz(root + intervals[i]), ctx.currentTime, 0.9));
    }
    if (!event || (event.block.level === this.lastLevel && event.grade === this.lastGrade)) return;
    this.lastLevel = event.block.level;
    this.lastGrade = event.grade;
    if (!this.effectsBus || ctx.state !== "running") return;

    const now = ctx.currentTime;
    if (event.grade === "miss") {
      this.tone(this.effectsBus, hz(47), 0.21, now, 0.36, "triangle", hz(28));
      this.cut(0.15, 480, 0.23);
      return;
    }

    const perfect = event.grade === "perfect";
    const note = 62 + SCALE[Math.min(SCALE.length - 1, Math.max(0, state.streak - 1))];
    const crisp = event.grade === "excellent" || perfect;
    this.tone(this.effectsBus, hz(crisp ? 49 : 40), 0.14, now, 0.09, "triangle", hz(35));
    if (perfect && this.musicBus) {
      this.tone(this.musicBus, hz(note), 0.23, now + 0.008, 0.37);
      this.tone(this.musicBus, hz(note + (state.streak > 4 ? 12 : 7)), 0.092, now + 0.055, 0.47);
    } else if (event.trim) {
      this.cut(crisp ? 0.057 : 0.12, crisp ? 1600 : 880, 0.14);
    }
    if (event.recovered) this.tone(this.effectsBus, hz(67), 0.12, now + 0.08, 0.32);
    if (LANDMARKS.has(height)) this.fanfare(62 + Math.min(12, band), now + 0.06);
  }

  record(): void {
    if (this.context) this.fanfare(69, this.context.currentTime + 0.05);
  }

  private fanfare(root: number, start: number): void {
    if (!this.musicBus) return;
    const bus = this.musicBus;
    [0, 4, 7, 12].forEach((interval, i) => this.tone(bus, hz(root + interval), 0.145, start + i * 0.095, 0.64));
  }

  private tone(bus: GainNode, pitch: number, amplitude: number, start: number, duration: number,
    type: OscillatorType = "sine", endPitch = pitch): void {
    const ctx = this.context;
    if (!ctx) return;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, start);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(amplitude, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(bus);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.01);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }

  private cut(amplitude: number, frequency: number, duration: number): void {
    const ctx = this.context;
    if (!ctx || !this.noise || !this.effectsBus) return;
    const start = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.noise;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.45, start + duration);
    gain.gain.setValueAtTime(amplitude, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.effectsBus);
    source.start();
    source.stop(start + duration);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const pad of this.atmosphere) pad.stop();
    this.atmosphere.length = 0;
    if (this.context && this.context.state !== "closed") void this.context.close().catch(() => {});
    this.context = undefined;
    this.musicBus = undefined;
    this.effectsBus = undefined;
    this.noise = undefined;
  }
}

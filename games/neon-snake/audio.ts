export type SnakeCue = "count" | "turn" | "apple" | "gold" | "spawn" | "speed" | "time" | "wall" | "body" | "win";

type Voice = readonly [offset: number, from: number, to: number, length: number, volume: number, wave?: OscillatorType];
const cues: Record<SnakeCue, readonly Voice[]> = {
  count: [[0, 620, 550, 0.13, 0.16, "triangle"]],
  turn: [[0, 165, 99, 0.055, 0.075, "triangle"]],
  apple: [[0, 659, 725, 0.11, 0.15], [0.07, 988, 1047, 0.19, 0.13]],
  gold: [[0, 523, 523, 0.31, 0.12], [0.047, 784, 784, 0.23, 0.15], [0.096, 1047, 1047, 0.38, 0.14]],
  spawn: [[0, 294, 588, 0.36, 0.12, "triangle"], [0.11, 880, 1175, 0.34, 0.09]],
  speed: [[0, 220, 330, 0.10, 0.12], [0.075, 330, 495, 0.12, 0.12], [0.16, 495, 742, 0.20, 0.12]],
  time: [[0, 392, 330, 0.22, 0.13, "triangle"], [0.16, 294, 196, 0.31, 0.12]],
  wall: [[0, 127, 35, 0.32, 0.23, "triangle"], [0, 355, 91, 0.12, 0.1, "sawtooth"]],
  body: [[0, 253, 109, 0.12, 0.17, "triangle"], [0.075, 141, 63, 0.26, 0.17, "triangle"]],
  win: [[0, 392, 392, 0.31, 0.14], [0.073, 523, 523, 0.33, 0.14], [0.16, 659, 659, 0.33, 0.14], [0.26, 1047, 1047, 0.63, 0.13]],
};

const vibrations: Partial<Record<SnakeCue, number | number[]>> = {
  apple: 18, gold: [24, 30, 35], speed: 15, wall: [50, 30, 65], body: [32, 27, 44], win: [30, 35, 58],
};

// An eight-bar E-minor arrangement for muted mallets, low drone and hand percussion.
const bass = [40, 40, 36, 38, 40, 43, 36, 35];
const motif = [
  [64, 67, 71, 74, 71, 67], [66, 71, 76, 74, 71, 66],
  [64, 67, 72, 76, 72, 67], [66, 69, 74, 76, 74, 69],
  [67, 71, 76, 79, 76, 74], [67, 71, 74, 79, 74, 71],
  [64, 67, 72, 76, 79, 76], [66, 69, 71, 75, 74, 71],
];
const phrase = [0, 2, 3, 5, 6, 7];
const eighth = 60 / 104 / 2;
const pitch = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class SnakeAudio {
  private context?: AudioContext;
  private musicBus?: GainNode;
  private effectsBus?: GainNode;
  private music = true;
  private effects = true;
  private haptic = false;
  private paused = false;
  private disposed = false;
  private timer?: ReturnType<typeof setInterval>;
  private next = 0;
  private beat = 0;
  private musicNotes = new Set<OscillatorNode>();

  unlock() {
    if (this.disposed || typeof window === "undefined") return;
    if (!this.context) {
      const WebAudio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!WebAudio) return;
      try {
        const context = new WebAudio();
        const music = context.createGain();
        const effects = context.createGain();
        const compressor = context.createDynamicsCompressor();
        music.gain.value = this.music && !this.paused ? 0.49 : 0;
        effects.gain.value = this.effects ? 0.69 : 0;
        music.connect(compressor);
        effects.connect(compressor);
        compressor.connect(context.destination);
        this.context = context;
        this.musicBus = music;
        this.effectsBus = effects;
      } catch {
        return;
      }
    }
    if (this.context.state === "running") this.syncMusic();
    else void this.context.resume().then(() => this.syncMusic()).catch(() => {});
  }

  set(music: boolean, effects: boolean, haptic: boolean) {
    this.music = music;
    this.effects = effects;
    if (this.haptic && !haptic && typeof navigator !== "undefined") navigator.vibrate?.(0);
    this.haptic = haptic;
    const time = this.context?.currentTime ?? 0;
    this.effectsBus?.gain.setTargetAtTime(effects ? 0.69 : 0, time, 0.022);
    this.syncMusic();
  }

  play(cue: SnakeCue) {
    if (this.disposed) return;
    const vibration = vibrations[cue];
    if (this.haptic && vibration && typeof navigator !== "undefined") navigator.vibrate?.(vibration);
    const context = this.context;
    const bus = this.effectsBus;
    if (!this.effects || !context || !bus) return;
    const time = context.currentTime + 0.005;
    for (const [offset, from, to, length, volume, wave] of cues[cue]) {
      this.voice(context, bus, time + offset, from, to, length, volume, wave);
    }
  }

  pause(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.syncMusic();
  }

  destroy() {
    this.disposed = true;
    if (this.haptic && typeof navigator !== "undefined") navigator.vibrate?.(0);
    this.syncMusic();
    if (this.context) void this.context.close().catch(() => {});
    this.context = this.musicBus = this.effectsBus = undefined;
  }

  private syncMusic() {
    const context = this.context;
    const bus = this.musicBus;
    if (!context || !bus) return;
    const playing = !this.disposed && this.music && !this.paused && context.state === "running";
    bus.gain.setTargetAtTime(playing ? 0.49 : 0, context.currentTime, 0.026);
    if (playing && this.timer === undefined) {
      this.next = context.currentTime + 0.045;
      this.schedule();
      this.timer = setInterval(() => this.schedule(), 70);
    }
    if (!playing && this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
      for (const note of this.musicNotes) note.stop(context.currentTime + 0.08);
      this.musicNotes.clear();
    }
  }

  private schedule() {
    const c = this.context;
    const bus = this.musicBus;
    if (!c || c.state !== "running" || !bus) return;
    if (this.next < c.currentTime) this.next = c.currentTime + 0.025;
    while (this.next < c.currentTime + 0.18) {
      const bar = Math.floor(this.beat / 8);
      const step = this.beat % 8;
      const low = pitch(bass[bar]);
      const t = this.next;
      const phraseIndex = phrase.indexOf(step);
      if (step === 0 || step === 4) this.voice(c, bus, t, low, low, 0.96, 0.09, "triangle", true);
      if (step === 0 || step === 3 || step === 6) this.voice(c, bus, t, 87, 42, 0.17, 0.065, "sine", true);
      if (step % 2 === 1) this.voice(c, bus, t, 287, 168, 0.075, 0.025, "triangle", true);
      if (phraseIndex >= 0) {
        const note = pitch(motif[bar][phraseIndex]);
        this.voice(c, bus, t, note, note, 0.43, step === 0 ? 0.13 : 0.082, "sine", true);
        this.voice(c, bus, t + 0.006, note * 2, note * 1.995, 0.24, 0.035, "triangle", true);
        this.voice(c, bus, t + 1.5 * eighth, note, note, 0.31, 0.025, "sine", true);
      }
      this.beat = (this.beat + 1) % 64;
      this.next += eighth;
    }
  }

  private voice(
    c: AudioContext, bus: GainNode, t: number, from: number, to: number,
    length: number, volume: number, wave: OscillatorType = "sine", music = false,
  ) {
    const oscillator = c.createOscillator();
    const envelope = c.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, t);
    oscillator.frequency.exponentialRampToValueAtTime(to, t + length);
    envelope.gain.setValueAtTime(0.0001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.027, length * 0.16));
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + length);
    oscillator.connect(envelope);
    envelope.connect(bus);
    if (music) this.musicNotes.add(oscillator);
    oscillator.onended = () => {
      this.musicNotes.delete(oscillator);
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(t);
    oscillator.stop(t + length + 0.005);
  }
}

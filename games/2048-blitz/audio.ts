const MUSIC = [0, 7, 12, 7, 3, 10, 15, 10, 5, 12, 17, 12, 2, 9, 14, 9];

interface Mix {
  effects: boolean;
  music: boolean;
  muted: boolean;
  effectsVolume: number;
  musicVolume: number;
}

export class BlitzAudio {
  private settings: Mix = { effects: true, music: false, muted: false, effectsVolume: 85, musicVolume: 65 };
  private context: AudioContext | undefined;
  private musicBus: GainNode | undefined;
  private effectsBus: GainNode | undefined;
  private beatAt = 0;
  private beat = 0;
  private warning: number | undefined;
  private seconds: number | null = null;
  private musicTimer: number | undefined;
  private readonly playing: () => boolean;

  constructor(playing: () => boolean) {
    this.playing = playing;
  }

  unlock(): void {
    if (this.settings.muted || (!this.settings.effects && !this.settings.music)) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.musicBus = this.context.createGain();
        this.effectsBus = this.context.createGain();
        this.musicBus.gain.value = 0;
        this.effectsBus.gain.value = 0;
        this.musicBus.connect(this.context.destination);
        this.effectsBus.connect(this.context.destination);
        this.mix(this.settings);
      }
      if (this.context.state === "suspended") void this.context.resume().catch(() => {});
    } catch {
      // Audio is optional on devices without Web Audio support.
    }
  }

  mix(settings: Mix): void {
    this.settings = { ...settings };
    if (!this.context) return;
    if (settings.music && !settings.muted && settings.musicVolume > 0) {
      this.musicTimer ??= window.setInterval(() => this.playBeat(), 45);
    } else {
      this.stopMusic();
    }
    const { currentTime } = this.context;
    const effectsLevel = settings.effects && !settings.muted ? .66 * settings.effectsVolume / 100 : 0;
    const musicLevel = settings.music && !settings.muted ? .66 * settings.musicVolume / 100 : 0;
    this.effectsBus?.gain.setTargetAtTime(effectsLevel, currentTime, .015);
    this.musicBus?.gain.setTargetAtTime(musicLevel, currentTime, .015);
  }

  private tone(semitones: number, length: number, gain: number, delay = 0, type: OscillatorType = "sine", fall = 0, music = false): void {
    const context = this.context;
    const output = music ? this.musicBus : this.effectsBus;
    if (!context || !output || this.settings.muted || context.state !== "running") return;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const frequency = 110 * Math.pow(2, semitones / 12);
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    if (fall) oscillator.frequency.exponentialRampToValueAtTime(frequency * fall, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(gain, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  move(points: number, streak: number, mergeCount: number, invalid: boolean): void {
    if (!this.settings.effects) return;
    if (invalid) {
      this.tone(0, .105, .125, 0, "triangle", .64);
      return;
    }
    if (!points) {
      this.tone(10, .065, .075, 0, "triangle", .65);
      return;
    }
    const pitch = 17 + Math.min(14, Math.floor(Math.log2(points)) + streak);
    this.tone(pitch, .185, .14, 0, "triangle");
    for (let note = 0; note < Math.min(mergeCount + 1, 5); note++) {
      this.tone(pitch + (note % 3) * 4 + 7, .20, .105 - note * .01, .04 + note * .045);
    }
  }

  milestone(): void {
    if (!this.settings.effects) return;
    [19, 24, 28, 31, 36].forEach((pitch, i) => this.tone(pitch, .32, .10, i * .075, "triangle"));
  }

  tick(seconds: number | null, playing: boolean): void {
    this.seconds = seconds;
    if (!playing || this.settings.muted || this.context?.state !== "running") return;
    if (seconds !== this.warning && seconds !== null) {
      const warn = seconds === 30 || (seconds > 0 && seconds <= 10);
      if (warn && this.settings.effects) {
        this.tone(seconds <= 5 ? 32 : 24, .14, .13, 0, "triangle");
        if (seconds <= 5) this.tone(29, .11, .095, .13);
      }
    }
    this.warning = seconds ?? undefined;
  }

  private playBeat(): void {
    if (!this.playing() || this.context?.state !== "running") return;
    const now = this.context.currentTime;
    if (now < this.beatAt) return;
    const step = this.beat % MUSIC.length;
    const length = this.seconds !== null && this.seconds <= 10 ? .194 : .29;
    this.tone(MUSIC[step] + 12, .22, .041, 0, "sine", 0, true);
    if (step % 4 === 0) this.tone(MUSIC[step] - 12, .35, .09, 0, "triangle", 0, true);
    this.beat++;
    this.beatAt = now + length;
  }

  result(win: boolean): void {
    if (!this.settings.effects) return;
    const melody = win ? [12, 19, 24, 28, 31, 36] : [24, 20, 17, 12];
    melody.forEach((pitch, i) => this.tone(pitch, .38, .10, i * .12, "triangle"));
  }

  private stopMusic(): void {
    if (this.musicTimer === undefined) return;
    window.clearInterval(this.musicTimer);
    this.musicTimer = undefined;
  }

  dispose(): void {
    this.stopMusic();
    if (this.context) void this.context.close().catch(() => {});
  }
}

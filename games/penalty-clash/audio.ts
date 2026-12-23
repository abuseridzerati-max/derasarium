const level = (value: number) => Math.max(0, Math.min(1, value));

export class StadiumAudio {
  private context: AudioContext | null = null;
  private crowd: GainNode | null = null;
  private swell: GainNode | null = null;
  private fx: GainNode | null = null;
  private sample: AudioBuffer | null = null;
  private ambient: AudioBufferSourceNode | null = null;
  private crowdVolume = .62;
  private fxVolume = .72;
  private disposed = false;

  unlock() {
    if (this.disposed || typeof AudioContext === "undefined") return;
    try {
      if (!this.context) this.setup();
      if (this.context?.state === "suspended") void this.context.resume().catch(() => undefined);
    } catch {
      this.dispose();
    }
  }

  private setup() {
    const context = new AudioContext();
    this.context = context;
    this.crowd = context.createGain();
    this.swell = context.createGain();
    this.fx = context.createGain();
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 4;
    this.crowd.connect(compressor);
    this.fx.connect(compressor);
    compressor.connect(context.destination);

    const noise = context.createBuffer(1, context.sampleRate * 2.8, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    this.sample = noise;
    const feed = context.createBufferSource();
    feed.buffer = noise;
    feed.loop = true;
    const murmur = context.createBiquadFilter();
    murmur.type = "bandpass";
    murmur.frequency.value = 430;
    murmur.Q.value = .42;
    feed.connect(murmur).connect(this.swell).connect(this.crowd);
    this.swell.gain.value = .19;
    feed.start();
    this.ambient = feed;
    this.volume(this.crowdVolume, this.fxVolume);
  }

  volume(crowd: number, fx: number) {
    this.crowdVolume = level(crowd);
    this.fxVolume = level(fx);
    if (!this.context || !this.crowd || !this.fx) return;
    const time = this.context.currentTime;
    this.crowd.gain.setTargetAtTime(this.crowdVolume, time, .045);
    this.fx.gain.setTargetAtTime(this.fxVolume * .76, time, .045);
  }

  private tone(start: number, end: number, gain: number, length: number, delay = 0, type: OscillatorType = "sine") {
    const context = this.context;
    if (!context || !this.fx) return;
    const now = context.currentTime + delay;
    const sound = context.createOscillator();
    const envelope = context.createGain();
    sound.type = type;
    sound.frequency.setValueAtTime(start, now);
    sound.frequency.exponentialRampToValueAtTime(end, now + length);
    envelope.gain.setValueAtTime(.001, now);
    envelope.gain.exponentialRampToValueAtTime(gain, now + .018);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    sound.connect(envelope).connect(this.fx);
    sound.start(now);
    sound.stop(now + length + .015);
    sound.onended = () => {
      sound.disconnect();
      envelope.disconnect();
    };
  }

  private noise(start: number, end: number, gain: number, length: number, bus = this.fx) {
    const context = this.context;
    if (!context || !this.sample || !bus) return;
    const time = context.currentTime;
    const sound = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    sound.buffer = this.sample;
    sound.loop = true;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    filter.Q.value = .65;
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(gain, time + Math.min(.065, length / 4));
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    sound.connect(filter).connect(envelope).connect(bus);
    sound.start(time, Math.random());
    sound.stop(time + length + .025);
    sound.onended = () => {
      sound.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
  }

  private crowdReaction(gain: number, duration: number) {
    this.noise(910, 465, gain, duration, this.crowd);
    this.noise(1660, 660, gain * .45, duration * .9, this.crowd);
  }

  private room(gain: number) {
    if (!this.context || !this.swell) return;
    this.swell.gain.setTargetAtTime(gain, this.context.currentTime, .24);
  }

  play(event: string) {
    if (this.context?.state !== "running") return;
    switch (event) {
      case "whistle":
        this.tone(2330, 2710, .175, .24);
        this.tone(3020, 2990, .061, .17, .028);
        break;
      case "step":
        this.noise(390, 105, .25, .12);
        this.tone(97, 44, .13, .09);
        break;
      case "kick":
        this.noise(1480, 145, .58, .21);
        this.tone(155, 48, .63, .24);
        break;
      case "goal":
        this.crowdReaction(1.05, 2.35);
        this.noise(870, 230, .35, .24);
        break;
      case "save":
        this.crowdReaction(.72, 1.62);
        this.noise(550, 125, .62, .22);
        this.tone(143, 59, .32, .18);
        break;
      case "post":
        this.tone(688, 621, .49, .48, 0, "triangle");
        this.tone(1196, 1183, .17, .28, .004);
        this.crowdReaction(.32, 1.18);
        break;
      case "miss":
        this.noise(330, 132, .3, .21);
        this.crowdReaction(.26, 1.35);
        break;
      case "perfect":
        this.tone(622, 754, .14, .21);
        this.tone(932, 990, .15, .33, .085);
        break;
      case "tension":
        this.room(.1);
        this.tone(69, 53, .31, .23);
        this.tone(63, 45, .27, .23, .34);
        break;
      case "win":
        this.room(.26);
        this.crowdReaction(1.18, 3.45);
        [392, 494, 587, 784].forEach((note, index) => this.tone(note, note * .999, .16, .76, index * .115, "triangle"));
        break;
      case "normal":
        this.room(.19);
        break;
    }
  }

  dispose() {
    this.disposed = true;
    this.ambient?.stop();
    this.ambient?.disconnect();
    if (this.context && this.context.state !== "closed") void this.context.close().catch(() => undefined);
    this.ambient = null;
    this.context = null;
    this.sample = null;
    this.swell = this.crowd = this.fx = null;
  }
}


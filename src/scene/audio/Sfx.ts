import type { SoundCue } from "../world/context";

const BASE = `${import.meta.env?.BASE_URL ?? "/"}audio/sfx/`;

interface CueSpec {
  /** One or more recordings; one is picked at random each play. */
  files: string[];
  /** Minimum seconds between plays of this cue. */
  interval: number;
  /** Cap playback to this many seconds, fading out at the end. */
  maxSeconds?: number;
  /** Random playback-rate variation, +/- around 1. */
  rateSpread?: number;
  /** Base playback rate; below 1 is deeper and slower. */
  rate?: number;
}

export const CUES: Record<SoundCue, CueSpec> = {
  jingle: { files: ["jingle_bells_long.mp3"], interval: 6, maxSeconds: 6 },
  hohoho: { files: ["ho_ho_ho.mp3"], interval: 2 },
  bark: { files: ["barking_dog.mp3"], interval: 0.5, rateSpread: 0.08 },
  barkLong: { files: ["barking_dog_long.mp3"], interval: 4 },
  growl: { files: ["bear_growl.mp3"], interval: 3 },
  roar: { files: ["dragon_roar.mp3"], interval: 4 },
  flame: { files: ["dragon_flame.mp3"], interval: 2.5, maxSeconds: 4 },
  crystalBreath: { files: ["crystal_dragon_breath.mp3"], interval: 2.5, maxSeconds: 4 },
  wolfGrowl: { files: ["wolf_growl.mp3"], interval: 1.2, rateSpread: 0.08, maxSeconds: 3 },
  meow: { files: ["cat_meow.mp3"], interval: 8 },
  chirp: { files: ["bird_chirping.mp3"], interval: 6, maxSeconds: 4 },
  cluck: { files: ["wings_of_freedom-chicken-sound-402826.mp3"], interval: 6 },
  squeak: { files: ["mouse-squeak.mp3"], interval: 1.6, rateSpread: 0.12, maxSeconds: 2.5 },
  crow: { files: ["crow.mp3"], interval: 7, maxSeconds: 4 },
  wings: { files: ["pigeon_flying.mp3"], interval: 3, maxSeconds: 3 },
  owl: { files: ["owl_tooting.mp3"], interval: 8, maxSeconds: 6 },
  howl: { files: ["wolf_howl.mp3", "wolf_howl_2.mp3"], interval: 20, maxSeconds: 10 },
  swing: { files: ["sword_swing.mp3", "sword_slash.mp3"], interval: 0.25, rateSpread: 0.06, maxSeconds: 1.5 },
  attack: { files: ["soldier_attack.mp3", "solider_attack_2.mp3", "phatphrogstudio-male-fighter-voice-2-heavy-attack-grunt-582547.mp3"], interval: 0.9, rateSpread: 0.06, maxSeconds: 2 },
  scream: { files: ["warrior_scream.mp3"], interval: 5 },
  screamMale: { files: ["male_scream.mp3"], interval: 0.5, rateSpread: 0.14 },
  screamFemale: { files: ["femal_scream.mp3"], interval: 0.5, rateSpread: 0.12 },
  hurt: { files: ["soldier_hurt.mp3", "soldier_hurt_2.mp3"], interval: 1, rateSpread: 0.05, maxSeconds: 2.5 },
  deploy: { files: ["army_deploy.mp3"], interval: 8 },
  arrow: { files: ["arrow_woosh.mp3", "arrow_woosh_2.mp3"], interval: 0.2, rateSpread: 0.05 },
  spellArcane: { files: ["spell_cast.mp3"], interval: 0.3, rateSpread: 0.05, maxSeconds: 1.8 },
  spellFrost: { files: ["spell_cast_2.mp3"], interval: 0.3, rateSpread: 0.05 },
  spellLightning: { files: ["lightning_spell_cast.mp3"], interval: 0.5, rateSpread: 0.04, maxSeconds: 2.2 },
  boar: { files: ["bear_growl.mp3"], interval: 3, rate: 1.45, rateSpread: 0.1, maxSeconds: 2 },
  colossus: { files: ["dragon_roar.mp3"], interval: 5, rate: 0.55, maxSeconds: 5 },
  thunder: { files: [], interval: 1.5 },
  bell: { files: [], interval: 2 },
  firework: { files: [], interval: 0.2 },
  ribbit: { files: [], interval: 2 },
  quack: { files: [], interval: 2 },
  lute: { files: [], interval: 0.15 },
};

const CRICKETS = "crockets.mp3";

export const SYNTH_CUES: ReadonlySet<SoundCue> = new Set<SoundCue>(["thunder", "bell", "firework", "ribbit", "quack", "lute"]);

const PENTATONIC = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25, 739.99, 880];

/** Sound effects played from the recordings in public/audio/sfx. A missing or undecodable file is silent. */
export class Sfx {
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private crickets: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private cricketsWanted = false;
  private readonly lastPlayed = new Map<SoundCue, number>();

  constructor(private readonly context: AudioContext, private readonly destination: AudioNode) {}

  play(cue: SoundCue, volume = 1) {
    const level = Math.max(0, Math.min(1, volume));
    if (level <= 0.01) return;
    const spec = CUES[cue];
    const now = this.context.currentTime;
    const last = this.lastPlayed.get(cue);
    if (last !== undefined && now - last < spec.interval) return;
    this.lastPlayed.set(cue, now);
    if (cue === "thunder") {
      this.rumble(level);
      return;
    }
    if (SYNTH_CUES.has(cue)) {
      this[cue as "bell" | "firework" | "ribbit" | "quack" | "lute"](level);
      return;
    }
    const file = spec.files[Math.floor(Math.random() * spec.files.length)];
    void this.recording(file).then((buffer) => {
      if (!buffer) return;
      const output = this.context.createGain();
      output.gain.value = level;
      output.connect(this.destination);
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = (spec.rate ?? 1) * (1 + (spec.rateSpread ? (Math.random() * 2 - 1) * spec.rateSpread : 0));
      source.connect(output);
      const start = this.context.currentTime;
      if (spec.maxSeconds && buffer.duration > spec.maxSeconds) {
        const fade = Math.min(1.2, spec.maxSeconds / 3);
        output.gain.setValueAtTime(level, start + spec.maxSeconds - fade);
        output.gain.linearRampToValueAtTime(0, start + spec.maxSeconds);
        source.start(start, 0, spec.maxSeconds);
      } else {
        source.start(start);
      }
      source.onended = () => output.disconnect();
    });
  }

  /** Distant thunder: low-passed noise with a slow swell and a long, uneven decay. */
  private rumble(level: number) {
    const { context } = this;
    const length = Math.floor(context.sampleRate * 3.2);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let index = 0; index < length; index += 1) {
      last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      data[index] = last * 9;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 170 + Math.random() * 90;
    const gain = context.createGain();
    const now = context.currentTime;
    const peak = level * (0.55 + Math.random() * 0.25);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.25);
    gain.gain.linearRampToValueAtTime(peak * 0.55, now + 1.1);
    gain.gain.linearRampToValueAtTime(peak * 0.7, now + 1.5);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.destination);
    source.start(now);
    source.onended = () => gain.disconnect();
  }

  private tone(type: OscillatorType, start: number, duration: number, shape: (frequency: AudioParam, gain: GainNode["gain"], at: number) => void, ...chain: AudioNode[]) {
    const { context } = this;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    shape(oscillator.frequency, gain.gain, start);
    let node: AudioNode = oscillator;
    for (const next of [...chain, gain]) {
      node.connect(next);
      node = next;
    }
    gain.connect(this.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
    oscillator.onended = () => gain.disconnect();
  }

  private noise(seconds: number) {
    const { context } = this;
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * seconds), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    return source;
  }

  private filter(type: BiquadFilterType, frequency: number, q = 1) {
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    return filter;
  }

  private bell(level: number) {
    const now = this.context.currentTime;
    [1, 2, 2.4, 3, 4.2].forEach((ratio, index) => {
      const peak = (level * 0.4) / (1 + index * 0.7);
      this.tone("sine", now, 4.2, (frequency, gain, at) => {
        frequency.value = 220 * ratio;
        gain.setValueAtTime(0.0001, at);
        gain.exponentialRampToValueAtTime(peak, at + 0.008);
        gain.exponentialRampToValueAtTime(0.0001, at + 4 / (1 + index * 0.25));
      });
    });
  }

  private firework(level: number) {
    const { context } = this;
    const now = context.currentTime;
    const shaper = context.createWaveShaper();
    shaper.curve = new Float32Array([-0.6, -0.2, 0, 0.2, 0.6]);
    this.tone("sine", now, 0.34, (frequency, gain, at) => {
      frequency.setValueAtTime(500 + Math.random() * 150, at);
      frequency.exponentialRampToValueAtTime(2200, at + 0.3);
      gain.setValueAtTime(0.0001, at);
      gain.linearRampToValueAtTime(level * 0.12, at + 0.05);
      gain.linearRampToValueAtTime(0.0001, at + 0.32);
    }, shaper);
    const burst = now + 0.32;
    const crackle = this.noise(0.7);
    const gain = context.createGain();
    gain.gain.setValueAtTime(level * 0.35, burst);
    gain.gain.exponentialRampToValueAtTime(0.0001, burst + 0.6);
    crackle.connect(this.filter("highpass", 3000)).connect(gain);
    gain.connect(this.destination);
    crackle.start(burst);
    crackle.onended = () => gain.disconnect();
    this.tone("sine", burst, 0.3, (frequency, thump, at) => {
      frequency.setValueAtTime(110, at);
      frequency.exponentialRampToValueAtTime(40, at + 0.25);
      thump.setValueAtTime(level * 0.5, at);
      thump.exponentialRampToValueAtTime(0.0001, at + 0.28);
    });
  }

  private ribbit(level: number) {
    const now = this.context.currentTime;
    [0, 0.13].forEach((offset) => {
      const wobble = this.context.createOscillator();
      const depth = this.context.createGain();
      wobble.frequency.value = 38;
      depth.gain.value = level * 0.12;
      this.tone("sawtooth", now + offset, 0.11, (frequency, gain, at) => {
        frequency.setValueAtTime(190, at);
        frequency.linearRampToValueAtTime(160, at + 0.1);
        gain.setValueAtTime(0.0001, at);
        gain.linearRampToValueAtTime(level * 0.3, at + 0.015);
        gain.linearRampToValueAtTime(0.0001, at + 0.1);
        wobble.connect(depth);
        depth.connect(gain);
        wobble.start(at);
        wobble.stop(at + 0.11);
      }, this.filter("bandpass", 420, 3));
    });
  }

  private quack(level: number) {
    const now = this.context.currentTime;
    const base = 380 * (1 + (Math.random() * 2 - 1) * 0.08);
    this.tone("sawtooth", now, 0.2, (frequency, gain, at) => {
      frequency.setValueAtTime(base, at);
      frequency.exponentialRampToValueAtTime(base * 0.66, at + 0.17);
      gain.setValueAtTime(0.0001, at);
      gain.linearRampToValueAtTime(level * 0.4, at + 0.012);
      gain.setValueAtTime(level * 0.4, at + 0.1);
      gain.linearRampToValueAtTime(0.0001, at + 0.18);
    }, this.filter("bandpass", 1100, 4));
  }

  private lute(level: number) {
    const now = this.context.currentTime;
    const note = PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)];
    [[note, "triangle", 0.5], [note * 1.004, "sawtooth", 0.1]].forEach(([frequency, type, weight]) => {
      const lowpass = this.filter("lowpass", 3200);
      lowpass.frequency.setValueAtTime(3200, now);
      lowpass.frequency.exponentialRampToValueAtTime(400, now + 1.1);
      this.tone(type as OscillatorType, now, 1.3, (param, gain, at) => {
        param.value = frequency as number;
        gain.setValueAtTime(0.0001, at);
        gain.exponentialRampToValueAtTime(level * (weight as number), at + 0.006);
        gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
      }, lowpass);
    });
  }

  /** Night-time cricket bed: a quiet loop that fades in and out. */
  setCrickets(on: boolean) {
    this.cricketsWanted = on;
    if (!on) {
      const current = this.crickets;
      if (!current) return;
      this.crickets = null;
      const now = this.context.currentTime;
      current.gain.gain.cancelScheduledValues(now);
      current.gain.gain.setValueAtTime(current.gain.gain.value, now);
      current.gain.gain.linearRampToValueAtTime(0, now + 3);
      current.source.stop(now + 3.2);
      current.source.onended = () => current.gain.disconnect();
      return;
    }
    if (this.crickets) return;
    void this.recording(CRICKETS).then((buffer) => {
      if (!buffer || !this.cricketsWanted || this.crickets) return;
      const gain = this.context.createGain();
      const now = this.context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.3, now + 4);
      gain.connect(this.destination);
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start();
      this.crickets = { source, gain };
    });
  }

  private recording(file: string): Promise<AudioBuffer | null> {
    let loading = this.buffers.get(file);
    if (!loading) {
      loading = fetch(`${BASE}${file}`)
        .then((response) => (response.ok ? response.arrayBuffer() : null))
        .then((data) => (data ? this.context.decodeAudioData(data) : null))
        .catch(() => null);
      this.buffers.set(file, loading);
    }
    return loading;
  }
}

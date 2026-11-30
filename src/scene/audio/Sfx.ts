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
}

const CUES: Record<SoundCue, CueSpec> = {
  jingle: { files: ["jingle_bells_long.mp3"], interval: 6, maxSeconds: 6 },
  hohoho: { files: ["ho_ho_ho.mp3"], interval: 2 },
  bark: { files: ["barking_dog.mp3"], interval: 0.5, rateSpread: 0.08 },
  barkLong: { files: ["barking_dog_long.mp3"], interval: 4 },
  growl: { files: ["bear_growl.mp3"], interval: 3 },
  roar: { files: ["dragon_roar.mp3"], interval: 4 },
  flame: { files: ["dragon_flame.mp3"], interval: 2.5, maxSeconds: 4 },
  meow: { files: ["cat_meow.mp3"], interval: 8 },
  chirp: { files: ["bird_chirping.mp3"], interval: 6, maxSeconds: 4 },
  cluck: { files: ["wings_of_freedom-chicken-sound-402826.mp3"], interval: 6 },
  squeak: { files: ["mouse-squeak.mp3"], interval: 1.6, rateSpread: 0.12, maxSeconds: 2.5 },
  crow: { files: ["crow.mp3"], interval: 7, maxSeconds: 4 },
  wings: { files: ["pigeon_flying.mp3"], interval: 3, maxSeconds: 3 },
  owl: { files: ["owl_tooting.mp3"], interval: 8, maxSeconds: 6 },
  howl: { files: ["wolf_howl.mp3"], interval: 20, maxSeconds: 10 },
  swing: { files: ["sword_swing.mp3", "sword_slash.mp3"], interval: 0.25, rateSpread: 0.06, maxSeconds: 1.5 },
  attack: { files: ["soldier_attack.mp3", "solider_attack_2.mp3", "phatphrogstudio-male-fighter-voice-2-heavy-attack-grunt-582547.mp3"], interval: 0.9, rateSpread: 0.06, maxSeconds: 2 },
  scream: { files: ["warrior_scream.mp3"], interval: 5 },
  screamMale: { files: ["male_scream.mp3"], interval: 0.5, rateSpread: 0.14 },
  screamFemale: { files: ["femal_scream.mp3"], interval: 0.5, rateSpread: 0.12 },
  hurt: { files: ["soldier_hurt.mp3", "soldier_hurt_2.mp3"], interval: 1, rateSpread: 0.05, maxSeconds: 2.5 },
  deploy: { files: ["army_deploy.mp3"], interval: 8 },
  arrow: { files: ["arrow_woosh.mp3", "arrow_woosh_2.mp3"], interval: 0.2, rateSpread: 0.05 },
};

const CRICKETS = "crockets.mp3";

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
    const file = spec.files[Math.floor(Math.random() * spec.files.length)];
    void this.recording(file).then((buffer) => {
      if (!buffer) return;
      const output = this.context.createGain();
      output.gain.value = level;
      output.connect(this.destination);
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      if (spec.rateSpread) source.playbackRate.value = 1 + (Math.random() * 2 - 1) * spec.rateSpread;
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

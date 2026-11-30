import { Music, type MusicMood } from "./audio/Music";

type Cue = "quest" | "spawn" | "permission" | "attack" | "complete";

export class VillageAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: Music | null = null;
  private enabled = false;
  private volume = 0.35;
  private musicLevel = 0.7;
  private mood: MusicMood = "peace";
  private calmTimer: ReturnType<typeof setTimeout> | undefined;

  get isEnabled() {
    return this.enabled;
  }

  get masterVolume() {
    return this.volume;
  }

  async setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      this.master?.gain.setTargetAtTime(0, this.context?.currentTime ?? 0, 0.08);
      this.music?.stop();
      return;
    }
    if (!this.context) this.initialize();
    await this.context?.resume();
    this.music?.start();
    this.master?.gain.setTargetAtTime(this.volume, this.context?.currentTime ?? 0, 0.12);
  }

  setVolume(value: number) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.enabled) this.master?.gain.setTargetAtTime(this.volume, this.context?.currentTime ?? 0, 0.08);
  }

  setMusicVolume(value: number) {
    this.musicLevel = Math.max(0, Math.min(1, value));
    this.music?.setVolume(this.musicLevel);
  }

  /** Epic music while the village is under attack; whimsical music once it has been calm for a while. */
  setThreat(active: boolean) {
    clearTimeout(this.calmTimer);
    if (active) {
      this.applyMood("battle");
      return;
    }
    if (this.mood === "battle") this.calmTimer = setTimeout(() => this.applyMood("peace"), 5000);
  }

  private applyMood(mood: MusicMood) {
    this.mood = mood;
    this.music?.setMood(mood);
  }

  play(cue: Cue) {
    if (!this.enabled) return;
    if (!this.context) this.initialize();
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    const notes: Record<Cue, number[]> = {
      quest: [392, 523, 659],
      spawn: [587, 784],
      permission: [740, 622],
      attack: [110, 147, 196],
      complete: [523, 659, 784],
    };
    const now = context.currentTime;
    notes[cue].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = cue === "attack" ? "triangle" : "sine";
      oscillator.frequency.setValueAtTime(frequency, now);
      envelope.gain.setValueAtTime(0.0001, now);
      envelope.gain.exponentialRampToValueAtTime(cue === "permission" ? 0.14 : 0.09, now + 0.025);
      envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.35 + index * 0.08);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.start(now + index * 0.07);
      oscillator.stop(now + 0.48 + index * 0.07);
    });
  }

  dispose() {
    clearTimeout(this.calmTimer);
    this.music?.dispose();
    this.music = null;
    this.context?.close();
    this.context = null;
    this.master = null;
  }

  private initialize() {
    const context = new AudioContext();
    const master = context.createGain();
    master.gain.value = this.enabled ? this.volume : 0;
    master.connect(context.destination);
    this.context = context;
    this.master = master;
    this.music = new Music(context, master, this.musicLevel);
    this.music.setMood(this.mood);
  }
}

export const villageAudio = new VillageAudio();

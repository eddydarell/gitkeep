import { Music, type MusicMood } from "./audio/Music";
import { Sfx } from "./audio/Sfx";
import { shouldPlayDuringAttack } from "./audio/threatPolicy";
import type { SoundCue } from "./world/context";

/** How loud the rain and thunder stay while focus music plays. */
const FOCUS_RAIN_LEVEL = 0.4;
const FOCUS_THUNDER_LEVEL = 0.5;

type Cue = "quest" | "spawn" | "permission" | "attack" | "complete" | "focus" | "rest" | "finish";

export class VillageAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private music: Music | null = null;
  private sfx: Sfx | null = null;
  private night = false;
  private ducked = false;
  private focusMusic = false;
  private raining = false;
  private underAttack = false;
  private enabled = false;
  private musicOn = true;
  private readonly masterLevel = 0.35;
  private musicLevel = 0.7;
  private sfxLevel = 0.8;
  private mood: MusicMood = "peace";
  private calmTimer: ReturnType<typeof setTimeout> | undefined;

  get isEnabled() {
    return this.enabled;
  }

  /** Whether the village background music is wanted; effects and announcements are unaffected. */
  get musicEnabled() {
    return this.musicOn;
  }

  get musicVolume() {
    return this.musicLevel;
  }

  get sfxVolume() {
    return this.sfxLevel;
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
    if (this.musicOn) this.music?.start();
    this.master?.gain.setTargetAtTime(this.masterLevel, this.context?.currentTime ?? 0, 0.12);
  }

  /** Turns only the background music on or off. Bells, barks, chimes and the choral girl stay as they are. */
  async setMusicEnabled(on: boolean) {
    this.musicOn = on;
    if (!on) {
      this.music?.stop();
      return;
    }
    if (!this.enabled) return;
    if (!this.context) this.initialize();
    await this.context?.resume();
    this.music?.start();
  }

  setSfxVolume(value: number) {
    this.sfxLevel = Math.max(0, Math.min(1, value));
    this.sfxGain?.gain.setTargetAtTime(this.sfxLevel, this.context?.currentTime ?? 0, 0.05);
  }

  setMusicVolume(value: number) {
    this.musicLevel = Math.max(0, Math.min(1, value));
    this.applyMusicVolume();
  }

  /** Music dips while a feature such as fireworks or a lute is playing. */
  setDuck(on: boolean) {
    this.ducked = on;
    this.applyMusicVolume();
  }

  /** Pomodoro music is playing: the rain bed sits underneath it and thunder is softened, so they blend instead of competing. */
  setFocusMusic(on: boolean) {
    if (on === this.focusMusic) return;
    this.focusMusic = on;
    this.applyMusicVolume();
  }

  private applyMusicVolume() {
    const rainBed = this.focusMusic && this.mood === "storm" ? FOCUS_RAIN_LEVEL : 1;
    this.music?.setVolume(this.musicLevel * (this.night ? 0.55 : 1) * (this.ducked ? 0.45 : 1) * rainBed);
  }

  /** Music is turned down at night. */
  setNight(night: boolean) {
    this.night = night;
    this.applyMusicVolume();
    this.sfx?.setCrickets(this.cricketsWanted());
  }

  /** The thunderstorm track replaces the usual music while it rains; crickets chirp by the puddles. */
  setRain(on: boolean) {
    if (on === this.raining) return;
    this.raining = on;
    this.sfx?.setCrickets(this.cricketsWanted());
    if (this.underAttack || this.mood === "battle") return;
    this.applyMood(on ? "storm" : "peace");
  }

  private cricketsWanted() {
    return (this.night || this.raining) && !this.underAttack;
  }

  /** A short effect such as bells, a bark or Santa's laugh; volume reflects distance from the camera. */
  playSfx(cue: SoundCue, volume = 1) {
    if (!this.enabled) return;
    if (this.underAttack && !shouldPlayDuringAttack(cue)) return;
    if (!this.context) this.initialize();
    this.sfx?.play(cue, cue === "thunder" && this.focusMusic ? volume * FOCUS_THUNDER_LEVEL : volume);
  }

  /** Epic music while the village is under attack; whimsical music once it has been calm for a while. */
  setThreat(active: boolean) {
    clearTimeout(this.calmTimer);
    this.underAttack = active;
    this.sfx?.setCrickets(this.cricketsWanted());
    if (active) {
      this.applyMood("battle");
      return;
    }
    if (this.mood === "battle") this.calmTimer = setTimeout(() => this.applyMood(this.raining ? "storm" : "peace"), 5000);
  }

  private applyMood(mood: MusicMood) {
    this.mood = mood;
    this.music?.setMood(mood);
    this.applyMusicVolume();
  }

  play(cue: Cue) {
    if (!this.enabled) return;
    if (!this.context) this.initialize();
    const context = this.context;
    const master = this.sfxGain;
    if (!context || !master) return;
    const notes: Record<Cue, number[]> = {
      quest: [392, 523, 659],
      spawn: [587, 784],
      permission: [740, 622],
      attack: [110, 147, 196],
      complete: [523, 659, 784],
      focus: [523, 659, 784, 1047],
      rest: [784, 659, 523],
      finish: [523, 659, 784, 1047, 1319],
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
    this.sfx = null;
    this.context?.close();
    this.context = null;
    this.master = null;
    this.sfxGain = null;
  }

  private initialize() {
    const context = new AudioContext();
    const master = context.createGain();
    master.gain.value = this.enabled ? this.masterLevel : 0;
    master.connect(context.destination);
    this.context = context;
    const sfxGain = context.createGain();
    sfxGain.gain.value = this.sfxLevel;
    sfxGain.connect(master);
    this.master = master;
    this.sfxGain = sfxGain;
    this.music = new Music(context, master, 0);
    this.sfx = new Sfx(context, sfxGain);
    this.applyMusicVolume();
    this.music.setMood(this.mood);
    this.sfx.setCrickets(this.cricketsWanted());
  }
}

export const villageAudio = new VillageAudio();

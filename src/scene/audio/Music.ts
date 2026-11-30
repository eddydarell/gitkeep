export type MusicMood = "peace" | "battle" | "storm";

const BASE = `${import.meta.env?.BASE_URL ?? "/"}audio/music/`;

export const MUSIC_TRACKS: Record<MusicMood, string[]> = {
  peace: ["The_Bards_Tale.mp3", "The_Old_Tower_Inn.mp3", "Minstrel_Dance.mp3", "Rejoicing.mp3"],
  battle: ["battleThemeA.mp3", "epc.mp3"],
  storm: ["thunderstorm.mp3"],
};

/** Seconds taken to fade a mood in, and the previous one out. */
const FADE_IN: Record<MusicMood, number> = { peace: 4, battle: 1.2, storm: 3 };
const FADE_OUT: Record<MusicMood, number> = { peace: 1.2, battle: 4, storm: 3 };

interface Voice {
  element: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  mood: MusicMood;
  track: string;
  retired: boolean;
}

/** Streams looping music through the Web Audio graph and crossfades between moods. */
export class Music {
  private readonly output: GainNode;
  private voices: Voice[] = [];
  private mood: MusicMood = "peace";
  private running = false;
  private lastTrack: Partial<Record<MusicMood, string>> = {};
  private cleanup: number[] = [];

  constructor(private readonly context: AudioContext, destination: AudioNode, volume: number) {
    this.output = context.createGain();
    this.output.gain.value = volume;
    this.output.connect(destination);
  }

  setVolume(value: number) {
    this.output.gain.setTargetAtTime(value, this.context.currentTime, 0.08);
  }

  setMood(mood: MusicMood) {
    if (mood === this.mood && this.current()) return;
    this.mood = mood;
    if (this.running) this.crossfadeTo(mood);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.voices.forEach((voice) => { if (!voice.retired) void voice.element.play().catch(() => undefined); });
    if (!this.current()) this.crossfadeTo(this.mood);
  }

  /** Pauses playback so a muted village costs nothing. */
  stop() {
    this.running = false;
    this.voices.forEach((voice) => voice.element.pause());
  }

  dispose() {
    this.running = false;
    this.cleanup.forEach((id) => window.clearTimeout(id));
    this.cleanup = [];
    [...this.voices].forEach((voice) => this.destroy(voice));
    this.output.disconnect();
  }

  private current() {
    return this.voices.find((voice) => !voice.retired);
  }

  private pick(mood: MusicMood) {
    const tracks = MUSIC_TRACKS[mood];
    const choices = tracks.length > 1 ? tracks.filter((track) => track !== this.lastTrack[mood]) : tracks;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  private crossfadeTo(mood: MusicMood) {
    const now = this.context.currentTime;
    this.voices.filter((voice) => !voice.retired).forEach((voice) => this.retire(voice, FADE_OUT[voice.mood] ?? 2, now));

    const track = this.pick(mood);
    this.lastTrack[mood] = track;
    const element = new Audio(`${BASE}${track}`);
    element.preload = "auto";
    element.loop = MUSIC_TRACKS[mood].length === 1;
    const source = this.context.createMediaElementSource(element);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE_IN[mood]);
    source.connect(gain);
    gain.connect(this.output);
    const voice: Voice = { element, source, gain, mood, track, retired: false };
    // Move on to another track of the same mood once this one finishes.
    element.addEventListener("ended", () => {
      if (!voice.retired && this.running) this.crossfadeTo(this.mood);
    });
    element.addEventListener("error", () => {
      if (!voice.retired) this.destroy(voice);
    });
    this.voices.push(voice);
    void element.play().catch(() => undefined);
  }

  private retire(voice: Voice, seconds: number, now: number) {
    voice.retired = true;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now);
    voice.gain.gain.linearRampToValueAtTime(0.0001, now + seconds);
    const id = window.setTimeout(() => {
      this.cleanup = this.cleanup.filter((value) => value !== id);
      this.destroy(voice);
    }, seconds * 1000 + 100);
    this.cleanup.push(id);
  }

  private destroy(voice: Voice) {
    voice.retired = true;
    voice.element.pause();
    voice.element.removeAttribute("src");
    voice.element.load();
    voice.source.disconnect();
    voice.gain.disconnect();
    this.voices = this.voices.filter((value) => value !== voice);
  }
}

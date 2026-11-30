type Cue = "quest" | "spawn" | "permission" | "attack" | "complete";

export class VillageAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambient: OscillatorNode[] = [];
  private enabled = false;
  private volume = 0.35;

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
      return;
    }
    if (!this.context) this.initialize();
    await this.context?.resume();
    this.master?.gain.setTargetAtTime(this.volume, this.context?.currentTime ?? 0, 0.12);
  }

  setVolume(value: number) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.enabled) this.master?.gain.setTargetAtTime(this.volume, this.context?.currentTime ?? 0, 0.08);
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
    this.ambient.forEach((oscillator) => oscillator.stop());
    this.context?.close();
    this.ambient = [];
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
    // A quiet, opt-in drone makes the scene feel inhabited without relying on bundled audio.
    [130.81, 164.81, 196].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.value = index === 0 ? 0.012 : 0.006;
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start();
      this.ambient.push(oscillator);
    });
  }
}

export const villageAudio = new VillageAudio();

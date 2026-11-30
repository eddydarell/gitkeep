export type Phase = "day" | "night";

/** Seconds of simulation time (at 1× speed) for the daytime half of the cycle. */
export const DAY_LENGTH = 15 * 60;
export const NIGHT_LENGTH = 10 * 60;
export const CYCLE_LENGTH = DAY_LENGTH + NIGHT_LENGTH;
/** Length of the dusk and dawn fades, centred on the day/night boundary. */
export const TWILIGHT = 40;

const smooth = (value: number) => value * value * (3 - 2 * value);

export function phaseAt(time: number): Phase {
  const t = ((time % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  return t < DAY_LENGTH ? "day" : "night";
}

/** How bright the world is, from 0 (full night) to 1 (full day), including the dusk and dawn fades. */
export function daylightAt(time: number): number {
  const t = ((time % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  const h = TWILIGHT / 2;
  let x: number;
  if (t < h) x = 0.5 + t / (2 * h);
  else if (t < DAY_LENGTH - h) x = 1;
  else if (t < DAY_LENGTH + h) x = 1 - (t - (DAY_LENGTH - h)) / (2 * h);
  else if (t < CYCLE_LENGTH - h) x = 0;
  else x = (t - (CYCLE_LENGTH - h)) / (2 * h);
  return smooth(Math.min(1, Math.max(0, x)));
}

/** Progress through the current phase, from 0 to 1. */
export function phaseProgress(time: number): number {
  const t = ((time % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  return t < DAY_LENGTH ? t / DAY_LENGTH : (t - DAY_LENGTH) / NIGHT_LENGTH;
}

/** In-game 24h clock: day half spans 06:00..18:00, night half 18:00..06:00. */
export function clockLabel(time: number): { hours: number; minutes: number; label: string } {
  const t = ((time % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH;
  const total = t < DAY_LENGTH
    ? 360 + (t / DAY_LENGTH) * 720
    : 1080 + ((t - DAY_LENGTH) / NIGHT_LENGTH) * 720;
  const whole = Math.floor(total + 1e-9) % 1440;
  const hours = Math.floor(whole / 60);
  const minutes = whole % 60;
  return { hours, minutes, label: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}` };
}

export class DayNight {
  time: number;

  constructor(start = 120) {
    this.time = start;
  }

  get phase(): Phase {
    return phaseAt(this.time);
  }

  get daylight(): number {
    return daylightAt(this.time);
  }

  get progress(): number {
    return phaseProgress(this.time);
  }

  /** Moves the clock on; returns the new phase if it changed. */
  advance(delta: number): Phase | null {
    const before = this.phase;
    this.time = (this.time + delta) % CYCLE_LENGTH;
    const after = this.phase;
    return after !== before ? after : null;
  }

  /** Jumps to the start of a phase; returns true if the phase changed. */
  set(phase: Phase): boolean {
    if (this.phase === phase) return false;
    this.time = phase === "day" ? 0 : DAY_LENGTH;
    return true;
  }

  toggle(): Phase {
    const next: Phase = this.phase === "day" ? "night" : "day";
    this.set(next);
    return next;
  }
}

/** How long focus music takes to fade in or out across a phase change. */
export const MUSIC_FADE_MS = 700;

/** Linear fade level from `from` to `to` at `progress` in 0..1, clamped. */
export function fadeLevel(from: number, to: number, progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return from + (to - from) * t;
}

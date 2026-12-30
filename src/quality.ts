export type QualityProfile = "auto" | "balanced" | "performance" | "battery";
export type PowerSource = "battery" | "plugged-in" | "unknown";
export type QualityLevel = "high" | "medium" | "low";

export interface QualitySettings {
  fps: number;
  pixelRatio: number;
  shadows: boolean;
  shadowSize: number;
}

export const QUALITY_KEY = "gitkeep-quality-profile";
export const QUALITY_LABELS: Record<QualityProfile, string> = {
  auto: "Auto", balanced: "Balanced", performance: "Performance", battery: "Battery Saver",
};

export function parseProfile(value: string | null): QualityProfile {
  return value === "balanced" || value === "performance" || value === "battery" ? value : "auto";
}

export function powerSourceFromBattery(charging: boolean, level: number): PowerSource {
  // shortcut: full-and-charging is ambiguous, so use Balanced until a reliable native source is available.
  if (charging && level === 1) return "unknown";
  return charging ? "plugged-in" : "battery";
}

export function baseQuality(profile: QualityProfile, power: PowerSource): { fps: number; level: QualityLevel } {
  if (profile === "performance" || (profile === "auto" && power === "plugged-in")) return { fps: 60, level: "high" };
  if (profile === "battery" || (profile === "auto" && power === "battery")) return { fps: 30, level: "low" };
  return { fps: 30, level: "medium" };
}

export function qualitySettings(fps: number, level: QualityLevel): QualitySettings {
  if (level === "high") return { fps, pixelRatio: 1.75, shadows: true, shadowSize: 2048 };
  if (level === "medium") return { fps, pixelRatio: 1.25, shadows: true, shadowSize: 1024 };
  return { fps, pixelRatio: 1, shadows: false, shadowSize: 1024 };
}

/** Preserve cadence without treating a frame accepted just inside the tolerance as overdue. */
export function nextFrameTime(last: number, now: number, fps: number): number | null {
  const interval = 1000 / fps;
  const elapsed = now - last;
  if (elapsed < interval - 1) return null;
  return elapsed >= interval ? now - (elapsed % interval) : now;
}

const LEVELS: QualityLevel[] = ["low", "medium", "high"];

/** Adapt only after sustained missed frames; recover more slowly than we degrade. */
export class QualityController {
  private levelIndex: number;
  private maximumIndex: number;
  private slow = 0;
  private fast = 0;
  readonly fps: number;

  constructor(profile: QualityProfile, power: PowerSource) {
    const base = baseQuality(profile, power);
    this.fps = base.fps;
    this.maximumIndex = LEVELS.indexOf(base.level);
    this.levelIndex = this.maximumIndex;
  }

  get settings(): QualitySettings { return qualitySettings(this.fps, LEVELS[this.levelIndex]); }

  sample(achievedFps: number): boolean {
    if (!Number.isFinite(achievedFps) || achievedFps < 0) return false;
    if (achievedFps < this.fps * 0.8) { this.slow++; this.fast = 0; }
    else if (achievedFps >= this.fps * 0.95) { this.fast++; this.slow = 0; }
    else { this.slow = 0; this.fast = 0; }
    if (this.slow >= 3 && this.levelIndex > 0) { this.levelIndex--; this.slow = 0; return true; }
    if (this.fast >= 6 && this.levelIndex < this.maximumIndex) { this.levelIndex++; this.fast = 0; return true; }
    return false;
  }
}

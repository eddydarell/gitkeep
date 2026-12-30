/**
 * Preferences that follow you across restarts and between the browser and the desktop app. The bridge stores them in
 * ~/.gitkeep/gitkeep.json; each browser origin keeps a copy in localStorage so the first paint needs no network.
 * Only these keys are ever synced. Running Pomodoro state, graves and PR marks are deliberately not included.
 */
export const SYNCED_SETTING_KEYS = [
  "gitkeep-theme",
  "gitkeep-peaceful",
  "gitkeep-christmas",
  "gitkeep-weather",
  "gitkeep-village-music",
  "gitkeep-spotify-lyrics",
  "gitkeep-music-volume",
  "gitkeep-sfx-volume",
  "gitkeep-panels",
  "gitkeep-quality-profile",
  "gitkeep-pomodoro-prefs",
  "gitkeep-unit-overrides",
  "gitkeep-realm",
  "gitkeep-playback-speed",
  "gitkeep-quest-prompt",
  "gitkeep-quest-model",
  "gitkeep-chronicle-content",
  "gitkeep-chronicle-retention-days",
] as const;

const KEYS: ReadonlySet<string> = new Set(SYNCED_SETTING_KEYS);

export const MAX_SETTING_LENGTH = 16_000;

export type SettingsPatch = Record<string, string | null>;

export const isSyncedSetting = (key: string): boolean => KEYS.has(key);

/** A validated patch (a string sets a key, null clears it), or null when anything in it is not allowed. */
export function sanitizeSettingsPatch(input: unknown): SettingsPatch | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const patch: SettingsPatch = {};
  for (const [key, value] of Object.entries(input)) {
    if (!KEYS.has(key)) return null;
    if (value !== null && (typeof value !== "string" || value.length > MAX_SETTING_LENGTH)) return null;
    if (value !== null && key === "gitkeep-chronicle-content" && value !== "on" && value !== "off") return null;
    if (value !== null && key === "gitkeep-chronicle-retention-days" && !["unlimited", "30", "90", "365"].includes(value)) return null;
    if (value !== null && key === "gitkeep-spotify-lyrics" && !["off", "sometimes", "often"].includes(value)) return null;
    patch[key] = value;
  }
  return patch;
}

/** Keeps only the known keys with string values; used when reading what the bridge has stored. */
export function pickSyncedSettings(input: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof input !== "object" || input === null) return result;
  for (const [key, value] of Object.entries(input)) {
    if (KEYS.has(key) && typeof value === "string" && value.length <= MAX_SETTING_LENGTH) result[key] = value;
  }
  return result;
}

/**
 * Decides what to do when the app starts: whatever the bridge has wins (so every window agrees), and anything only this
 * browser has is uploaded once so existing users keep their settings.
 */
export function reconcileSettings(local: Record<string, string | null>, server: Record<string, string>) {
  const apply: Record<string, string> = {};
  const upload: Record<string, string> = {};
  for (const key of SYNCED_SETTING_KEYS) {
    const mine = local[key] ?? null;
    const theirs = server[key];
    if (theirs !== undefined) {
      if (theirs !== mine) apply[key] = theirs;
    } else if (mine !== null) {
      upload[key] = mine;
    }
  }
  return { apply, upload };
}

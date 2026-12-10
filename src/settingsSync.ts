import { isSyncedSetting, pickSyncedSettings, reconcileSettings, SYNCED_SETTING_KEYS, type SettingsPatch } from "./syncedSettings";

const ENDPOINT = "/api/settings";
const HEADERS = { "Content-Type": "application/json", "X-Gitkeep-Request": "1" };
const DEBOUNCE_MS = 400;
const RETRY_MS = 5000;

let rawSet: ((this: Storage, key: string, value: string) => void) | null = null;
let rawRemove: ((this: Storage, key: string) => void) | null = null;
const pending: SettingsPatch = {};
let timer: number | undefined;
let installed = false;

const store = (): Storage | null => {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
};

async function send(keepalive = false): Promise<void> {
  window.clearTimeout(timer);
  timer = undefined;
  const batch = { ...pending };
  if (!Object.keys(batch).length) return;
  try {
    const response = await fetch(ENDPOINT, { method: "POST", headers: HEADERS, body: JSON.stringify({ settings: batch }), keepalive });
    // A rejected batch will never succeed, so drop it; a server error or offline bridge is retried.
    if (response.ok || (response.status >= 400 && response.status < 500)) {
      for (const [key, value] of Object.entries(batch)) if (pending[key] === value) delete pending[key];
      return;
    }
  } catch { /* The bridge is not reachable yet. */ }
  if (!keepalive && Object.keys(pending).length) timer = window.setTimeout(() => void send(), RETRY_MS);
}

function queue(key: string, value: string | null) {
  pending[key] = value;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void send(), DEBOUNCE_MS);
}

/**
 * Mirrors writes to the synced keys to the bridge. Components keep using localStorage as before; this watches the writes.
 * Safe to call more than once.
 */
export function installSettingsSync() {
  const storage = store();
  if (installed || !storage || typeof window === "undefined") return;
  installed = true;
  rawSet = Storage.prototype.setItem;
  rawRemove = Storage.prototype.removeItem;
  Storage.prototype.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
    const synced = this === store() && isSyncedSetting(key);
    const before = synced ? this.getItem(key) : null;
    rawSet!.call(this, key, value);
    if (synced && before !== String(value)) queue(key, String(value));
  };
  Storage.prototype.removeItem = function patchedRemoveItem(this: Storage, key: string) {
    const synced = this === store() && isSyncedSetting(key);
    const had = synced && this.getItem(key) !== null;
    rawRemove!.call(this, key);
    if (had) queue(key, null);
  };
  const flush = () => { if (Object.keys(pending).length) void send(true); };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
}

/**
 * Loads the saved settings from the bridge into localStorage before the app renders, so every component starts from them.
 * Never blocks for long and never throws: if the bridge is slow or down, the local copy is used.
 */
export async function hydrateSettings(timeoutMs = 1500): Promise<void> {
  const storage = store();
  if (!storage || typeof window === "undefined") return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(ENDPOINT, { signal: controller.signal });
    if (!response.ok) return;
    const server = pickSyncedSettings(((await response.json()) as { settings?: unknown }).settings);
    const local: Record<string, string | null> = {};
    for (const key of SYNCED_SETTING_KEYS) local[key] = storage.getItem(key);
    const { apply, upload } = reconcileSettings(local, server);
    const write = rawSet ?? Storage.prototype.setItem;
    for (const [key, value] of Object.entries(apply)) write.call(storage, key, value);
    for (const [key, value] of Object.entries(upload)) queue(key, value);
  } catch {
    // Offline or slow: carry on with what this browser has.
  } finally {
    window.clearTimeout(timeout);
  }
}

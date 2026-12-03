import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { sanitizeSession, type SessionRecord } from "../../src/pomodoro.js";

const MAX_SESSIONS = 5000;

interface PomodoroFile {
  version: 1;
  sessions: SessionRecord[];
  /** Folder of audio files to play during focus; null means the default folder. */
  musicDir: string | null;
}

export interface PomodoroStoreOptions {
  /** Directory holding pomodoro.json; defaults to ~/.gitkeep. */
  dir?: string;
}

/** Saved Pomodoro sessions and the music folder setting, kept in ~/.gitkeep/pomodoro.json. */
export class PomodoroStore {
  private readonly dir: string;
  private data: PomodoroFile = { version: 1, sessions: [], musicDir: null };
  private queue: Promise<void> = Promise.resolve();

  constructor(options: PomodoroStoreOptions = {}) {
    this.dir = options.dir ?? join(homedir(), ".gitkeep");
  }

  get path() {
    return join(this.dir, "pomodoro.json");
  }

  get defaultMusicDir() {
    return join(this.dir, "focus-music");
  }

  get musicDir() {
    return this.data.musicDir ?? this.defaultMusicDir;
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.path, "utf8")) as Partial<PomodoroFile>;
      const sessions = (parsed.sessions ?? []).map((item) => sanitizeSession(item)).filter((item): item is SessionRecord => item !== null);
      this.data = { version: 1, sessions, musicDir: typeof parsed.musicDir === "string" && isAbsolute(parsed.musicDir) ? parsed.musicDir : null };
    } catch {
      // First run or unreadable file: start fresh.
    }
    return this;
  }

  list(): SessionRecord[] {
    return [...this.data.sessions].sort((a, b) => b.startedAt - a.startedAt);
  }

  get(id: string) {
    return this.data.sessions.find((session) => session.id === id);
  }

  /** Stores a session once. A repeated id returns the saved record and `created: false`, so retries never double count. */
  async add(record: SessionRecord): Promise<{ record: SessionRecord; created: boolean }> {
    const existing = this.get(record.id);
    if (existing) return { record: existing, created: false };
    this.data.sessions.push(record);
    if (this.data.sessions.length > MAX_SESSIONS) {
      this.data.sessions.sort((a, b) => a.startedAt - b.startedAt);
      this.data.sessions.splice(0, this.data.sessions.length - MAX_SESSIONS);
    }
    await this.flush();
    return { record, created: true };
  }

  async update(id: string, patch: { name?: string; notes?: string; goal?: string }): Promise<SessionRecord | null> {
    const session = this.get(id);
    if (!session) return null;
    const clean = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
    if (typeof patch.name === "string" && clean(patch.name, 80)) session.name = clean(patch.name, 80);
    if (typeof patch.notes === "string") session.notes = clean(patch.notes, 1000) || undefined;
    if (typeof patch.goal === "string") session.goal = clean(patch.goal, 200) || undefined;
    await this.flush();
    return session;
  }

  async remove(id: string) {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((session) => session.id !== id);
    if (this.data.sessions.length === before) return false;
    await this.flush();
    return true;
  }

  async setMusicDir(dir: string | null) {
    this.data.musicDir = dir;
    await this.flush();
  }

  flush(): Promise<void> {
    this.queue = this.queue.then(async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const temporary = `${this.path}.tmp`;
      await writeFile(temporary, JSON.stringify(this.data), { mode: 0o600 });
      await rename(temporary, this.path);
    }).catch(() => undefined);
    return this.queue;
  }
}

/* ---------- music folder ---------- */

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".wav", ".flac", ".webm"]);
const MAX_TRACKS = 500;
const MAX_VISITED = 4000;
const MAX_DEPTH = 3;

export interface MusicTrack { id: string; name: string }

export const trackId = (relativePath: string) => Buffer.from(relativePath, "utf8").toString("base64url");
export const decodeTrackId = (id: string) => Buffer.from(id, "base64url").toString("utf8");

/** Expands a leading ~ and requires an absolute path. */
export function resolveMusicDir(input: string): string | null {
  const trimmed = input.trim();
  const expanded = trimmed === "~" ? homedir() : trimmed.startsWith("~/") ? join(homedir(), trimmed.slice(2)) : trimmed;
  return isAbsolute(expanded) ? resolve(expanded) : null;
}

export async function listTracks(root: string): Promise<MusicTrack[]> {
  const tracks: MusicTrack[] = [];
  let visited = 0;
  const walk = async (directory: string, depth: number): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (tracks.length >= MAX_TRACKS || ++visited > MAX_VISITED) return;
      if (entry.name.startsWith(".")) continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(full, depth + 1);
      } else if (entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        const rel = relative(root, full);
        tracks.push({ id: trackId(rel), name: rel.replace(extname(rel), "").split(sep).join(" / ") });
      }
    }
  };
  await walk(root, 0);
  return tracks;
}

/** The file for a track id, only if it sits inside `root` and is a plain audio file. */
export async function trackPath(root: string, id: string): Promise<string | null> {
  const full = resolve(root, decodeTrackId(id));
  if (full !== root && !full.startsWith(root + sep)) return null;
  if (!AUDIO_EXTENSIONS.has(extname(full).toLowerCase())) return null;
  try {
    return (await stat(full)).isFile() ? full : null;
  } catch {
    return null;
  }
}

export async function isDirectory(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

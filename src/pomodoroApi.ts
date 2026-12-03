import type { SessionRecord } from "./pomodoro";

const HEADERS = { "Content-Type": "application/json", "X-Gitkeep-Request": "1" };

export async function fetchSessions(): Promise<SessionRecord[] | null> {
  try {
    const response = await fetch("/api/pomodoro/sessions");
    return response.ok ? ((await response.json()) as { sessions: SessionRecord[] }).sessions : null;
  } catch {
    return null;
  }
}

export async function saveSession(record: SessionRecord): Promise<boolean> {
  try {
    const response = await fetch("/api/pomodoro/sessions", { method: "POST", headers: HEADERS, body: JSON.stringify(record) });
    return response.ok;
  } catch {
    return false;
  }
}

export async function patchSession(id: string, patch: { name?: string; notes?: string; goal?: string }): Promise<SessionRecord | null> {
  try {
    const response = await fetch(`/api/pomodoro/sessions/${encodeURIComponent(id)}`, { method: "PATCH", headers: HEADERS, body: JSON.stringify(patch) });
    return response.ok ? ((await response.json()) as { session: SessionRecord }).session : null;
  } catch {
    return null;
  }
}

export async function deleteSession(id: string): Promise<boolean> {
  try {
    return (await fetch(`/api/pomodoro/sessions/${encodeURIComponent(id)}`, { method: "DELETE", headers: HEADERS })).ok;
  } catch {
    return false;
  }
}

export interface MusicLibrary {
  dir: string;
  defaultDir: string;
  custom: boolean;
  exists: boolean;
  tracks: Array<{ id: string; name: string }>;
}

export async function fetchMusic(): Promise<MusicLibrary | null> {
  try {
    const response = await fetch("/api/pomodoro/music");
    return response.ok ? ((await response.json()) as MusicLibrary) : null;
  } catch {
    return null;
  }
}

export async function setMusicFolder(dir: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = await fetch("/api/pomodoro/music/folder", { method: "POST", headers: HEADERS, body: JSON.stringify({ dir }) });
    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error ?? "Could not use that folder" };
  } catch {
    return { ok: false, error: "The bridge is unavailable" };
  }
}

export const trackUrl = (id: string) => `/api/pomodoro/music/${encodeURIComponent(id)}`;

import type { LyricsResult } from "./lyrics";

const HEADERS = { "Content-Type": "application/json", "X-Gitkeep-Request": "1" };

export interface SpotifyStatus {
  configured: boolean;
  ok: boolean;
  /** Client id and secret are in .env, so the Spotify login works. */
  canLogin?: boolean;
  loggedIn?: boolean;
  /** Must be registered under Redirect URIs in the Spotify app's settings. */
  redirectUri?: string;
  name?: string;
  premium?: boolean;
  error?: string;
  code?: string;
  /** Seconds Spotify asked us to wait after rate limiting. */
  retryAfter?: number;
}

export interface SpotifyTrack {
  uri: string;
  name: string;
  duration_ms: number;
  artists: Array<{ name: string }>;
  album?: { name: string; release_date?: string; images: Array<{ url: string; width: number }> };
  external_urls?: { spotify?: string };
}

export interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  volume_percent: number | null;
}

export interface SpotifyPlayback {
  is_playing: boolean;
  progress_ms: number | null;
  item: SpotifyTrack | null;
  device: SpotifyDevice | null;
}

export interface SpotifySnapshot {
  state: SpotifyPlayback | null;
  devices: SpotifyDevice[];
}

export type SpotifyControl =
  | { action: "play"; deviceId?: string; uris?: string[]; contextUri?: string }
  | { action: "pause" | "next" | "previous"; deviceId?: string }
  | { action: "volume"; volume: number; deviceId?: string }
  | { action: "seek"; positionMs: number; deviceId?: string }
  | { action: "transfer"; deviceId: string; play?: boolean };

export class SpotifyRequestError extends Error {
  constructor(message: string, readonly code: string, readonly retryAfter?: number) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new SpotifyRequestError("The village server could not be reached.", "failed");
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string; retryAfter?: number };
  if (!response.ok) throw new SpotifyRequestError(body.error ?? `Spotify answered ${response.status}`, body.code ?? "failed", body.retryAfter);
  return body;
}

export async function fetchLyrics(track: SpotifyTrack, signal?: AbortSignal): Promise<LyricsResult | null> {
  const artist = track.artists[0]?.name;
  if (!artist) return null;
  const query = new URLSearchParams({ track: track.name, artist, duration: String(Math.round(track.duration_ms / 1000)) });
  if (track.album?.name) query.set("album", track.album.name);
  try {
    return (await request<{ lyrics: LyricsResult | null }>(`/api/spotify/lyrics?${query.toString()}`, { signal })).lyrics;
  } catch {
    return null;
  }
}

export const spotifyApi = {
  status: () => request<SpotifyStatus>("/api/spotify/status"),
  player: () => request<SpotifySnapshot>("/api/spotify/player"),
  logout: () => request<{ ok: true }>("/api/spotify/logout", { method: "POST", headers: HEADERS }),
  token: async () => (await request<{ token: string }>("/api/spotify/token", { method: "POST", headers: HEADERS })).token,
  search: async (query: string) => (await request<{ tracks: SpotifyTrack[] }>(`/api/spotify/search?q=${encodeURIComponent(query)}`)).tracks,
  control: (control: SpotifyControl) => request<{ ok: true }>("/api/spotify/control", { method: "POST", headers: HEADERS, body: JSON.stringify(control) }),
};

/** The device a "play this" should go to: the active one, else the village's own player, else the first listed. */
export function targetDevice(devices: SpotifyDevice[], localId: string | null): string | undefined {
  return (devices.find((device) => device.is_active) ?? devices.find((device) => device.id && device.id === localId) ?? devices.find((device) => device.id))?.id ?? undefined;
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function artSorted(track: SpotifyTrack) {
  return [...(track.album?.images ?? [])].sort((a, b) => a.width - b.width);
}

export function smallestArt(track: SpotifyTrack): string | undefined {
  const images = artSorted(track);
  return images.find((image) => image.width >= 64)?.url ?? images[0]?.url;
}

export function largestArt(track: SpotifyTrack): string | undefined {
  return artSorted(track).at(-1)?.url;
}

/** `spotify:playlist:id` for an open.spotify.com link or a Spotify URI of a track, album, playlist or artist; null for anything else. */
export function spotifyUriFromLink(text: string): string | null {
  const value = text.trim();
  const uri = value.match(/^spotify:(track|album|playlist|artist):([A-Za-z0-9]{10,40})$/);
  if (uri) return value;
  try {
    const url = new URL(value);
    if (url.hostname !== "open.spotify.com") return null;
    const parts = url.pathname.split("/").filter(Boolean).filter((part) => !part.startsWith("intl-"));
    const [kind, id] = parts;
    return /^(track|album|playlist|artist)$/.test(kind ?? "") && /^[A-Za-z0-9]{10,40}$/.test(id ?? "") ? `spotify:${kind}:${id}` : null;
  } catch {
    return null;
  }
}

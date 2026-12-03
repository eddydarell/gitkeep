import { readFile } from "node:fs/promises";

const API = "https://api.spotify.com/v1";

export type SpotifyFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type ControlRequest =
  | { action: "play"; deviceId?: string; uris?: string[]; contextUri?: string }
  | { action: "pause" | "next" | "previous"; deviceId?: string }
  | { action: "volume"; volume: number; deviceId?: string }
  | { action: "seek"; positionMs: number; deviceId?: string }
  | { action: "transfer"; deviceId: string; play?: boolean };

export class SpotifyError extends Error {
  constructor(readonly status: number, message: string, readonly code: "no-token" | "expired" | "forbidden" | "no-device" | "rate-limited" | "failed", readonly retryAfter?: number) {
    super(message);
  }
}

/** Reads one value from the .env file (re-read on every call, so edits need no restart), else from the environment. */
export async function readEnvValue(name: string, envFile = ".env", env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  try {
    const text = await readFile(envFile, "utf8");
    const match = text.match(new RegExp(`^\\s*${name}\\s*=\\s*(.*)$`, "m"));
    const value = match?.[1].trim().replace(/^(["'])(.*)\1$/, "$2");
    if (value) return value;
  } catch {
    /* no .env file */
  }
  return env[name]?.trim() || null;
}

export interface TokenSource {
  token(): Promise<string | null>;
  /** Gets a fresh token after a 401; null if there is no way to. */
  renew?(): Promise<string | null>;
}

/** Turns a control request into the Spotify Web API call that performs it. */
export function controlCall(request: ControlRequest): { method: "PUT" | "POST"; path: string; body?: unknown } {
  const device = (id?: string) => (id ? `device_id=${encodeURIComponent(id)}` : "");
  const withQuery = (path: string, ...parts: string[]) => {
    const query = parts.filter(Boolean).join("&");
    return query ? `${path}?${query}` : path;
  };
  switch (request.action) {
    case "play": {
      const body: Record<string, unknown> = {};
      if (request.uris?.length) body.uris = request.uris;
      else if (request.contextUri) body.context_uri = request.contextUri;
      return { method: "PUT", path: withQuery("/me/player/play", device(request.deviceId)), body: Object.keys(body).length ? body : undefined };
    }
    case "pause":
      return { method: "PUT", path: withQuery("/me/player/pause", device(request.deviceId)) };
    case "next":
      return { method: "POST", path: withQuery("/me/player/next", device(request.deviceId)) };
    case "previous":
      return { method: "POST", path: withQuery("/me/player/previous", device(request.deviceId)) };
    case "volume": {
      const percent = Math.min(100, Math.max(0, Math.round(Number(request.volume))));
      return { method: "PUT", path: withQuery("/me/player/volume", `volume_percent=${percent}`, device(request.deviceId)) };
    }
    case "seek": {
      const position = Math.max(0, Math.round(Number(request.positionMs)));
      return { method: "PUT", path: withQuery("/me/player/seek", `position_ms=${position}`, device(request.deviceId)) };
    }
    case "transfer":
      return { method: "PUT", path: "/me/player", body: { device_ids: [request.deviceId], play: request.play ?? true } };
  }
}

export function validControl(value: unknown): value is ControlRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Record<string, unknown>;
  const optionalString = (field: unknown) => field === undefined || (typeof field === "string" && field.length < 200);
  if (!optionalString(request.deviceId)) return false;
  switch (request.action) {
    case "play":
      return optionalString(request.contextUri)
        && (request.uris === undefined || (Array.isArray(request.uris) && request.uris.length <= 50 && request.uris.every((uri) => typeof uri === "string" && /^spotify:track:\w+$/.test(uri))))
        && (request.contextUri === undefined || /^spotify:(album|playlist|artist):\w+$/.test(String(request.contextUri)));
    case "pause": case "next": case "previous":
      return true;
    case "volume":
      return typeof request.volume === "number" && Number.isFinite(request.volume);
    case "seek":
      return typeof request.positionMs === "number" && Number.isFinite(request.positionMs);
    case "transfer":
      return typeof request.deviceId === "string" && request.deviceId.length > 0;
    default:
      return false;
  }
}

export function waitLabel(seconds: number): string {
  if (seconds < 90) return `${Math.ceil(seconds)} seconds`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round(seconds / 3600)} hours`;
}

async function failure(response: Response): Promise<SpotifyError> {
  let detail = "";
  let reason = "";
  try {
    const body = (await response.json()) as { error?: { message?: string; reason?: string } | string };
    detail = typeof body.error === "string" ? body.error : body.error?.message ?? "";
    reason = typeof body.error === "object" ? body.error?.reason ?? "" : "";
    if (typeof body.error === "object" && body.error?.reason === "NO_ACTIVE_DEVICE") return new SpotifyError(404, "No active Spotify device. Pick one below or play in the village.", "no-device");
  } catch {
    /* no body */
  }
  if (response.status === 401) return new SpotifyError(401, "The Spotify token has expired. Log in with Spotify again.", "expired");
  if (response.status === 403) return new SpotifyError(403, detail || "Spotify refused this. Playback control needs Premium and the streaming, user-modify-playback-state and user-read-playback-state scopes.", "forbidden");
  if (response.status === 404) return new SpotifyError(404, "No active Spotify device. Pick one below or play in the village.", "no-device");
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    const retryAfter = Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
    return new SpotifyError(429, `Spotify says this app's development-mode quota is used up${reason === "QUOTA_EXCEEDED" ? "" : " (rate limited)"}${retryAfter ? `; it asks us to wait ${waitLabel(retryAfter)}` : ""}.`, "rate-limited", retryAfter);
  }
  return new SpotifyError(response.status, detail || `Spotify answered ${response.status}`, "failed");
}

export class SpotifyApi {
  constructor(private readonly source: TokenSource, private readonly doFetch: SpotifyFetch = fetch) {}

  async token(): Promise<string> {
    const token = await this.source.token();
    if (!token) throw new SpotifyError(401, "Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env, then log in with Spotify.", "no-token");
    return token;
  }

  private async call(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    const send = (token: string) => this.doFetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    let response = await send(await this.token());
    if (response.status === 401 && this.source.renew) {
      const renewed = await this.source.renew();
      if (renewed) response = await send(renewed);
    }
    if (!response.ok) throw await failure(response);
    return response;
  }

  private async json<T>(path: string): Promise<T | null> {
    const response = await this.call(path);
    return response.status === 204 ? null : ((await response.json()) as T);
  }

  profile() {
    return this.json<{ display_name?: string; id: string; product?: string }>("/me");
  }

  async player() {
    const [state, devices] = await Promise.all([
      this.json<unknown>("/me/player?additional_types=track"),
      this.json<{ devices: unknown[] }>("/me/player/devices"),
    ]);
    return { state, devices: devices?.devices ?? [] };
  }

  search(query: string) {
    return this.json<{ tracks: { items: unknown[] } }>(`/search?type=track&limit=8&q=${encodeURIComponent(query)}`);
  }

  async control(request: ControlRequest) {
    const call = controlCall(request);
    await this.call(call.path, { method: call.method, body: call.body });
  }
}

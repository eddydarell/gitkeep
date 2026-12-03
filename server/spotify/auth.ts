import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readEnvValue, SpotifyError, type SpotifyFetch } from "./api.js";

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const STATE_TTL_MS = 10 * 60_000;
const EXPIRY_MARGIN_MS = 60_000;

export const SPOTIFY_SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
];

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

export interface SpotifyAuthOptions {
  file?: string;
  envFile?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: SpotifyFetch;
  now?: () => number;
}

/**
 * Spotify's Authorization Code flow: the user approves once, and the refresh token (kept in ~/.gitkeep/spotify.json,
 * readable only by the owner) keeps the access token fresh. Only SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are read from .env.
 */
export class SpotifyAuth {
  private readonly file: string;
  private readonly envFile: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly doFetch: SpotifyFetch;
  private readonly now: () => number;
  private readonly pending = new Map<string, { redirectUri: string; verifier: string; expires: number }>();
  private tokens: StoredTokens | null | undefined;
  private refreshing: Promise<StoredTokens> | null = null;

  constructor(options: SpotifyAuthOptions = {}) {
    this.file = options.file ?? join(homedir(), ".gitkeep", "spotify.json");
    this.envFile = options.envFile ?? ".env";
    this.env = options.env ?? process.env;
    this.doFetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private async credentials() {
    const clientId = await readEnvValue("SPOTIFY_CLIENT_ID", this.envFile, this.env);
    const clientSecret = await readEnvValue("SPOTIFY_CLIENT_SECRET", this.envFile, this.env);
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }

  async canLogin(): Promise<boolean> {
    return (await this.credentials()) !== null;
  }

  /** Redirect URI Spotify sends the user back to; it must be registered in the app's dashboard settings. */
  async redirectUri(host: string): Promise<string> {
    return (await readEnvValue("SPOTIFY_REDIRECT_URI", this.envFile, this.env)) ?? `http://${host}/api/spotify/callback`;
  }

  /** `scopes` narrows the request (for isolating a failing scope); only known scopes are honoured. */
  async loginUrl(host: string, options: { scopes?: string[]; showDialog?: boolean } = {}): Promise<string> {
    const credentials = await this.credentials();
    if (!credentials) throw new SpotifyError(400, "Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env to log in.", "no-token");
    const redirectUri = await this.redirectUri(host);
    const state = randomBytes(16).toString("hex");
    for (const [key, value] of this.pending) if (value.expires < this.now()) this.pending.delete(key);
    const verifier = randomBytes(48).toString("base64url");
    this.pending.set(state, { redirectUri, verifier, expires: this.now() + STATE_TTL_MS });
    const requested = options.scopes?.filter((scope) => SPOTIFY_SCOPES.includes(scope));
    const query = new URLSearchParams({
      response_type: "code",
      client_id: credentials.clientId,
      scope: (requested?.length ? requested : SPOTIFY_SCOPES).join(" "),
      redirect_uri: redirectUri,
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    if (options.showDialog) query.set("show_dialog", "true");
    return `${AUTHORIZE_URL}?${query.toString()}`;
  }

  /** Exchanges the authorization code from the callback for tokens. */
  async complete(code: string, state: string): Promise<void> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expires < this.now()) throw new SpotifyError(400, "The login link expired or was not started here. Try logging in again.", "failed");
    const body = await this.tokenRequest({ grant_type: "authorization_code", code, redirect_uri: pending.redirectUri, code_verifier: pending.verifier });
    if (!body.refresh_token) throw new SpotifyError(502, "Spotify did not return a refresh token.", "failed");
    await this.save(this.toStored(body, body.refresh_token));
  }

  private toStored(body: TokenResponse, refreshToken: string): StoredTokens {
    return {
      accessToken: body.access_token!,
      refreshToken,
      expiresAt: this.now() + (body.expires_in ?? 3600) * 1000,
      scope: body.scope ?? "",
    };
  }

  private async tokenRequest(form: Record<string, string>): Promise<TokenResponse> {
    const credentials = await this.credentials();
    if (!credentials) throw new SpotifyError(400, "SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are missing from .env.", "no-token");
    const response = await this.doFetch(TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json().catch(() => ({}))) as TokenResponse;
    if (response.status === 429) throw new SpotifyError(429, "Spotify is rate limiting this app. Try again later.", "rate-limited", Number(response.headers.get("retry-after")) || undefined);
    if (!response.ok || !body.access_token) {
      const reason = body.error_description ?? body.error ?? `status ${response.status}`;
      throw new SpotifyError(401, `Spotify would not issue a token (${reason}). Log in with Spotify again.`, body.error === "invalid_grant" ? "expired" : "failed");
    }
    return body;
  }

  private async load(): Promise<StoredTokens | null> {
    if (this.tokens !== undefined) return this.tokens;
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as Partial<StoredTokens>;
      this.tokens = typeof parsed.accessToken === "string" && typeof parsed.refreshToken === "string" && typeof parsed.expiresAt === "number"
        ? { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken, expiresAt: parsed.expiresAt, scope: parsed.scope ?? "" }
        : null;
    } catch {
      this.tokens = null;
    }
    return this.tokens;
  }

  private async save(tokens: StoredTokens) {
    this.tokens = tokens;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(tokens), { mode: 0o600 });
    await chmod(this.file, 0o600).catch(() => undefined);
  }

  async loggedIn(): Promise<boolean> {
    return (await this.load()) !== null;
  }

  async logout() {
    this.tokens = null;
    await rm(this.file, { force: true });
  }

  private refresh(current: StoredTokens): Promise<StoredTokens> {
    this.refreshing ??= (async () => {
      try {
        const body = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: current.refreshToken });
        const next = this.toStored(body, body.refresh_token ?? current.refreshToken);
        await this.save(next);
        return next;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** The logged-in user's access token, refreshed when close to expiry; null until someone has logged in. */
  async token(): Promise<string | null> {
    const stored = await this.load();
    if (stored) return (stored.expiresAt - EXPIRY_MARGIN_MS > this.now() ? stored : await this.refresh(stored)).accessToken;
    return null;
  }

  /** Called after Spotify rejected the access token: gets a new one if we hold a refresh token. */
  async renew(): Promise<string | null> {
    const stored = await this.load();
    return stored ? (await this.refresh(stored)).accessToken : null;
  }

  /** Scopes the player needs that the saved login was not granted (for example after a narrowed test login). */
  async missingScopes(): Promise<string[]> {
    const stored = await this.load();
    if (!stored) return [];
    const granted = new Set(stored.scope.split(/\s+/).filter(Boolean));
    return SPOTIFY_SCOPES.filter((scope) => !granted.has(scope));
  }

  async scope(): Promise<string> {
    return (await this.load())?.scope ?? "";
  }
}

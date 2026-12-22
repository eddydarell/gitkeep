import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type {
  IntegrationAccountInfo, IntegrationAccountState, IntegrationEventNotice, IntegrationMailNotice, IntegrationNotices,
  IntegrationNotificationSettings, IntegrationProviderId, IntegrationProviderInfo, IntegrationStatus,
} from "../../src/integrationTypes.js";
import { DEFAULT_PROVIDERS, senderLabel, tokensFromResult } from "./providers.js";
import { SecretStore } from "./secretStore.js";
import { clampPollSeconds, emptyIntegrationData, IntegrationStore, sanitizeSettings, type AccountSeen, type IntegrationFileData, type StoredAccount, type StoredCalendar } from "./store.js";
import { IntegrationError, ProviderError, type FetchLike, type OAuthTokens, type ProviderAdapter, type RawCalendar, type RawEvent, type RawMail } from "./types.js";

const STATE_TTL_MS = 10 * 60_000;
const REMINDER_LEAD_MS = 10 * 60_000;
const EVENT_HORIZON_MS = 7 * 24 * 60 * 60_000;
const EXPIRY_MARGIN_MS = 60_000;
const MAX_MAIL = 25;
const MAX_EVENTS = 100;

export interface IntegrationManagerOptions {
  store?: IntegrationStore;
  secretStore?: SecretStore;
  providers?: Partial<Record<IntegrationProviderId, ProviderAdapter>>;
  fetch?: FetchLike;
  now?: () => number;
}

interface Runtime {
  state: IntegrationAccountState;
  message?: string;
  lastAttemptAt?: number;
  lastSuccessAt?: number;
  failures: number;
  announcedFailure: boolean;
  pausedUntil: number;
  timer: NodeJS.Timeout | null;
  inflight: Promise<void> | null;
  mail: RawMail[];
  events: RawEvent[];
  removed: boolean;
}

interface PendingLogin {
  provider: IntegrationProviderId;
  redirectUri: string;
  verifier: string;
  expires: number;
}

export function isQuietHours(at: number, settings: IntegrationNotificationSettings): boolean {
  if (!settings.quietHoursEnabled) return false;
  const parse = (value: string) => {
    const [hours, minutes] = value.split(":").map(Number);
    return hours * 60 + minutes;
  };
  const start = parse(settings.quietStart);
  const end = parse(settings.quietEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  const date = new Date(at);
  const current = date.getHours() * 60 + date.getMinutes();
  return start < end ? current >= start && current < end : current >= start || current < end;
}

function msUntilQuietEnd(at: number, settings: IntegrationNotificationSettings): number {
  const [hours, minutes] = settings.quietEnd.split(":").map(Number);
  const target = new Date(at);
  target.setHours(hours, minutes, 0, 0);
  while (target.getTime() <= at) target.setDate(target.getDate() + 1);
  return target.getTime() - at;
}

export function clipSpeech(text: string, max = 110): string {
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function relativeWhen(startISO: string, now: number, allDay = false): string {
  if (allDay) return "all day";
  const diff = Date.parse(startISO) - now;
  if (!Number.isFinite(diff)) return "soon";
  if (diff <= 0) return "now";
  if (diff < 60 * 60_000) {
    const minutes = Math.max(1, Math.round(diff / 60_000));
    return `in ${minutes} minute${minutes === 1 ? "" : "s"}`;
  }
  if (diff < 24 * 60 * 60_000) {
    const hours = Math.max(1, Math.round(diff / 3_600_000));
    return `in ${hours} hour${hours === 1 ? "" : "s"}`;
  }
  const days = Math.max(1, Math.ceil(diff / 86_400_000));
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

export function summarizeMail(mail: RawMail[]): string {
  if (!mail.length) return "";
  if (mail.length === 1) return clipSpeech(`New email from ${senderLabel(mail[0].from)}: ${mail[0].subject}`);
  const labels = [...new Set(mail.map((item) => senderLabel(item.from)))];
  const shown = labels.slice(0, 3);
  const extra = labels.length - shown.length;
  return clipSpeech(`${mail.length} new emails from ${shown.join(", ")}${extra > 0 ? ` and ${extra} more` : ""}`);
}

function eventKey(event: RawEvent): string {
  return `${event.calendarId}:${event.id}`;
}

function reminderKey(event: RawEvent): string {
  return `${event.calendarId}:${event.id}@${event.start}`;
}

function emptySeen(): AccountSeen {
  return { mail: [], events: [], reminded: [], mailBaseline: false, calendarBaseline: false };
}

function mergeSeenIds(target: string[], ids: string[], max = 1000): boolean {
  let changed = false;
  if (ids.length) {
    const known = new Set(target);
    for (const id of ids) {
      if (known.has(id)) continue;
      known.add(id);
      target.push(id);
      changed = true;
    }
  }
  if (target.length > max) target.splice(0, target.length - max);
  return changed;
}

function defaultCalendars(calendars: RawCalendar[]): StoredCalendar[] {
  const hasPrimary = calendars.some((calendar) => calendar.primary);
  return calendars.map((calendar, index) => ({
    id: calendar.id,
    name: calendar.name,
    primary: calendar.primary,
    selected: calendar.primary || (!hasPrimary && index === 0),
  }));
}

function mergeCalendars(existing: StoredCalendar[], calendars: RawCalendar[]): StoredCalendar[] {
  if (!existing.length) return defaultCalendars(calendars);
  const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]));
  const merged = existing.map((calendar) => {
    const fresh = byId.get(calendar.id);
    return fresh ? { ...calendar, name: fresh.name, primary: fresh.primary } : calendar;
  });
  const known = new Set(existing.map((calendar) => calendar.id));
  for (const calendar of calendars) {
    if (known.has(calendar.id)) continue;
    merged.push({ id: calendar.id, name: calendar.name, primary: calendar.primary, selected: calendar.primary });
  }
  if (!merged.some((calendar) => calendar.selected) && merged.length) merged[0].selected = true;
  return merged;
}

interface Credentials {
  clientId: string;
  clientSecret?: string;
}

/**
 * Connects mail and calendar accounts. Credentials and tokens live in the local secret store; only non-content
 * metadata (account labels, calendar names, seen item ids and timestamps) is written to ~/.gitkeep/integrations.json.
 * Mail and event content is held in memory only and is never written to disk, the Chronicle, logs or notifications.
 */
export class IntegrationManager extends EventEmitter {
  private readonly store: IntegrationStore;
  private readonly secretStore: SecretStore;
  private readonly providers: Record<IntegrationProviderId, ProviderAdapter>;
  private readonly fetch: FetchLike;
  private readonly now: () => number;
  private data: IntegrationFileData = emptyIntegrationData();
  private readonly runtimes = new Map<string, Runtime>();
  private readonly pending = new Map<string, PendingLogin>();
  private readonly deferred: string[] = [];
  private running = false;
  private generation = 0;
  private loaded = false;
  private loading: Promise<void> | null = null;
  private quietTimer: NodeJS.Timeout | null = null;
  private lastNoticesAt = 0;

  constructor(options: IntegrationManagerOptions = {}) {
    super();
    this.store = options.store ?? new IntegrationStore();
    this.secretStore = options.secretStore ?? new SecretStore();
    this.providers = { ...DEFAULT_PROVIDERS, ...(options.providers ?? {}) };
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private async loadData(): Promise<void> {
    if (this.loaded) return;
    this.loading ??= this.store.load().then((data) => {
      this.data = data;
      this.loaded = true;
    });
    try { await this.loading; }
    finally { this.loading = null; }
  }

  /** Loads local account settings without starting any provider requests. */
  async prepare(): Promise<void> {
    await this.loadData();
    if (!this.running) for (const account of this.data.accounts) {
      const runtime = this.runtimeFor(account.id);
      runtime.state = "paused";
      runtime.message = "Paused while demo mode is active.";
      runtime.mail = [];
      runtime.events = [];
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    await this.loadData();
    if (!this.running || generation !== this.generation) return;
    this.scheduleQuietTimer();
    for (const account of this.data.accounts) {
      const runtime = this.runtimeFor(account.id);
      if (!account.enabled) {
        runtime.state = "paused";
        continue;
      }
      runtime.state = "connecting";
      this.schedule(account.id, 0);
    }
    this.emitStatus();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.generation += 1;
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = null;
    for (const runtime of this.runtimes.values()) {
      if (runtime.timer) clearTimeout(runtime.timer);
      runtime.timer = null;
    }
    await Promise.allSettled([...this.runtimes.values()].map((runtime) => runtime.inflight).filter((flight): flight is Promise<void> => Boolean(flight)));
    this.pending.clear();
    this.deferred.length = 0;
    for (const runtime of this.runtimes.values()) {
      runtime.state = "paused";
      runtime.message = "Paused while demo mode is active.";
      runtime.mail = [];
      runtime.events = [];
    }
    this.emitNotices();
    this.emitStatus();
  }

  private providerFor(providerId: string): ProviderAdapter {
    if (!Object.prototype.hasOwnProperty.call(this.providers, providerId)) throw new IntegrationError(400, "Unknown integration provider.");
    return this.providers[providerId as IntegrationProviderId];
  }

  private findAccount(accountId: string): StoredAccount | undefined {
    return this.data.accounts.find((account) => account.id === accountId);
  }

  private runtimeFor(accountId: string): Runtime {
    const existing = this.runtimes.get(accountId);
    if (existing) return existing;
    const account = this.findAccount(accountId);
    const runtime: Runtime = {
      state: account && !account.enabled ? "paused" : "connecting",
      failures: 0, announcedFailure: false, pausedUntil: 0, timer: null, inflight: null, mail: [], events: [], removed: false,
    };
    this.runtimes.set(accountId, runtime);
    return runtime;
  }

  private ensureSeen(accountId: string): AccountSeen {
    this.data.seen[accountId] ??= emptySeen();
    return this.data.seen[accountId];
  }

  private async persist(): Promise<void> {
    await this.store.save(this.data);
  }

  private async credentials(providerId: IntegrationProviderId): Promise<Credentials | null> {
    const stored = await this.secretStore.getJson<Partial<Credentials>>(`client:${providerId}`);
    if (!stored || typeof stored.clientId !== "string" || !stored.clientId.trim()) return null;
    return {
      clientId: stored.clientId,
      clientSecret: typeof stored.clientSecret === "string" && stored.clientSecret ? stored.clientSecret : undefined,
    };
  }

  private async loadTokens(accountId: string): Promise<OAuthTokens | null> {
    const stored = await this.secretStore.getJson<Partial<OAuthTokens>>(`tokens:${accountId}`);
    if (!stored || typeof stored.accessToken !== "string" || typeof stored.refreshToken !== "string" || typeof stored.expiresAt !== "number") return null;
    return { accessToken: stored.accessToken, refreshToken: stored.refreshToken, expiresAt: stored.expiresAt, scope: typeof stored.scope === "string" ? stored.scope : "" };
  }

  private async saveTokens(accountId: string, tokens: OAuthTokens): Promise<void> {
    await this.secretStore.setJson(`tokens:${accountId}`, tokens);
  }

  async status(): Promise<IntegrationStatus> {
    await this.loadData();
    const providers: IntegrationProviderInfo[] = [];
    for (const provider of Object.values(this.providers)) {
      const credentials = await this.credentials(provider.id);
      providers.push({
        id: provider.id,
        label: provider.label,
        description: provider.description,
        services: [...provider.services],
        scopes: [...provider.scopes],
        authorizeUrl: provider.authorizeUrl,
        setupUrl: provider.setupUrl,
        configured: Boolean(credentials?.clientId),
        clientId: credentials?.clientId ?? "",
        hasClientSecret: Boolean(credentials?.clientSecret),
      });
    }
    const accounts: IntegrationAccountInfo[] = this.data.accounts.map((account) => {
      const runtime = this.runtimeFor(account.id);
      return {
        id: account.id,
        provider: account.provider,
        email: account.email,
        name: account.name,
        enabled: account.enabled,
        mailEnabled: account.mailEnabled,
        calendarEnabled: account.calendarEnabled,
        pollSeconds: account.pollSeconds,
        calendars: account.calendars.map((calendar) => ({ ...calendar })),
        state: account.enabled ? runtime.state : "paused",
        message: account.enabled ? runtime.message : undefined,
        connectedAt: account.connectedAt,
        lastSuccessAt: runtime.lastSuccessAt,
        lastAttemptAt: runtime.lastAttemptAt,
      };
    });
    return {
      providers,
      accounts,
      settings: { ...this.data.settings },
      secretStorage: this.secretStore.storageKind,
    };
  }

  /** Only the last successful in-memory content from each active account; never persisted. */
  notices(): IntegrationNotices {
    const mail: IntegrationMailNotice[] = [];
    const events: IntegrationEventNotice[] = [];
    for (const account of this.data.accounts) {
      if (!account.enabled) continue;
      const runtime = this.runtimeFor(account.id);
      if (account.mailEnabled) {
        for (const item of runtime.mail.slice(0, MAX_MAIL)) {
          mail.push({
            kind: "mail", id: item.id, accountId: account.id, provider: account.provider, accountEmail: account.email,
            from: item.from, subject: item.subject, snippet: item.snippet, receivedAt: item.receivedAt,
          });
        }
      }
      if (account.calendarEnabled) {
        for (const item of runtime.events.slice(0, MAX_EVENTS)) {
          events.push({
            kind: "calendar", id: eventKey(item), accountId: account.id, provider: account.provider, accountEmail: account.email,
            calendarName: item.calendarName, title: item.title, start: item.start, end: item.end, allDay: item.allDay, location: item.location,
          });
        }
      }
    }
    mail.sort((a, b) => (Date.parse(b.receivedAt ?? "") || 0) - (Date.parse(a.receivedAt ?? "") || 0));
    events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return { mail: mail.slice(0, MAX_MAIL * 4), events: events.slice(0, MAX_EVENTS * 4), updatedAt: this.lastNoticesAt };
  }

  private emitStatus(): void {
    void this.status().then((status) => {
      if (this.listenerCount("status")) this.emit("status", status);
    }).catch(() => undefined);
  }

  private emitNotices(): void {
    this.lastNoticesAt = this.now();
    this.emit("notices", this.notices());
  }

  async saveProviderCredentials(providerId: string, input: { clientId?: unknown; clientSecret?: unknown }): Promise<IntegrationStatus> {
    const provider = this.providerFor(providerId);
    const clientId = typeof input.clientId === "string" ? input.clientId.trim() : "";
    if (!clientId || /\s/.test(clientId) || clientId.length > 400) throw new IntegrationError(400, "Enter a valid client ID.");
    const existing = await this.credentials(provider.id);
    let clientSecret: string | undefined = existing?.clientSecret;
    if (input.clientSecret !== undefined) {
      if (input.clientSecret === null || input.clientSecret === "") clientSecret = undefined;
      else if (typeof input.clientSecret !== "string" || input.clientSecret.length > 500 || /[\r\n]/.test(input.clientSecret)) throw new IntegrationError(400, "Enter a valid client secret.");
      else clientSecret = input.clientSecret.trim() || undefined;
    }
    const stored: Credentials = clientSecret ? { clientId, clientSecret } : { clientId };
    await this.secretStore.setJson(`client:${provider.id}`, stored);
    this.emitStatus();
    return this.status();
  }

  async setSettings(input: Partial<IntegrationNotificationSettings>): Promise<IntegrationStatus> {
    await this.loadData();
    if (!input || typeof input !== "object") throw new IntegrationError(400, "Invalid notification settings.");
    const next = sanitizeSettings({
      quietHoursEnabled: input.quietHoursEnabled ?? this.data.settings.quietHoursEnabled,
      quietStart: input.quietStart ?? this.data.settings.quietStart,
      quietEnd: input.quietEnd ?? this.data.settings.quietEnd,
    });
    if (input.quietStart !== undefined && (typeof input.quietStart !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietStart))) throw new IntegrationError(400, "Quiet hours must be a valid time.");
    if (input.quietEnd !== undefined && (typeof input.quietEnd !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietEnd))) throw new IntegrationError(400, "Quiet hours must be a valid time.");
    this.data.settings = next;
    await this.persist();
    if (this.running) this.scheduleQuietTimer();
    if (!isQuietHours(this.now(), this.data.settings)) this.flushDeferred();
    this.emitStatus();
    return this.status();
  }

  private quietTimerDelay(): number | null {
    const now = this.now();
    if (!isQuietHours(now, this.data.settings)) return null;
    return Math.max(1000, msUntilQuietEnd(now, this.data.settings));
  }

  private scheduleQuietTimer(): void {
    if (this.quietTimer) {
      clearTimeout(this.quietTimer);
      this.quietTimer = null;
    }
    if (!this.running) return;
    const delay = this.quietTimerDelay();
    if (delay === null) return;
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      this.flushDeferred();
      this.scheduleQuietTimer();
    }, delay);
    this.quietTimer.unref?.();
  }

  private announce(text: string): void {
    const line = clipSpeech(text);
    if (!line) return;
    if (isQuietHours(this.now(), this.data.settings)) {
      if (!this.deferred.includes(line)) {
        this.deferred.push(line);
        if (this.deferred.length > 20) this.deferred.shift();
      }
      this.scheduleQuietTimer();
      return;
    }
    this.emit("announce", line);
  }

  /** Emits announcements held back during quiet hours once quiet time has passed. */
  flushDeferred(): void {
    if (!this.deferred.length || isQuietHours(this.now(), this.data.settings)) return;
    const lines = this.deferred.splice(0);
    for (const line of lines) this.emit("announce", line);
  }

  async connectUrl(providerId: string, host: string): Promise<string> {
    const provider = this.providerFor(providerId);
    const credentials = await this.credentials(provider.id);
    if (!credentials?.clientId) throw new IntegrationError(400, `Add the ${provider.label} client ID in Settings → Integrations first.`);
    const redirectUri = `http://${host}/api/integrations/${provider.id}/callback`;
    const now = this.now();
    for (const [state, pending] of this.pending) if (pending.expires < now) this.pending.delete(state);
    const state = randomBytes(16).toString("hex");
    const verifier = randomBytes(48).toString("base64url");
    this.pending.set(state, { provider: provider.id, redirectUri, verifier, expires: now + STATE_TTL_MS });
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: credentials.clientId,
      redirect_uri: redirectUri,
      scope: provider.scopes.join(" "),
      state,
      code_challenge_method: "S256",
      code_challenge: challenge,
    });
    for (const [key, value] of Object.entries(provider.extraAuthorizeParams)) params.set(key, value);
    return `${provider.authorizeUrl}?${params.toString()}`;
  }

  async completeConnect(providerId: string, code: string, state: string): Promise<{ id: string; email: string }> {
    await this.loadData();
    const provider = this.providerFor(providerId);
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.provider !== provider.id || pending.expires < this.now()) throw new IntegrationError(400, "The sign-in link expired or was not started here. Try connecting again.");
    const credentials = await this.credentials(provider.id);
    if (!credentials?.clientId) throw new IntegrationError(400, `Add the ${provider.label} client ID in Settings → Integrations first.`);
    let tokens: OAuthTokens;
    try {
      const result = await provider.exchangeTokens({
        clientId: credentials.clientId, clientSecret: credentials.clientSecret, redirectUri: pending.redirectUri,
        code, codeVerifier: pending.verifier, fetch: this.fetch, now: this.now,
      });
      tokens = tokensFromResult(result);
    } catch (error) {
      if (error instanceof ProviderError) throw new IntegrationError(error.code === "rate-limited" ? 429 : 400, error.message);
      throw error;
    }
    let profile;
    try {
      profile = await provider.profile(tokens.accessToken, this.fetch);
    } catch (error) {
      throw new IntegrationError(502, error instanceof Error ? error.message : `${provider.label} did not return profile information.`);
    }
    let calendars: RawCalendar[] = [];
    try { calendars = await provider.fetchCalendars(tokens.accessToken, this.fetch); } catch { /* Fetched again on the first sync. */ }
    const now = this.now();
    let account = this.data.accounts.find((item) => item.provider === provider.id && item.email.toLowerCase() === profile.email.toLowerCase());
    if (account) {
      account.email = profile.email;
      account.name = profile.name ?? account.name;
      account.calendars = mergeCalendars(account.calendars, calendars);
    } else {
      account = {
        id: randomUUID(), provider: provider.id, email: profile.email, name: profile.name,
        enabled: true, mailEnabled: true, calendarEnabled: true, pollSeconds: 60,
        calendars: defaultCalendars(calendars), connectedAt: now,
      };
      this.data.accounts.push(account);
      this.data.seen[account.id] = emptySeen();
    }
    await this.saveTokens(account.id, tokens);
    await this.persist();
    const runtime = this.runtimeFor(account.id);
    runtime.removed = false;
    runtime.failures = 0;
    runtime.pausedUntil = 0;
    runtime.message = undefined;
    runtime.state = account.enabled ? "connecting" : "paused";
    if (account.enabled && this.running) this.schedule(account.id, 0);
    this.emitStatus();
    return { id: account.id, email: account.email };
  }

  async updateAccount(accountId: string, input: Record<string, unknown>): Promise<IntegrationStatus> {
    await this.loadData();
    const account = this.findAccount(accountId);
    if (!account) throw new IntegrationError(404, "Account not found.");
    const runtime = this.runtimeFor(accountId);
    if ("enabled" in input && input.enabled !== undefined) {
      if (typeof input.enabled !== "boolean") throw new IntegrationError(400, "enabled must be a boolean.");
      if (account.enabled !== input.enabled) {
        account.enabled = input.enabled;
        if (!account.enabled) {
          if (runtime.timer) clearTimeout(runtime.timer);
          runtime.timer = null;
          runtime.state = "paused";
          runtime.message = undefined;
          runtime.failures = 0;
          runtime.mail = [];
          runtime.events = [];
        } else {
          runtime.state = this.running ? "connecting" : "paused";
          runtime.message = this.running ? undefined : "Paused while demo mode is active.";
          runtime.failures = 0;
          runtime.announcedFailure = false;
          if (this.running) this.schedule(accountId, 0);
        }
      }
    }
    if ("mailEnabled" in input && input.mailEnabled !== undefined) {
      if (typeof input.mailEnabled !== "boolean") throw new IntegrationError(400, "mailEnabled must be a boolean.");
      account.mailEnabled = input.mailEnabled;
      if (!account.mailEnabled) runtime.mail = [];
    }
    if ("calendarEnabled" in input && input.calendarEnabled !== undefined) {
      if (typeof input.calendarEnabled !== "boolean") throw new IntegrationError(400, "calendarEnabled must be a boolean.");
      account.calendarEnabled = input.calendarEnabled;
      if (!account.calendarEnabled) runtime.events = [];
    }
    if ("pollSeconds" in input && input.pollSeconds !== undefined) {
      if (typeof input.pollSeconds !== "number" || !Number.isFinite(input.pollSeconds) || input.pollSeconds < 60 || input.pollSeconds > 3600) {
        throw new IntegrationError(400, "Polling must be between 60 and 3600 seconds.");
      }
      account.pollSeconds = clampPollSeconds(input.pollSeconds);
      if (this.running && account.enabled) this.schedule(accountId, account.pollSeconds * 1000);
    }
    await this.persist();
    this.emitNotices();
    this.emitStatus();
    return this.status();
  }

  async setCalendars(accountId: string, calendarIds: unknown): Promise<IntegrationStatus> {
    await this.loadData();
    const account = this.findAccount(accountId);
    if (!account) throw new IntegrationError(404, "Account not found.");
    if (!Array.isArray(calendarIds) || calendarIds.length > 50 || calendarIds.some((id) => typeof id !== "string" || !id || id.length > 500)) throw new IntegrationError(400, "Choose valid calendars.");
    const unique = [...new Set(calendarIds as string[])];
    if (account.calendarEnabled && !unique.length) throw new IntegrationError(400, "Choose at least one calendar.");
    if (unique.some((id) => !account.calendars.some((calendar) => calendar.id === id))) throw new IntegrationError(400, "Choose calendars from this account.");
    account.calendars = account.calendars.map((calendar) => ({ ...calendar, selected: unique.includes(calendar.id) }));
    const seen = this.ensureSeen(accountId);
    seen.calendarBaseline = false;
    const runtime = this.runtimeFor(accountId);
    runtime.events = [];
    await this.persist();
    this.emitNotices();
    this.emitStatus();
    if (this.running && account.enabled) this.schedule(accountId, 0);
    return this.status();
  }

  async disconnectAccount(accountId: string): Promise<IntegrationStatus> {
    await this.loadData();
    const account = this.findAccount(accountId);
    if (!account) throw new IntegrationError(404, "Account not found.");
    const runtime = this.runtimeFor(accountId);
    runtime.removed = true;
    if (runtime.timer) clearTimeout(runtime.timer);
    runtime.timer = null;
    runtime.mail = [];
    runtime.events = [];
    this.data.accounts = this.data.accounts.filter((item) => item.id !== accountId);
    delete this.data.seen[accountId];
    await this.secretStore.delete(`tokens:${accountId}`);
    await this.persist();
    this.runtimes.delete(accountId);
    this.emitNotices();
    this.emitStatus();
    return this.status();
  }

  private schedule(accountId: string, delay: number): void {
    const runtime = this.runtimeFor(accountId);
    if (runtime.timer) clearTimeout(runtime.timer);
    runtime.timer = setTimeout(() => {
      runtime.timer = null;
      void this.poll(accountId);
    }, Math.max(0, delay));
    runtime.timer.unref?.();
  }

  private scheduleAfter(accountId: string): void {
    if (!this.running) return;
    const account = this.findAccount(accountId);
    if (!account || !account.enabled) return;
    const runtime = this.runtimeFor(accountId);
    const base = account.pollSeconds * 1000;
    const backoff = runtime.failures ? Math.min(base * 2 ** Math.min(runtime.failures - 1, 4), 15 * 60_000) : base;
    const wait = Math.max(backoff, runtime.pausedUntil - this.now());
    this.schedule(accountId, wait);
  }

  private poll(accountId: string): Promise<void> {
    const runtime = this.runtimeFor(accountId);
    if (runtime.inflight) return runtime.inflight;
    const inflight = this.pollOnce(accountId).catch(() => undefined).finally(() => {
      if (runtime.inflight === inflight) runtime.inflight = null;
      this.scheduleAfter(accountId);
    });
    runtime.inflight = inflight;
    return inflight;
  }

  async refresh(accountId?: string): Promise<IntegrationStatus> {
    const ids = accountId ? [accountId] : this.data.accounts.filter((account) => account.enabled).map((account) => account.id);
    if (accountId && !this.findAccount(accountId)) throw new IntegrationError(404, "Account not found.");
    await Promise.all(ids.map((id) => {
      const account = this.findAccount(id);
      return account?.enabled ? this.poll(id) : Promise.resolve();
    }));
    return this.status();
  }

  private async refreshTokens(account: StoredAccount, provider: ProviderAdapter, credentials: Credentials, current: OAuthTokens): Promise<OAuthTokens> {
    const result = await provider.refreshTokens({
      clientId: credentials.clientId, clientSecret: credentials.clientSecret, refreshToken: current.refreshToken,
      fetch: this.fetch, now: this.now,
    });
    const next: OAuthTokens = {
      accessToken: result.accessToken, refreshToken: result.refreshToken ?? current.refreshToken,
      expiresAt: result.expiresAt, scope: result.scope || current.scope,
    };
    await this.saveTokens(account.id, next);
    return next;
  }

  private async pollOnce(accountId: string): Promise<void> {
    const generation = this.generation;
    const account = this.findAccount(accountId);
    if (!account) return;
    const runtime = this.runtimeFor(accountId);
    if (!account.enabled) { runtime.state = "paused"; return; }
    const provider = this.providers[account.provider];
    const now = this.now();
    runtime.lastAttemptAt = now;
    if (runtime.state !== "connected" && runtime.state !== "rate-limited") runtime.state = "connecting";
    const stillCurrent = () => {
      const latest = this.findAccount(accountId);
      return generation === this.generation && Boolean(latest && latest.enabled && !runtime.removed);
    };
    try {
      const credentials = await this.credentials(provider.id);
      if (!credentials?.clientId) throw new ProviderError("auth", `Add the ${provider.label} client ID in Settings → Integrations.`);
      let tokens = await this.loadTokens(accountId);
      if (!tokens) throw new ProviderError("auth", "Reconnect this account in Settings.");
      if (tokens.expiresAt - EXPIRY_MARGIN_MS <= now) tokens = await this.refreshTokens(account, provider, credentials, tokens);
      const call = async <T>(fn: (token: string) => Promise<T>): Promise<T> => {
        if (!stillCurrent()) throw new Error("Integration polling stopped.");
        try {
          const result = await fn(tokens!.accessToken);
          if (!stillCurrent()) throw new Error("Integration polling stopped.");
          return result;
        } catch (error) {
          if (!stillCurrent()) throw error;
          if (error instanceof ProviderError && error.code === "auth") {
            tokens = await this.refreshTokens(account, provider, credentials, tokens!);
            if (!stillCurrent()) throw new Error("Integration polling stopped.");
            const result = await fn(tokens.accessToken);
            if (!stillCurrent()) throw new Error("Integration polling stopped.");
            return result;
          }
          throw error;
        }
      };

      const speech: string[] = [];
      let seenChanged = false;
      let noticesChanged = false;
      const seen = this.ensureSeen(accountId);

      let fetchedEvents: RawEvent[] = [];
      if (account.calendarEnabled) {
        const calendars = await call((token) => provider.fetchCalendars(token, this.fetch));
        if (calendars.length) {
          const nextCalendars = mergeCalendars(account.calendars, calendars);
          if (JSON.stringify(nextCalendars) !== JSON.stringify(account.calendars)) {
            account.calendars = nextCalendars;
            await this.persist();
            noticesChanged = true;
          }
        }
        const selected = account.calendars.filter((calendar) => calendar.selected);
        const windowStart = new Date(now - 30_000).toISOString();
        const windowEnd = new Date(now + EVENT_HORIZON_MS).toISOString();
        const collected: RawEvent[] = [];
        for (const calendar of selected) {
          const events = await call((token) => provider.fetchEvents(token, calendar.id, windowStart, windowEnd, this.fetch));
          for (const event of events) collected.push({ ...event, calendarId: calendar.id, calendarName: calendar.name });
        }
        fetchedEvents = collected
          .filter((event) => (Date.parse(event.start) || 0) > now - 10 * 60_000)
          .sort((a, b) => (Date.parse(a.start) || 0) - (Date.parse(b.start) || 0))
          .slice(0, MAX_EVENTS);
      }

      let fetchedMail: RawMail[] = [];
      if (account.mailEnabled) {
        fetchedMail = await call((token) => provider.fetchUnreadMail(token, this.fetch));
        fetchedMail = fetchedMail.slice(0, MAX_MAIL);
      }

      if (!stillCurrent()) return;

      if (account.calendarEnabled) {
        const discoveries: Array<{ event: RawEvent; near: boolean }> = [];
        if (!seen.calendarBaseline) {
          if (mergeSeenIds(seen.events, fetchedEvents.map(eventKey))) seenChanged = true;
          seen.calendarBaseline = true;
          seenChanged = true;
        } else {
          for (const event of fetchedEvents) {
            const key = eventKey(event);
            if (seen.events.includes(key)) continue;
            seen.events.push(key);
            seenChanged = true;
            const start = Date.parse(event.start);
            const near = !event.allDay && Number.isFinite(start) && start > now && start - now <= REMINDER_LEAD_MS;
            discoveries.push({ event, near });
          }
          if (seen.events.length > 1000) seen.events.splice(0, seen.events.length - 1000);
        }
        if (discoveries.length === 1) {
          const { event, near } = discoveries[0];
          speech.push(clipSpeech(`Upcoming event: ${event.title} (${near ? relativeWhen(event.start, now) : relativeWhen(event.start, now, event.allDay)})`));
        } else if (discoveries.length > 1) {
          const first = discoveries[0];
          speech.push(clipSpeech(`${discoveries.length} new events, starting with ${first.event.title} (${relativeWhen(first.event.start, now, first.event.allDay)})`));
        }
        for (const { event, near } of discoveries) {
          if (near && !seen.reminded.includes(reminderKey(event))) {
            seen.reminded.push(reminderKey(event));
            seenChanged = true;
          }
        }
        const reminderKeys = new Set(discoveries.map((item) => eventKey(item.event)));
        const reminders: RawEvent[] = [];
        for (const event of fetchedEvents) {
          if (event.allDay || reminderKeys.has(eventKey(event))) continue;
          const start = Date.parse(event.start);
          if (!Number.isFinite(start) || start <= now || start - now > REMINDER_LEAD_MS) continue;
          const key = reminderKey(event);
          if (seen.reminded.includes(key)) continue;
          seen.reminded.push(key);
          seenChanged = true;
          reminders.push(event);
        }
        for (const event of reminders) speech.push(clipSpeech(`Reminder: ${event.title} starts ${relativeWhen(event.start, now)}`));
        if (seen.reminded.length > 1000) {
          const cutoff = now - 24 * 60 * 60_000;
          const kept = seen.reminded.filter((key) => {
            const at = key.lastIndexOf("@");
            const time = at >= 0 ? Date.parse(key.slice(at + 1)) : NaN;
            return Number.isFinite(time) && time >= cutoff;
          });
          seen.reminded = kept.slice(-1000);
          seenChanged = true;
        }
        runtime.events = fetchedEvents;
        noticesChanged = true;
      } else if (runtime.events.length) {
        runtime.events = [];
        noticesChanged = true;
      }

      if (account.mailEnabled) {
        runtime.mail = fetchedMail;
        noticesChanged = true;
        if (!seen.mailBaseline) {
          mergeSeenIds(seen.mail, fetchedMail.map((item) => item.id));
          seen.mailBaseline = true;
          seenChanged = true;
        } else {
          const fresh = fetchedMail.filter((item) => !seen.mail.includes(item.id));
          if (fresh.length) {
            mergeSeenIds(seen.mail, fresh.map((item) => item.id));
            seenChanged = true;
            speech.push(summarizeMail(fresh));
          }
        }
      } else if (runtime.mail.length) {
        runtime.mail = [];
        noticesChanged = true;
      }

      if (!stillCurrent()) return;
      if (seenChanged) await this.persist();
      runtime.state = "connected";
      runtime.message = undefined;
      runtime.failures = 0;
      runtime.pausedUntil = 0;
      runtime.lastSuccessAt = now;
      if (runtime.announcedFailure) {
        runtime.announcedFailure = false;
        speech.push(clipSpeech(`${provider.label} connection restored`));
      }
      for (const line of speech) this.announce(line);
      if (noticesChanged) this.emitNotices();
      this.emitStatus();
    } catch (error) {
      if (!stillCurrent()) return;
      runtime.failures += 1;
      if (error instanceof ProviderError) {
        if (error.code === "rate-limited") {
          runtime.state = "rate-limited";
          runtime.message = "Rate limited; trying again later.";
          runtime.pausedUntil = this.now() + Math.min(error.retryAfterSeconds ?? 60, 3600) * 1000;
        } else if (error.code === "auth") {
          runtime.state = "needs-attention";
          runtime.message = error.message;
        } else if (error.code === "network") {
          runtime.state = "needs-attention";
          runtime.message = "Could not reach the service; trying again.";
        } else {
          runtime.state = "needs-attention";
          runtime.message = error.message;
        }
      } else if (error instanceof IntegrationError) {
        runtime.state = "needs-attention";
        runtime.message = error.message;
      } else {
        runtime.state = "needs-attention";
        runtime.message = "Could not sync this account.";
      }
      if (!runtime.announcedFailure) {
        runtime.announcedFailure = true;
        this.announce(`${provider.label} connection needs attention`);
      }
      this.emitStatus();
    }
  }
}

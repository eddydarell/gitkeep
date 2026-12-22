import { ProviderError, type FetchLike, type IntegrationProfile, type OAuthTokens, type ProviderAdapter, type RawCalendar, type RawEvent, type RawMail, type RefreshRequestInput, type TokenRequestInput, type TokenResult } from "./types.js";

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

interface TokenBody {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  error?: unknown;
  error_description?: unknown;
}

async function tokenRequest(url: string, form: Record<string, string>, fetch: FetchLike, now: () => number): Promise<TokenResult> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ProviderError("network", "Could not reach the sign-in service. Check your connection.");
  }
  const body = await response.json().catch(() => ({})) as TokenBody;
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after"));
    throw new ProviderError("rate-limited", "The sign-in service is rate limiting requests. Trying again later.", Number.isFinite(retry) && retry > 0 ? Math.min(retry, 86_400) : 60);
  }
  if (!response.ok || typeof body.access_token !== "string" || !body.access_token) {
    const reason = cleanText(body.error_description ?? body.error, 140);
    throw new ProviderError("auth", reason ? `The sign-in was not accepted (${reason}).` : "The sign-in was not accepted.");
  }
  const expires = Number(body.expires_in);
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : undefined,
    expiresAt: now() + (Number.isFinite(expires) && expires > 0 ? expires : 3600) * 1000,
    scope: typeof body.scope === "string" ? body.scope : "",
  };
}

async function apiJson<T>(fetch: FetchLike, token: string, url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Accept", "application/json");
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new ProviderError("network", "Could not reach the service. Check your connection.");
  }
  if (response.status === 401) throw new ProviderError("auth", "The sign-in expired or was revoked. Reconnect this account.");
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after"));
    throw new ProviderError("rate-limited", "The service is rate limiting requests. Trying again later.", Number.isFinite(retry) && retry > 0 ? Math.min(retry, 86_400) : 60);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const nested = body.error && typeof body.error === "object" ? body.error as Record<string, unknown> : null;
    const detail = cleanText(nested?.message ?? body.error_description ?? (typeof body.error === "string" ? body.error : ""), 140);
    throw new ProviderError("api", detail ? `The service refused the request (${detail}).` : `The service refused the request (status ${response.status}).`);
  }
  try {
    return await response.json() as T;
  } catch {
    throw new ProviderError("api", "The service returned an unreadable response.");
  }
}

/** Splits "Name <email>" or returns the address/name as stored. */
export function formatSender(name: unknown, address: unknown): string {
  const cleanName = cleanText(name, 120);
  const cleanAddress = cleanText(address, 200);
  if (cleanName && cleanAddress && cleanName.toLowerCase() !== cleanAddress.toLowerCase()) return `${cleanName} <${cleanAddress}>`;
  return cleanName || cleanAddress;
}

export function parseSenderHeader(value: unknown): string {
  const header = cleanText(value, 240);
  const match = header.match(/^\s*(?:"?([^"<]*)"?)\s*<([^>]+)>\s*$/);
  if (match) return formatSender(match[1], match[2]);
  return header;
}

export function senderLabel(from: string): string {
  const clean = cleanText(from, 240);
  const match = clean.match(/^([^<]+)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, "");
    if (name) return name;
    return match[2].split("@")[0] || match[2];
  }
  if (clean.includes("@")) return clean.split("@")[0] || clean;
  return clean || "someone";
}

function parseDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function normalizeGraphDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  // Graph can return seven fractional digits; trim to milliseconds before parsing.
  const normalized = value.replace(/^(.*T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/, (_all, base: string, fraction: string | undefined, zone: string | undefined) =>
    `${base}${fraction ? `.${fraction.slice(1, 4).padEnd(3, "0")}` : ""}${zone ?? "Z"}`);
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

// ---------- Google: Gmail + Google Calendar ----------

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
];
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

interface GoogleMessage {
  id?: string;
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: Array<{ name?: string; value?: string }> };
}

interface GoogleCalendarItem {
  id?: string;
  summary?: string;
  primary?: boolean;
}

interface GoogleCalendarEvent {
  id?: string;
  status?: string;
  summary?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
}

function googleEventTime(value: { dateTime?: string; date?: string } | undefined): { start: string; allDay: boolean } | null {
  if (!value) return null;
  if (value.dateTime) {
    const start = parseDate(value.dateTime);
    return start ? { start, allDay: false } : null;
  }
  if (value.date && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) return { start: `${value.date}T00:00:00.000Z`, allDay: true };
  return null;
}

function googleEndTime(value: { dateTime?: string; date?: string } | undefined): string | undefined {
  if (!value) return undefined;
  if (value.dateTime) return parseDate(value.dateTime);
  if (value.date && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) return `${value.date}T00:00:00.000Z`;
  return undefined;
}

export function googleProvider(): ProviderAdapter {
  return {
    id: "google",
    label: "Google",
    description: "Gmail and Google Calendar",
    services: ["Gmail", "Google Calendar"],
    scopes: GOOGLE_SCOPES,
    authorizeUrl: GOOGLE_AUTHORIZE,
    tokenUrl: GOOGLE_TOKEN,
    setupUrl: "https://console.cloud.google.com/apis/credentials",
    extraAuthorizeParams: { access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true" },

    async exchangeTokens(input: TokenRequestInput) {
      return tokenRequest(GOOGLE_TOKEN, {
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        code_verifier: input.codeVerifier,
        ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
      }, input.fetch, input.now);
    },

    async refreshTokens(input: RefreshRequestInput) {
      return tokenRequest(GOOGLE_TOKEN, {
        grant_type: "refresh_token",
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
      }, input.fetch, input.now);
    },

    async profile(accessToken: string, fetch: FetchLike): Promise<IntegrationProfile> {
      const me = await apiJson<{ email?: string; name?: string }>(fetch, accessToken, "https://openidconnect.googleapis.com/v1/userinfo");
      const email = cleanText(me.email, 300);
      if (!email) throw new ProviderError("api", "Google did not return an email address for this account.");
      return { email, name: cleanText(me.name, 200) || undefined };
    },

    async fetchUnreadMail(accessToken: string, fetch: FetchLike): Promise<RawMail[]> {
      const listParams = new URLSearchParams({ q: "is:unread in:inbox", maxResults: "25" });
      const list = await apiJson<{ messages?: Array<{ id?: string }> }>(fetch, accessToken, `${GMAIL_API}/messages?${listParams.toString()}`);
      const ids = (list.messages ?? []).map((item) => item.id).filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 25);
      return mapLimit(ids, 5, async (id) => {
        const params = new URLSearchParams({ format: "metadata" });
        params.append("metadataHeaders", "From");
        params.append("metadataHeaders", "Subject");
        const message = await apiJson<GoogleMessage>(fetch, accessToken, `${GMAIL_API}/messages/${encodeURIComponent(id)}?${params.toString()}`);
        const headers = message.payload?.headers ?? [];
        const header = (name: string) => headers.find((item) => item.name?.toLowerCase() === name.toLowerCase())?.value;
        const received = message.internalDate && Number.isFinite(Number(message.internalDate)) ? new Date(Number(message.internalDate)).toISOString() : undefined;
        return {
          id: cleanText(message.id ?? id, 500) || id,
          from: parseSenderHeader(header("From")) || "unknown sender",
          subject: cleanText(header("Subject"), 300) || "(no subject)",
          snippet: cleanText(message.snippet, 280) || undefined,
          receivedAt: received,
        };
      });
    },

    async fetchCalendars(accessToken: string, fetch: FetchLike): Promise<RawCalendar[]> {
      const params = new URLSearchParams({ minAccessRole: "reader", maxResults: "100" });
      const body = await apiJson<{ items?: GoogleCalendarItem[] }>(fetch, accessToken, `${CALENDAR_API}/users/me/calendarList?${params.toString()}`);
      return (body.items ?? []).flatMap((item) => {
        const id = cleanText(item.id, 500);
        if (!id) return [];
        return [{ id, name: cleanText(item.summary, 200) || id, primary: item.primary === true }];
      });
    },

    async fetchEvents(accessToken: string, calendarId: string, startISO: string, endISO: string, fetch: FetchLike): Promise<RawEvent[]> {
      const params = new URLSearchParams({
        timeMin: startISO, timeMax: endISO, singleEvents: "true", orderBy: "startTime", maxResults: "100", showDeleted: "false",
      });
      const body = await apiJson<{ items?: GoogleCalendarEvent[] }>(fetch, accessToken, `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`);
      return (body.items ?? []).flatMap((item) => {
        const id = cleanText(item.id, 500);
        if (!id || item.status === "cancelled") return [];
        if (item.attendees?.some((attendee) => attendee.self === true && attendee.responseStatus === "declined")) return [];
        const start = googleEventTime(item.start);
        if (!start) return [];
        return [{
          id,
          calendarId,
          title: cleanText(item.summary, 300) || "(untitled event)",
          start: start.start,
          end: googleEndTime(item.end),
          allDay: start.allDay,
          location: cleanText(item.location, 200) || undefined,
        }];
      });
    },
  };
}

// ---------- Microsoft: Outlook Mail + Outlook Calendar ----------

const MICROSOFT_AUTHORIZE = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const MICROSOFT_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const MICROSOFT_SCOPES = [
  "offline_access",
  "openid",
  "profile",
  "email",
  "https://graph.microsoft.com/User.Read",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Calendars.Read",
];
const GRAPH = "https://graph.microsoft.com/v1.0";

interface GraphMessage {
  id?: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
}

interface GraphCalendar {
  id?: string;
  name?: string;
  isDefaultCalendar?: boolean;
}

interface GraphEvent {
  id?: string;
  subject?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  responseType?: string;
  location?: { displayName?: string };
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
}

export function microsoftProvider(): ProviderAdapter {
  return {
    id: "microsoft",
    label: "Microsoft",
    description: "Outlook Mail and Outlook Calendar",
    services: ["Outlook Mail", "Outlook Calendar"],
    scopes: MICROSOFT_SCOPES,
    authorizeUrl: MICROSOFT_AUTHORIZE,
    tokenUrl: MICROSOFT_TOKEN,
    setupUrl: "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
    extraAuthorizeParams: { response_mode: "query", prompt: "select_account" },

    async exchangeTokens(input: TokenRequestInput) {
      return tokenRequest(MICROSOFT_TOKEN, {
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        code_verifier: input.codeVerifier,
        scope: MICROSOFT_SCOPES.join(" "),
        ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
      }, input.fetch, input.now);
    },

    async refreshTokens(input: RefreshRequestInput) {
      return tokenRequest(MICROSOFT_TOKEN, {
        grant_type: "refresh_token",
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        scope: MICROSOFT_SCOPES.join(" "),
        ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
      }, input.fetch, input.now);
    },

    async profile(accessToken: string, fetch: FetchLike): Promise<IntegrationProfile> {
      const params = new URLSearchParams({ $select: "displayName,mail,userPrincipalName" });
      const me = await apiJson<{ displayName?: string; mail?: string; userPrincipalName?: string }>(fetch, accessToken, `${GRAPH}/me?${params.toString()}`);
      const email = cleanText(me.mail || me.userPrincipalName, 300);
      if (!email) throw new ProviderError("api", "Microsoft did not return an email address for this account.");
      return { email, name: cleanText(me.displayName, 200) || undefined };
    },

    async fetchUnreadMail(accessToken: string, fetch: FetchLike): Promise<RawMail[]> {
      const params = new URLSearchParams({
        $filter: "isRead eq false",
        $top: "25",
        $select: "id,subject,from,receivedDateTime,bodyPreview",
        $orderby: "receivedDateTime desc",
      });
      const body = await apiJson<{ value?: GraphMessage[] }>(fetch, accessToken, `${GRAPH}/me/mailFolders/inbox/messages?${params.toString()}`);
      return (body.value ?? []).flatMap((message) => {
        const id = cleanText(message.id, 500);
        if (!id) return [];
        const sender = message.from?.emailAddress;
        return [{
          id,
          from: formatSender(sender?.name, sender?.address) || "unknown sender",
          subject: cleanText(message.subject, 300) || "(no subject)",
          snippet: cleanText(message.bodyPreview, 280) || undefined,
          receivedAt: parseDate(message.receivedDateTime),
        }];
      });
    },

    async fetchCalendars(accessToken: string, fetch: FetchLike): Promise<RawCalendar[]> {
      const params = new URLSearchParams({ $select: "id,name,isDefaultCalendar" });
      const body = await apiJson<{ value?: GraphCalendar[] }>(fetch, accessToken, `${GRAPH}/me/calendars?${params.toString()}`);
      return (body.value ?? []).flatMap((calendar) => {
        const id = cleanText(calendar.id, 500);
        if (!id) return [];
        return [{ id, name: cleanText(calendar.name, 200) || id, primary: calendar.isDefaultCalendar === true }];
      });
    },

    async fetchEvents(accessToken: string, calendarId: string, startISO: string, endISO: string, fetch: FetchLike): Promise<RawEvent[]> {
      const params = new URLSearchParams({
        startDateTime: startISO, endDateTime: endISO,
        $select: "id,subject,start,end,isAllDay,isCancelled,responseType,location",
        $top: "100",
        $orderby: "start/dateTime",
      });
      const body = await apiJson<{ value?: GraphEvent[] }>(fetch, accessToken, `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView?${params.toString()}`, {
        headers: { Prefer: 'outlook.timezone="UTC"' },
      });
      return (body.value ?? []).flatMap((event) => {
        const id = cleanText(event.id, 500);
        if (!id || event.isCancelled === true || event.responseType === "declined") return [];
        const start = normalizeGraphDate(event.start?.dateTime);
        if (!start) return [];
        return [{
          id,
          calendarId,
          title: cleanText(event.subject, 300) || "(untitled event)",
          start,
          end: normalizeGraphDate(event.end?.dateTime),
          allDay: event.isAllDay === true,
          location: cleanText(event.location?.displayName, 200) || undefined,
        }];
      });
    },
  };
}

export const DEFAULT_PROVIDERS: Record<"google" | "microsoft", ProviderAdapter> = {
  google: googleProvider(),
  microsoft: microsoftProvider(),
};

export function tokensFromResult(result: TokenResult, previous?: OAuthTokens): OAuthTokens {
  const refreshToken = result.refreshToken ?? previous?.refreshToken;
  if (!refreshToken) throw new ProviderError("auth", "The service did not return a refresh token. Try connecting again.");
  return { accessToken: result.accessToken, refreshToken, expiresAt: result.expiresAt, scope: result.scope || previous?.scope || "" };
}

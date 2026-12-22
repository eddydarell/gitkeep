import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { IntegrationManager, isQuietHours, summarizeMail } from "../server/integrations/manager.js";
import { googleProvider, microsoftProvider } from "../server/integrations/providers.js";
import { SecretStore } from "../server/integrations/secretStore.js";
import { IntegrationStore } from "../server/integrations/store.js";
import { ProviderError, type FetchLike, type ProviderAdapter, type RawCalendar, type RawEvent, type RawMail } from "../server/integrations/types.js";

const tempDir = (prefix: string) => mkdtemp(join(tmpdir(), prefix));

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

test("local secret store keeps owner-only secrets and removes them", async () => {
  const dir = await tempDir("gitkeep-secrets-");
  const file = join(dir, "secrets.json");
  const store = new SecretStore({ file, primary: null, platform: "linux" });
  await store.setJson("tokens:a", { accessToken: "secret-value", refreshToken: "refresh-value", expiresAt: 1, scope: "s" });
  assert.deepEqual(await store.getJson("tokens:a"), { accessToken: "secret-value", refreshToken: "refresh-value", expiresAt: 1, scope: "s" });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await store.delete("tokens:a");
  assert.equal(await store.get("tokens:a"), null);
});

test("Google OAuth login, PKCE, multiple accounts and token refresh stay local", async () => {
  const dir = await tempDir("gitkeep-oauth-");
  const store = new IntegrationStore(join(dir, "integrations.json"));
  const secretStore = new SecretStore({ file: join(dir, "secrets.json"), primary: null, platform: "linux" });
  let clock = new Date(2026, 0, 15, 10, 0, 0).getTime();
  let issued = 0;
  let profile = { email: "one@example.com", name: "One" };
  const tokenForms: URLSearchParams[] = [];
  const apiTokens: string[] = [];
  const fetcher: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      const form = new URLSearchParams(String(init?.body));
      tokenForms.push(form);
      issued += 1;
      if (form.get("grant_type") === "authorization_code") {
        assert.equal(form.get("client_id"), "cid");
        assert.equal(form.get("client_secret"), "sec");
        assert.equal(form.get("redirect_uri"), "http://127.0.0.1:5174/api/integrations/google/callback");
        assert.ok(form.get("code_verifier"));
        return jsonResponse({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 3600, scope: "openid email" });
      }
      if (form.get("grant_type") === "refresh_token") {
        assert.equal(form.get("refresh_token"), "refresh-1");
        return jsonResponse({ access_token: `access-${issued}`, expires_in: 3600, scope: "openid email" });
      }
      throw new Error("unexpected token grant");
    }
    if (url.hostname === "openidconnect.googleapis.com") return jsonResponse(profile);
    if (url.hostname === "www.googleapis.com" && url.pathname.endsWith("/calendarList")) {
      return jsonResponse({ items: [{ id: "primary", summary: "Primary", primary: true }] });
    }
    if (url.hostname === "gmail.googleapis.com") {
      apiTokens.push(String(new Headers(init?.headers).get("Authorization")));
      return jsonResponse({ messages: [] });
    }
    if (url.hostname === "www.googleapis.com" && url.pathname.includes("/events")) {
      apiTokens.push(String(new Headers(init?.headers).get("Authorization")));
      return jsonResponse({ items: [] });
    }
    throw new Error(`unexpected request ${url.hostname}${url.pathname}`);
  };
  const manager = new IntegrationManager({ store, secretStore, now: () => clock, fetch: fetcher });
  assert.equal((await manager.status()).providers.find((provider) => provider.id === "google")?.configured, false);
  const saved = await manager.saveProviderCredentials("google", { clientId: "cid", clientSecret: "sec" });
  assert.equal(saved.providers.find((provider) => provider.id === "google")?.configured, true);
  assert.equal(saved.providers.find((provider) => provider.id === "google")?.hasClientSecret, true);
  // Updating the client ID without a new secret keeps the saved secret; an explicit empty secret clears it and back.
  assert.equal((await manager.saveProviderCredentials("google", { clientId: "cid" })).providers.find((provider) => provider.id === "google")?.hasClientSecret, true);
  assert.equal((await manager.saveProviderCredentials("google", { clientId: "cid", clientSecret: "" })).providers.find((provider) => provider.id === "google")?.hasClientSecret, false);
  await manager.saveProviderCredentials("google", { clientId: "cid", clientSecret: "sec" });

  const loginUrl = new URL(await manager.connectUrl("google", "127.0.0.1:5174"));
  assert.equal(loginUrl.searchParams.get("response_type"), "code");
  assert.equal(loginUrl.searchParams.get("client_id"), "cid");
  assert.equal(loginUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(loginUrl.searchParams.get("access_type"), "offline");
  assert.match(loginUrl.searchParams.get("scope") ?? "", /gmail\.readonly/);
  assert.match(loginUrl.searchParams.get("scope") ?? "", /calendar\.readonly/);
  assert.ok(loginUrl.searchParams.get("code_challenge"));
  const first = await manager.completeConnect("google", "code-1", loginUrl.searchParams.get("state")!);
  assert.equal(first.email, "one@example.com");

  const secondUrl = new URL(await manager.connectUrl("google", "127.0.0.1:5174"));
  profile = { email: "two@example.com", name: "Two" };
  const second = await manager.completeConnect("google", "code-2", secondUrl.searchParams.get("state")!);
  assert.notEqual(first.id, second.id);
  const status = await manager.status();
  assert.equal(status.accounts.length, 2);
  assert.deepEqual(status.accounts.map((account) => account.email).sort(), ["one@example.com", "two@example.com"]);
  assert.equal(status.accounts[0].calendars[0].selected, true);

  const statusText = JSON.stringify(status);
  assert.doesNotMatch(statusText, /access-1|refresh-1|"sec"/);
  const dataText = await readFile(join(dir, "integrations.json"), "utf8");
  assert.doesNotMatch(dataText, /access-1|refresh-1|secret/);
  const secretsText = await readFile(join(dir, "secrets.json"), "utf8");
  assert.match(secretsText, /refresh-1/);

  // Expire the first account's access token; polling refreshes it and uses the new bearer token.
  const beforeRefreshes = tokenForms.filter((form) => form.get("grant_type") === "refresh_token").length;
  clock += 3_700_000;
  const refreshed = await manager.refresh(first.id);
  assert.equal(refreshed.accounts.find((account) => account.id === first.id)?.state, "connected");
  assert.equal(tokenForms.filter((form) => form.get("grant_type") === "refresh_token").length, beforeRefreshes + 1);
  assert.ok(apiTokens.includes("Bearer access-3"));
  await manager.stop();
});

function stubProvider(clock: () => number) {
  const state: {
    mail: RawMail[];
    calendars: RawCalendar[];
    events: RawEvent[];
    failMail: ProviderError | null;
    refreshes: number;
  } = {
    mail: [], calendars: [{ id: "primary", name: "Primary", primary: true }], events: [], failMail: null, refreshes: 0,
  };
  const provider: ProviderAdapter = {
    id: "google", label: "Google", description: "Stub", services: ["Gmail", "Google Calendar"], scopes: ["scope"],
    authorizeUrl: "https://auth.example.test/authorize", tokenUrl: "https://auth.example.test/token", setupUrl: "https://setup.example.test",
    extraAuthorizeParams: {},
    async exchangeTokens() { return { accessToken: "access", refreshToken: "refresh", expiresAt: clock() + 3_600_000, scope: "scope" }; },
    async refreshTokens() { state.refreshes += 1; return { accessToken: "access", expiresAt: clock() + 3_600_000, scope: "scope" }; },
    async profile() { return { email: "user@example.com", name: "User" }; },
    async fetchUnreadMail() {
      if (state.failMail) { const failure = state.failMail; state.failMail = null; throw failure; }
      return state.mail;
    },
    async fetchCalendars() { return state.calendars; },
    async fetchEvents(_token, calendarId) { return state.events.filter((event) => event.calendarId === calendarId); },
  };
  return { provider, state };
}

async function setupStubManager() {
  const dir = await tempDir("gitkeep-manager-");
  const store = new IntegrationStore(join(dir, "integrations.json"));
  const secretStore = new SecretStore({ file: join(dir, "secrets.json"), primary: null, platform: "linux" });
  let clock = new Date(2026, 0, 15, 10, 0, 0).getTime();
  const stub = stubProvider(() => clock);
  const manager = new IntegrationManager({
    store, secretStore, providers: { google: stub.provider }, now: () => clock,
    fetch: async () => jsonResponse({ error: "unexpected" }, 500),
  });
  const announcements: string[] = [];
  manager.on("announce", (text) => announcements.push(text));
  await manager.saveProviderCredentials("google", { clientId: "cid", clientSecret: "" });
  const url = new URL(await manager.connectUrl("google", "127.0.0.1:5174"));
  const account = await manager.completeConnect("google", "code", url.searchParams.get("state")!);
  return {
    dir, store, secretStore, manager, announcements, state: stub.state, account,
    clock: () => clock, advance: (ms: number) => { clock += ms; },
  };
}

test("preparing integration settings in demo mode only loads local metadata", async () => {
  const env = await setupStubManager();
  await env.manager.prepare();
  const status = await env.manager.status();
  assert.equal(status.accounts[0].state, "paused");
  assert.deepEqual(env.manager.notices(), { mail: [], events: [], updatedAt: 0 });
  await env.manager.stop();
});

test("polling baselines silently, announces new mail and events, reminds, persists only ids and respects quiet hours", async () => {
  const env = await setupStubManager();
  const { manager, announcements, state, account, advance, clock, dir, secretStore } = env;
  const start = clock();
  const e1: RawEvent = { id: "e1", calendarId: "primary", title: "Existing meeting", start: new Date(start + 2 * 3_600_000).toISOString(), allDay: false };
  const e2: RawEvent = { id: "e2", calendarId: "primary", title: "Existing all day", start: new Date(new Date(start).setHours(0, 0, 0, 0) + 26 * 3_600_000).toISOString(), allDay: true };
  const m1: RawMail = { id: "m1", from: "Bob <bob@example.com>", subject: "Already unread" };
  const m2: RawMail = { id: "m2", from: "Carol <carol@example.com>", subject: "Older unread" };
  state.mail = [m1, m2];
  state.events = [e1, e2];

  await manager.refresh(account.id);
  assert.deepEqual(announcements, []);
  let status = await manager.status();
  assert.equal(status.accounts[0].state, "connected");
  let notices = manager.notices();
  assert.equal(notices.mail.length, 2);
  assert.equal(notices.events.length, 2);

  const m3: RawMail = { id: "m3", from: "Alice <alice@example.com>", subject: "Lunch?", snippet: "Private body preview" };
  const e4: RawEvent = { id: "e4", calendarId: "primary", title: "Team sync", start: new Date(start + 3 * 3_600_000).toISOString(), allDay: false, location: "Room 1" };
  state.mail = [m1, m2, m3];
  state.events = [e1, e2, e4];
  await manager.refresh(account.id);
  assert.deepEqual(announcements, ["Upcoming event: Team sync (in 3 hours)", "New email from Alice: Lunch?"]);

  const persisted = await readFile(join(dir, "integrations.json"), "utf8");
  assert.match(persisted, /m3/);
  assert.match(persisted, /primary:e4/);
  assert.doesNotMatch(persisted, /Lunch\?|Alice|alice@example\.com|Team sync|Private body preview|Room 1|Existing meeting/);

  await manager.refresh(account.id);
  assert.equal(announcements.length, 2, "seen ids prevent duplicate announcements");
  state.mail = [m1, m2, m3, { id: "m4", from: "Bob <bob@example.com>", subject: "First" }, { id: "m5", from: "Carol <carol@example.com>", subject: "Second" }];
  await manager.refresh(account.id);
  assert.equal(announcements.at(-1), "2 new emails from Bob, Carol");

  // 8 minutes before Team sync, exactly one reminder is spoken.
  advance(Date.parse(e4.start) - clock() - 8 * 60_000);
  await manager.refresh(account.id);
  assert.equal(announcements.at(-1), "Reminder: Team sync starts in 8 minutes");
  const countBeforeDuplicate = announcements.length;
  await manager.refresh(account.id);
  assert.equal(announcements.length, countBeforeDuplicate);

  // Quiet hours hold new announcements until they end.
  advance(new Date(2026, 0, 15, 23, 0, 0).getTime() - clock());
  await manager.setSettings({ quietHoursEnabled: true, quietStart: "22:00", quietEnd: "07:00" });
  state.mail = [...state.mail, { id: "m6", from: "Alice <alice@example.com>", subject: "Night note" }];
  await manager.refresh(account.id);
  assert.equal(announcements.length, countBeforeDuplicate, "announcement is held during quiet hours");
  advance(new Date(2026, 0, 16, 7, 2, 0).getTime() - clock());
  manager.flushDeferred();
  assert.equal(announcements.at(-1), "New email from Alice: Night note");

  // A failure is announced once; the next successful sync announces recovery.
  state.failMail = new ProviderError("network", "offline");
  await manager.refresh(account.id);
  status = await manager.status();
  assert.equal(status.accounts[0].state, "needs-attention");
  assert.equal(announcements.at(-1), "Google connection needs attention");
  await manager.refresh(account.id);
  status = await manager.status();
  assert.equal(status.accounts[0].state, "connected");
  assert.equal(announcements.at(-1), "Google connection restored");

  // Disconnect removes tokens, account metadata and seen ids.
  const disconnected = await manager.disconnectAccount(account.id);
  assert.equal(disconnected.accounts.length, 0);
  assert.equal(await secretStore.get(`tokens:${account.id}`), null);
  assert.deepEqual(manager.notices(), { mail: [], events: [], updatedAt: manager.notices().updatedAt });
  const afterDisconnect = JSON.parse(await readFile(join(dir, "integrations.json"), "utf8")) as { accounts: unknown[]; seen: Record<string, unknown> };
  assert.equal(afterDisconnect.accounts.length, 0);
  assert.deepEqual(afterDisconnect.seen, {});
});

test("selecting another calendar baselines its existing events silently", async () => {
  const env = await setupStubManager();
  const { manager, announcements, state, account, clock } = env;
  state.calendars = [{ id: "primary", name: "Primary", primary: true }, { id: "work", name: "Work", primary: false }];
  state.events = [{ id: "p1", calendarId: "primary", title: "Home event", start: new Date(clock() + 3_600_000).toISOString(), allDay: false }];
  await manager.refresh(account.id);
  assert.deepEqual(announcements, []);
  const status = await manager.status();
  assert.deepEqual(status.accounts[0].calendars.map((calendar) => [calendar.id, calendar.selected]), [["primary", true], ["work", false]]);

  state.events.push({ id: "w1", calendarId: "work", title: "Existing work event", start: new Date(clock() + 2 * 3_600_000).toISOString(), allDay: false });
  await manager.setCalendars(account.id, ["primary", "work"]);
  await manager.refresh(account.id);
  assert.deepEqual(announcements, [], "existing events in a newly chosen calendar are baseline");
  state.events.push({ id: "w2", calendarId: "work", title: "New work event", start: new Date(clock() + 4 * 3_600_000).toISOString(), allDay: false });
  await manager.refresh(account.id);
  assert.equal(announcements.at(-1), "Upcoming event: New work event (in 4 hours)");
});

test("Google and Microsoft payloads are parsed read-only and declined or cancelled events are skipped", async () => {
  const googleCalls: string[] = [];
  const googleFetch: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    googleCalls.push(url.toString());
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer tok");
    if (url.pathname === "/gmail/v1/users/me/messages") {
      assert.equal(url.searchParams.get("q"), "is:unread in:inbox");
      return jsonResponse({ messages: [{ id: "g1" }] });
    }
    if (url.pathname === "/gmail/v1/users/me/messages/g1") {
      return jsonResponse({
        id: "g1", snippet: "Hello there", internalDate: String(Date.parse("2026-01-15T09:00:00Z")),
        payload: { headers: [{ name: "From", value: "Alice <alice@example.com>" }, { name: "Subject", value: "Lunch?" }] },
      });
    }
    if (url.pathname === "/calendar/v3/users/me/calendarList") return jsonResponse({ items: [{ id: "primary", summary: "Primary", primary: true }, { id: "team", summary: "Team" }] });
    if (url.pathname === "/calendar/v3/calendars/primary/events") {
      return jsonResponse({ items: [
        { id: "e1", summary: "Declined", start: { dateTime: "2026-01-15T10:00:00Z" }, attendees: [{ self: true, responseStatus: "declined" }] },
        { id: "e2", summary: "Fair", start: { date: "2026-01-16" }, end: { date: "2026-01-17" } },
        { id: "e3", status: "cancelled", summary: "Gone", start: { dateTime: "2026-01-15T12:00:00Z" } },
        { id: "e4", summary: "Standup", location: "Hall", start: { dateTime: "2026-01-15T13:00:00Z" }, end: { dateTime: "2026-01-15T13:30:00Z" } },
      ] });
    }
    throw new Error(`unexpected Google URL ${url.href}`);
  };
  const google = googleProvider();
  const mail = await google.fetchUnreadMail("tok", googleFetch);
  assert.deepEqual(mail, [{ id: "g1", from: "Alice <alice@example.com>", subject: "Lunch?", snippet: "Hello there", receivedAt: "2026-01-15T09:00:00.000Z" }]);
  const calendars = await google.fetchCalendars("tok", googleFetch);
  assert.deepEqual(calendars, [{ id: "primary", name: "Primary", primary: true }, { id: "team", name: "Team", primary: false }]);
  const events = await google.fetchEvents("tok", "primary", "2026-01-15T00:00:00Z", "2026-01-22T00:00:00Z", googleFetch);
  assert.deepEqual(events.map((event) => event.id), ["e2", "e4"]);
  assert.equal(events[0].allDay, true);
  assert.equal(events[0].start, "2026-01-16T00:00:00.000Z");
  assert.equal(events[1].location, "Hall");
  assert.ok(googleCalls.some((call) => call.includes("/gmail/v1/users/me/messages")));

  let preferHeader = "";
  const microsoftFetch: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer tok");
    if (url.pathname === "/v1.0/me/mailFolders/inbox/messages") {
      assert.equal(url.searchParams.get("$filter"), "isRead eq false");
      return jsonResponse({ value: [{ id: "m1", subject: "Hi Bob", bodyPreview: "Preview", receivedDateTime: "2026-01-15T09:30:00Z", from: { emailAddress: { name: "Bob", address: "bob@example.com" } } }] });
    }
    if (url.pathname === "/v1.0/me/calendars") return jsonResponse({ value: [{ id: "cal1", name: "Calendar", isDefaultCalendar: true }] });
    if (url.pathname === "/v1.0/me/calendars/cal1/calendarView") {
      preferHeader = new Headers(init?.headers).get("Prefer") ?? "";
      return jsonResponse({ value: [
        { id: "ev1", subject: "Planning", start: { dateTime: "2026-01-15T10:00:00.0000000" }, end: { dateTime: "2026-01-15T11:00:00.0000000" }, isAllDay: false, responseType: "accepted", location: { displayName: "Room" } },
        { id: "ev2", subject: "Declined", start: { dateTime: "2026-01-15T12:00:00" }, responseType: "declined" },
        { id: "ev3", subject: "Holiday", start: { dateTime: "2026-01-16T00:00:00.0000000" }, isAllDay: true, responseType: "organizer" },
      ] });
    }
    throw new Error(`unexpected Microsoft URL ${url.href}`);
  };
  const microsoft = microsoftProvider();
  assert.deepEqual(await microsoft.fetchUnreadMail("tok", microsoftFetch), [{ id: "m1", from: "Bob <bob@example.com>", subject: "Hi Bob", snippet: "Preview", receivedAt: "2026-01-15T09:30:00.000Z" }]);
  assert.deepEqual(await microsoft.fetchCalendars("tok", microsoftFetch), [{ id: "cal1", name: "Calendar", primary: true }]);
  const graphEvents = await microsoft.fetchEvents("tok", "cal1", "2026-01-15T00:00:00Z", "2026-01-22T00:00:00Z", microsoftFetch);
  assert.match(preferHeader, /outlook\.timezone="UTC"/);
  assert.deepEqual(graphEvents.map((event) => event.id), ["ev1", "ev3"]);
  assert.equal(graphEvents[0].start, "2026-01-15T10:00:00.000Z");
  assert.equal(graphEvents[0].location, "Room");
  assert.equal(graphEvents[1].allDay, true);

  const rejected: FetchLike = async () => jsonResponse({ error: "invalid_grant", error_description: "Bad code" }, 400);
  await assert.rejects(google.exchangeTokens({ clientId: "cid", redirectUri: "http://127.0.0.1:5174/cb", code: "bad", codeVerifier: "v", fetch: rejected, now: Date.now }), (error: unknown) => error instanceof ProviderError && error.code === "auth");
});

test("quiet hours wrap past midnight and mail summaries stay short", () => {
  const settings = { quietHoursEnabled: true, quietStart: "22:00", quietEnd: "07:00" };
  assert.equal(isQuietHours(new Date(2026, 0, 15, 23, 30).getTime(), settings), true);
  assert.equal(isQuietHours(new Date(2026, 0, 15, 6, 59).getTime(), settings), true);
  assert.equal(isQuietHours(new Date(2026, 0, 15, 7, 0).getTime(), settings), false);
  assert.equal(isQuietHours(new Date(2026, 0, 15, 12, 0).getTime(), { ...settings, quietHoursEnabled: false }), false);
  const long = summarizeMail([{ id: "x", from: "A Very Long Sender Name <a@example.com>", subject: "A".repeat(200) }]);
  assert.ok(long.length <= 110);
  assert.match(long, /^New email from A Very Long Sender Name: A/);
});

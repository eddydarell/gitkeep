import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpotifyAuth } from "../server/spotify/auth.js";
import { SpotifyApi, SpotifyError, controlCall, validControl } from "../server/spotify/api.js";
import { noteFrame } from "../src/scene/world/Lyre.js";
import { formatTime, targetDevice } from "../src/spotify.js";

test("controls map to the Spotify Web API", () => {
  assert.deepEqual(controlCall({ action: "pause" }), { method: "PUT", path: "/me/player/pause" });
  assert.equal(controlCall({ action: "next", deviceId: "a b" }).path, "/me/player/next?device_id=a%20b");
  assert.equal(controlCall({ action: "volume", volume: 140, deviceId: "d" }).path, "/me/player/volume?volume_percent=100&device_id=d");
  assert.deepEqual(controlCall({ action: "play", uris: ["spotify:track:abc"] }).body, { uris: ["spotify:track:abc"] });
  assert.deepEqual(controlCall({ action: "transfer", deviceId: "d" }).body, { device_ids: ["d"], play: true });
});

test("control requests are validated", () => {
  assert.equal(validControl({ action: "play", uris: ["spotify:track:abc123"] }), true);
  assert.equal(validControl({ action: "play", uris: ["https://evil"] }), false);
  assert.equal(validControl({ action: "volume", volume: "loud" }), false);
  assert.equal(validControl({ action: "transfer" }), false);
  assert.equal(validControl({ action: "format" }), false);
});

test("the API sends the bearer token and explains failures", async () => {
  const calls: Array<{ url: string; auth: string }> = [];
  const respond = (status: number, body: unknown = {}) => async (url: string, init?: RequestInit) => {
    calls.push({ url, auth: String((init?.headers as Record<string, string>).Authorization) });
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
  const ok = new SpotifyApi({ token: async () => "tok" }, respond(200, { id: "me", product: "premium" }));
  assert.equal((await ok.profile())?.product, "premium");
  assert.equal(calls[0].auth, "Bearer tok");

  const expired = new SpotifyApi({ token: async () => "tok" }, respond(401, { error: { message: "expired" } }));
  await assert.rejects(expired.profile(), (error: SpotifyError) => error.code === "expired");
  const idle = new SpotifyApi({ token: async () => "tok" }, respond(404, { error: { reason: "NO_ACTIVE_DEVICE" } }));
  await assert.rejects(idle.control({ action: "pause" }), (error: SpotifyError) => error.code === "no-device");
  const limited = new SpotifyApi({ token: async () => "tok" }, async () => new Response("{}", { status: 429, headers: { "retry-after": "7200" } }));
  await assert.rejects(limited.profile(), (error: SpotifyError) => error.code === "rate-limited" && error.retryAfter === 7200 && /2 hours/.test(error.message));
  const none = new SpotifyApi({ token: async () => null }, respond(200));
  await assert.rejects(none.profile(), (error: SpotifyError) => error.code === "no-token");
});

test("notes rise, sway and fade in and out", () => {
  const start = noteFrame(0, 4, 0);
  const middle = noteFrame(2, 4, 0);
  const end = noteFrame(4, 4, 0);
  assert.equal(start.opacity, 0);
  assert.ok(middle.opacity > 0.9);
  assert.equal(end.opacity, 0);
  assert.ok(middle.rise > start.rise && end.rise > middle.rise);
});

test("the target device prefers the active one, then the village", () => {
  const devices = [
    { id: "phone", name: "Phone", type: "Smartphone", is_active: false, volume_percent: 50 },
    { id: "village", name: "Gitkeep Village", type: "Computer", is_active: false, volume_percent: 50 },
  ];
  assert.equal(targetDevice(devices, "village"), "village");
  assert.equal(targetDevice([{ ...devices[0], is_active: true }, devices[1]], "village"), "phone");
  assert.equal(targetDevice([], null), undefined);
  assert.equal(formatTime(125_000), "2:05");
});

test("the authorization code flow logs in, persists, refreshes and retries after a 401", async () => {
  const dir = await mkdtemp(join(tmpdir(), "spotify-"));
  const env = { SPOTIFY_CLIENT_ID: "cid", SPOTIFY_CLIENT_SECRET: "secret" } as NodeJS.ProcessEnv;
  let clock = 1_000_000;
  const forms: URLSearchParams[] = [];
  let issued = 0;
  const fetcher = async (_url: string, init?: RequestInit) => {
    forms.push(new URLSearchParams(String(init?.body)));
    assert.equal((init?.headers as Record<string, string>).Authorization, `Basic ${Buffer.from("cid:secret").toString("base64")}`);
    issued += 1;
    return new Response(JSON.stringify({ access_token: `access-${issued}`, refresh_token: issued === 1 ? "refresh-1" : undefined, expires_in: 3600, scope: "streaming" }), { status: 200 });
  };
  const options = { file: join(dir, "spotify.json"), envFile: join(dir, "none.env"), env, fetch: fetcher, now: () => clock };
  const auth = new SpotifyAuth(options);

  assert.equal(await auth.canLogin(), true);
  assert.equal(await auth.token(), null);
  const url = new URL(await auth.loginUrl("127.0.0.1:5173"));
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:5173/api/spotify/callback");
  assert.match(url.searchParams.get("scope")!, /streaming/);
  await assert.rejects(auth.complete("code", "forged"));

  assert.deepEqual(await auth.missingScopes(), []);
  await auth.complete("the-code", url.searchParams.get("state")!);
  assert.equal(forms[0].get("grant_type"), "authorization_code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(forms[0].get("code_verifier"));
  const narrow = new URL(await auth.loginUrl("127.0.0.1:5173", { scopes: ["streaming", "bogus"], showDialog: true }));
  assert.equal(narrow.searchParams.get("scope"), "streaming");
  assert.equal(narrow.searchParams.get("show_dialog"), "true");
  assert.equal(forms[0].get("redirect_uri"), "http://127.0.0.1:5173/api/spotify/callback");
  assert.equal(await auth.token(), "access-1");
  assert.ok((await auth.missingScopes()).includes("user-read-private"));
  assert.equal((await stat(options.file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(options.file, "utf8")).refreshToken, "refresh-1");

  clock += 3_600_000;
  assert.equal(await auth.token(), "access-2");
  assert.equal(forms[1].get("grant_type"), "refresh_token");
  assert.equal(forms[1].get("refresh_token"), "refresh-1");

  const restarted = new SpotifyAuth(options);
  assert.equal(await restarted.token(), "access-2");
  let calls = 0;
  const api = new SpotifyApi(restarted, async (_url, init) => {
    calls += 1;
    const bearer = (init?.headers as Record<string, string>).Authorization;
    return new Response(JSON.stringify({ id: "me" }), { status: bearer === "Bearer access-2" ? 401 : 200 });
  });
  assert.equal((await api.profile())?.id, "me");
  assert.equal(calls, 2);

  await restarted.logout();
  assert.equal(await restarted.loggedIn(), false);
});

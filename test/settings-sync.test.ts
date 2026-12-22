import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_SETTING_LENGTH, pickSyncedSettings, reconcileSettings, sanitizeSettingsPatch, SYNCED_SETTING_KEYS } from "../src/syncedSettings.js";

test("only known preference keys with sensible values are accepted", () => {
  assert.deepEqual(sanitizeSettingsPatch({ "gitkeep-theme": "light", "gitkeep-realm": null }), { "gitkeep-theme": "light", "gitkeep-realm": null });
  assert.equal(sanitizeSettingsPatch({ "gitkeep-pomodoro-run": "{}" }), null, "running sessions are not preferences");
  assert.equal(sanitizeSettingsPatch({ "gitkeep-theme": 3 }), null);
  assert.equal(sanitizeSettingsPatch({ "gitkeep-theme": "x".repeat(MAX_SETTING_LENGTH + 1) }), null);
  assert.equal(sanitizeSettingsPatch(["gitkeep-theme"]), null);
  assert.equal(sanitizeSettingsPatch(null), null);
  assert.deepEqual(pickSyncedSettings({ "gitkeep-theme": "dark", other: "x", "gitkeep-weather": 4 }), { "gitkeep-theme": "dark" });
});

test("the preferences that matter are synced, and transient or private state is not", () => {
  for (const key of ["gitkeep-theme", "gitkeep-peaceful", "gitkeep-weather", "gitkeep-christmas", "gitkeep-pomodoro-prefs", "gitkeep-unit-overrides", "gitkeep-quality-profile", "gitkeep-realm", "gitkeep-playback-speed", "gitkeep-music-volume", "gitkeep-sfx-volume", "gitkeep-village-music", "gitkeep-panels", "gitkeep-quest-prompt", "gitkeep-quest-model"]) {
    assert.ok((SYNCED_SETTING_KEYS as readonly string[]).includes(key), key);
  }
  for (const key of ["gitkeep-pomodoro-run", "gitkeep-pomodoro-pending", "gitkeep-graves"]) assert.ok(!(SYNCED_SETTING_KEYS as readonly string[]).includes(key), key);
});

test("startup lets the bridge win and uploads what only this browser has", () => {
  const result = reconcileSettings(
    { "gitkeep-theme": "dark", "gitkeep-weather": "rain", "gitkeep-peaceful": null, "gitkeep-realm": "v-1" },
    { "gitkeep-theme": "light", "gitkeep-peaceful": "on", "gitkeep-realm": "v-1" },
  );
  assert.deepEqual(result.apply, { "gitkeep-theme": "light", "gitkeep-peaceful": "on" });
  assert.deepEqual(result.upload, { "gitkeep-weather": "rain" });
  assert.deepEqual(reconcileSettings({}, {}), { apply: {}, upload: {} });
});

test("settings routes save, merge, clear and persist across a restart", async () => {
  process.env.HOME = await mkdtemp(join(tmpdir(), "gitkeep-home-"));
  const { registerSettingsRoutes } = await import("../server/settings/routes.js");
  const routes = new Map<string, (req: { body?: unknown }, res: { status: (code: number) => unknown; json: (body: unknown) => unknown }) => Promise<void>>();
  registerSettingsRoutes({ get: (path: string, handler: never) => { routes.set(`GET ${path}`, handler); }, post: (path: string, handler: never) => { routes.set(`POST ${path}`, handler); } } as never);
  const call = async (method: string, body?: unknown) => {
    let status = 200;
    let payload: unknown;
    const res = { status(code: number) { status = code; return res; }, json(value: unknown) { payload = value; return res; } };
    await routes.get(`${method} /api/settings`)!({ body }, res);
    return { status, payload: payload as { settings?: Record<string, string>; error?: string } };
  };
  assert.deepEqual((await call("GET")).payload.settings, {});
  assert.deepEqual((await call("POST", { settings: { "gitkeep-theme": "light", "gitkeep-peaceful": "on" } })).payload.settings, { "gitkeep-theme": "light", "gitkeep-peaceful": "on" });
  assert.deepEqual((await call("POST", { settings: { "gitkeep-peaceful": null } })).payload.settings, { "gitkeep-theme": "light" });
  const rejected = await call("POST", { settings: { "evil": "x" } });
  assert.equal(rejected.status, 400);
  assert.deepEqual((await call("GET")).payload.settings, { "gitkeep-theme": "light" });
  const { readFile } = await import("node:fs/promises");
  const saved = JSON.parse(await readFile(join(process.env.HOME!, ".gitkeep", "gitkeep.json"), "utf8")) as { settings: Record<string, string> };
  assert.deepEqual(saved.settings, { "gitkeep-theme": "light" });
});

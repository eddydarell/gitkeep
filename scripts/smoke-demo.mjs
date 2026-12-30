import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const home = await mkdtemp(join(tmpdir(), "gitkeep smoke-"));
const emptyPath = join(home, "no tools here");
await mkdir(emptyPath);
await mkdir(join(home, ".gitkeep"));
await writeFile(join(home, ".gitkeep", "gitkeep.json"), JSON.stringify({
  mode: "live",
  prUserSeen: {
    "gitkeep:pr-seen:demo": { "emberfall/village-api#412": "2026-01-01T00:00:00.000Z" },
    "gitkeep:pr-seen:github:alice": { "emberfall/village-api#7": "2026-01-02T00:00:00.000Z" },
  },
  connectors: { "azure-devops": false },
}));
const socket = createServer();
await new Promise((resolve, reject) => {
  socket.once("error", reject);
  socket.listen(0, "127.0.0.1", resolve);
});
const port = socket.address().port;
await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));

const env = {
  PATH: emptyPath,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  HOME: home,
  USERPROFILE: home,
  APPDATA: home,
  XDG_CONFIG_HOME: join(home, "config"),
  XDG_DATA_HOME: join(home, "data"),
  GITKEEP_HOME_OVERRIDE: home,
  GITKEEP_OFFLINE_DEMO: "1",
  GITKEEP_NO_KEYCHAIN: "1",
  GITKEEP_WEB_ROOT: join(root, "dist"),
  NODE_ENV: "production",
  PORT: String(port),
};
const server = spawn(process.execPath, ["--import", require.resolve("tsx"), join(root, "server/index.ts")], {
  cwd: home, env, stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
server.stdout.on("data", (data) => { output = (output + data).slice(-4000); });
server.stderr.on("data", (data) => { output = (output + data).slice(-4000); });
const exited = new Promise((resolve) => {
  server.once("error", (error) => resolve(error));
  server.once("exit", (code) => resolve(code));
});

try {
  const base = `http://127.0.0.1:${port}`;
  assert.match(home, /\s/, "the isolated user-data path contains a space");
  assert.equal(existsSync(join(home, ".env")), false, "the smoke run has no .env file");
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
      const health = await response.json();
      if (response.ok && health.service === "gitkeep" && health.pid === server.pid) { ready = true; break; }
    } catch { /* Server is still starting. */ }
    await delay(200);
  }
  assert.ok(ready, `Demo server did not start:\n${output}`);
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.mode, "demo");
  const setup = await (await fetch(`${base}/api/setup`)).json();
  assert.equal(setup.gh, "unknown", "demo startup does not inspect GitHub CLI authentication");
  assert.deepEqual(setup.harnesses, [], "demo startup does not discover optional agent tools");
  const snapshot = await (await fetch(`${base}/api/snapshot`)).json();
  assert.equal(snapshot.mode, "demo");
  assert.deepEqual(snapshot.villages, []);
  const assertIsolated = async (path, method = "GET") => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: method === "GET" ? {} : { "X-Gitkeep-Request": "1" },
    });
    assert.equal(response.status, 503, `${method} ${path} must be isolated in demo mode`);
    assert.match((await response.json()).error, /Switch to a live village/);
  };
  for (const path of [
    "/api/github/demo",
    "/api/prs/detail?repo=emberfall/village-api&number=412",
    "/api/prs/environments?repo=emberfall/village-api",
    "/api/prs/repositories",
    "/api/integrations/notices",
    "/api/spotify/status",
    "/api/spotify/login",
    "/api/ballad/demo",
    "/api/opencode/models",
  ]) await assertIsolated(path);
  for (const path of [
    "/api/prs/refresh",
    "/api/prs/environments",
    "/api/integrations/refresh",
    "/api/integrations/google/connect",
    "/api/integrations/accounts/offline/refresh",
    "/api/signals/refresh",
    "/api/spotify/control",
    "/api/permissions/offline/reply",
  ]) await assertIsolated(path, "POST");
  const blockedLive = await fetch(`${base}/api/live`, { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
  assert.equal(blockedLive.status, 409, "offline demo cannot be switched to live mode");
  const reset = await fetch(`${base}/api/demo/reset`, { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
  assert.equal(reset.status, 200, "demo fixtures can be reset offline");
  const saved = JSON.parse(await readFile(join(home, ".gitkeep", "gitkeep.json"), "utf8"));
  assert.equal(saved.mode, "demo", "demo mode is persisted");
  assert.equal(saved.prUserSeen["gitkeep:pr-seen:demo"], undefined, "reset clears demo PR marks without touching other accounts");
  assert.deepEqual(saved.prUserSeen["gitkeep:pr-seen:github:alice"], { "emberfall/village-api#7": "2026-01-02T00:00:00.000Z" });
  assert.equal(saved.connectors["azure-devops"], false, "reset preserves local connector preferences");
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<div id="root">/);

  const blockedHome = join(home, "occupied port home");
  await mkdir(blockedHome);
  const occupied = createServer();
  await new Promise((resolve, reject) => {
    occupied.once("error", reject);
    occupied.listen(0, "127.0.0.1", resolve);
  });
  const blockedPort = occupied.address().port;
  const blockedServer = spawn(process.execPath, ["--import", require.resolve("tsx"), join(root, "server/index.ts")], {
    cwd: blockedHome, env: { ...env, HOME: blockedHome, USERPROFILE: blockedHome, GITKEEP_HOME_OVERRIDE: blockedHome, PORT: String(blockedPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let blockedOutput = "";
  blockedServer.stdout.on("data", (data) => { blockedOutput = (blockedOutput + data).slice(-4000); });
  blockedServer.stderr.on("data", (data) => { blockedOutput = (blockedOutput + data).slice(-4000); });
  const blockedExit = new Promise((resolve) => {
    blockedServer.once("error", (error) => resolve({ error }));
    blockedServer.once("exit", (code) => resolve({ code }));
  });
  const timeout = new AbortController();
  let result = await Promise.race([
    blockedExit,
    delay(5000, null, { signal: timeout.signal }).catch(() => null),
  ]);
  timeout.abort();
  if (!result) {
    blockedServer.kill();
    result = await blockedExit;
  }
  await new Promise((resolve, reject) => occupied.close((error) => error ? reject(error) : resolve()));
  assert.notEqual(result.code, 0, `an occupied port must prevent startup: ${blockedOutput}`);
  assert.match(blockedOutput, /port .* is already in use/i);
  console.log("Fresh offline demo, spaced user-data paths, missing optional tools, and occupied-port handling passed.");
} finally {
  server.kill();
  await exited;
  await rm(home, { recursive: true, force: true });
}

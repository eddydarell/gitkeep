import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { actionableSignals } from "../src/signalTypes.js";
import { azureDevOps, MY_WORK_ITEMS, WORK_ITEMS_BATCH, workItemsFrom } from "../server/mcp/adapters/azureDevOps.js";
import { classify, McpConnection, McpError, scrub, type ManagedConnection } from "../server/mcp/client.js";
import { loadMcpConfig, parseMcpConfig, type ServerConfig } from "../server/mcp/config.js";
import { ConnectorManager } from "../server/mcp/manager.js";

const KNOWN = ["azure-devops"];
const server = (extra: Record<string, unknown> = {}) => ({
  servers: { ado: { adapter: "azure-devops", type: "stdio", command: "npx", args: ["-y", "@azure-devops/mcp", "contoso"], options: { project: "Shop", organization: "contoso" }, ...extra } },
});

test("config: valid entries load with defaults and environment variables are filled in", () => {
  const { servers, problems } = parseMcpConfig(server({ env: { TOKEN: "${ADO_TOKEN}" }, pollSeconds: 5 }), KNOWN, { ADO_TOKEN: "abc123" });
  assert.deepEqual(problems, []);
  assert.equal(servers[0].env.TOKEN, "abc123");
  assert.equal(servers[0].pollSeconds, 30, "polling is never faster than every 30 seconds");
  assert.equal(servers[0].enabled, true);
  assert.equal(servers[0].transport, "stdio");
});

test("config: a missing variable, unknown adapter or insecure url skips only that entry", () => {
  const raw = {
    servers: {
      ...server({ env: { TOKEN: "${NOPE}" } }).servers,
      other: { adapter: "mystery", type: "stdio", command: "x" },
      remote: { adapter: "azure-devops", type: "http", url: "http://example.com/mcp" },
      local: { adapter: "azure-devops", type: "http", url: "http://localhost:3000/mcp" },
      "Bad Id": { adapter: "azure-devops", type: "stdio", command: "x" },
    },
  };
  const { servers, problems } = parseMcpConfig(raw, KNOWN, {});
  assert.deepEqual(servers.map((item) => item.id), ["local"]);
  assert.equal(problems.length, 4);
  assert.ok(problems.some((line) => line.includes("NOPE")));
  assert.ok(!problems.join("\n").includes("abc123"));
});

test("config: the file is refused when others can write to it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitkeep-mcp-"));
  const path = join(dir, "mcp.json");
  assert.equal((await loadMcpConfig(KNOWN, path, {})).exists, false);
  await writeFile(path, JSON.stringify(server()));
  await chmod(path, 0o666);
  const open = await loadMcpConfig(KNOWN, path, {});
  assert.deepEqual(open.servers, []);
  assert.match(open.problems[0], /chmod 600/);
  await chmod(path, 0o600);
  assert.equal((await loadMcpConfig(KNOWN, path, {})).servers.length, 1);
  await writeFile(path, "{ not json");
  assert.match((await loadMcpConfig(KNOWN, path, {})).problems[0], /not valid JSON/);
});

test("errors are classified and credentials are scrubbed from their messages", () => {
  assert.equal(classify(new Error("HTTP 401 Unauthorized")).code, "permission-denied");
  assert.equal(classify(new Error("429 Too Many Requests")).code, "rate-limited");
  assert.equal(classify(new Error("Request timed out")).code, "timeout");
  assert.equal(classify(new Error("spawn npx ENOENT")).code, "connect");
  assert.equal(classify(new Error("boom")).code, "tool");
  assert.ok(!scrub("failed with Bearer abcdefghijklmnop123 and token=supersecretvalue").match(/abcdefghijklmnop|supersecretvalue/));
});

test("azure devops: reads raw fields and flattened items, and ignores unusable entries", () => {
  const items = workItemsFrom({ workItems: [
    { id: 7, fields: { "System.Title": "Fix login", "System.State": "Active", "Microsoft.VSTS.Common.Priority": 1 } },
    { id: "9", title: "Flat", state: "New", url: "https://dev.azure.com/x/y/_workitems/edit/9" },
    { id: "nope" },
    "junk",
  ] });
  assert.deepEqual(items.map((item) => [item.id, item.title, item.state]), [[7, "Fix login", "Active"], [9, "Flat", "New"]]);
  assert.equal(items[1].url, "https://dev.azure.com/x/y/_workitems/edit/9");
  assert.deepEqual(workItemsFrom(null), []);
});

function fakeConnection(responses: Record<string, unknown>): ManagedConnection & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async call(tool) {
      calls.push(tool);
      const response = responses[tool];
      if (response instanceof Error) throw response;
      return response;
    },
    async close() {},
  };
}

test("azure devops adapter: builds signals, fetches missing details, hides finished work and untrusted links", async () => {
  const conn = fakeConnection({
    [MY_WORK_ITEMS]: [{ id: 1 }, { id: 2, fields: { "System.Title": "Done thing", "System.State": "Closed" } }, { id: 3, title: "Blocked task", state: "Blocked", url: "javascript:alert(1)" }],
    [WORK_ITEMS_BATCH]: { value: [{ id: 1, fields: { "System.Title": "Ship it\u0007 now", "System.State": "Active", "System.ChangedDate": "2026-11-30T10:00:00Z", "Microsoft.VSTS.Common.Priority": 1 } }] },
  });
  const { signals, partial } = await azureDevOps.poll(conn, { project: "Shop", organization: "contoso" }, { connectorId: "ado", now: Date.parse("2026-12-01T00:00:00Z") });
  assert.equal(partial, undefined);
  assert.deepEqual(signals.map((item) => item.key), ["azure-devops:contoso/Shop#3", "azure-devops:contoso/Shop#1"], "urgent first, then most recently changed");
  const [blocked, shipped] = signals;
  assert.equal(shipped.title, "Ship it now");
  assert.equal(shipped.severity, "now");
  assert.equal(shipped.url, "https://dev.azure.com/contoso/Shop/_workitems/edit/1");
  assert.equal(blocked.reason, "Assigned to you · Blocked · blocked");
  assert.equal(blocked.severity, "now");
  assert.ok(blocked.url?.startsWith("https://dev.azure.com/"), "a javascript: link from the server is never used");
});

test("azure devops adapter: failing details make the result partial, a denied call fails the poll, a missing project is explained", async () => {
  const partialResult = await azureDevOps.poll(fakeConnection({ [MY_WORK_ITEMS]: [{ id: 1 }], [WORK_ITEMS_BATCH]: new Error("boom") }), { project: "Shop" }, { connectorId: "ado", now: 0 });
  assert.equal(partialResult.partial, "Some work item details could not be loaded");
  assert.equal(partialResult.signals[0].title, "Work item #1");
  await assert.rejects(azureDevOps.poll(fakeConnection({ [MY_WORK_ITEMS]: new McpError("permission-denied", "no") }), { project: "Shop" }, { connectorId: "ado", now: 0 }), /no/);
  await assert.rejects(azureDevOps.poll(fakeConnection({}), {}, { connectorId: "ado", now: 0 }), /options\.project/);
});

function config(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return { id: "ado", label: "Azure DevOps", adapter: "azure-devops", transport: "stdio", command: "x", args: [], env: {}, headers: {}, enabled: true, options: { project: "Shop", organization: "contoso" }, pollSeconds: 60, ...overrides };
}

function managerFor(connection: ManagedConnection, clock: { now: number }, extra: Partial<ConstructorParameters<typeof ConnectorManager>[0]> = {}, cfg = config()) {
  return new ConnectorManager({
    loadConfig: async () => ({ path: "mcp.json", exists: true, servers: [cfg], problems: [] }),
    connect: () => connection,
    now: () => clock.now,
    ...extra,
  });
}

test("manager: signals are counted while fresh; when the source stops answering they stay visible but stale and uncounted", async () => {
  const clock = { now: 1_000_000 };
  let down: Error | null = null;
  const conn: ManagedConnection = {
    async call(tool) {
      if (down) throw down;
      return tool === MY_WORK_ITEMS ? [{ id: 4, title: "Task", state: "Active" }] : null;
    },
    async close() {},
  };
  const manager = managerFor(conn, clock);
  await manager.start();
  await manager.refresh();
  let board = manager.board();
  assert.equal(board.connectors[0].state, "connected");
  assert.equal(actionableSignals(board.signals).length, 1);

  down = new McpError("permission-denied", "401 Unauthorized");
  clock.now += 10 * 60_000;
  await manager.refresh();
  board = manager.board();
  assert.equal(board.connectors[0].state, "permission-denied");
  assert.equal(board.signals.length, 1, "the last good signal is kept");
  assert.equal(board.signals[0].stale, true);
  assert.equal(actionableSignals(board.signals).length, 0, "stale is never counted as work waiting");
  await manager.stop();
});

test("manager: a quiet connector that has not been checked for a while shows as stale, not connected", async () => {
  const clock = { now: 1_000_000 };
  const manager = managerFor(fakeConnection({ [MY_WORK_ITEMS]: [] }), clock);
  await manager.start();
  await manager.refresh();
  assert.equal(manager.board().connectors[0].state, "connected");
  clock.now += 10 * 60_000;
  assert.equal(manager.board().connectors[0].state, "stale");
  await manager.stop();
});

test("manager: dismissing hides a signal until it changes; toggling off clears it and is remembered", async () => {
  const clock = { now: 1_000_000 };
  let state = "Active";
  const saved: { dismissed: Record<string, string>; enabled: Record<string, boolean> } = { dismissed: {}, enabled: {} };
  const conn: ManagedConnection = {
    async call() { return [{ id: 5, title: "Task", state, changed: `2026-12-01T00:00:0${state === "Active" ? 0 : 1}Z` }]; },
    async close() {},
  };
  const manager = managerFor(conn, clock, {
    saveDismissed: (dismissed) => { saved.dismissed = { ...dismissed }; },
    saveEnabled: (id, enabled) => { saved.enabled[id] = enabled; },
  });
  await manager.start();
  await manager.refresh();
  const key = manager.board().signals[0].key;
  assert.equal(await manager.dismiss(key), true);
  assert.equal(manager.board().signals.length, 0);
  assert.equal(manager.board().dismissed, 1);
  assert.deepEqual(Object.keys(saved.dismissed), [key]);
  state = "Resolving";
  await manager.refresh();
  assert.equal(manager.board().signals.length, 1, "a changed item comes back");
  assert.equal(await manager.setEnabled("ado", false), true);
  assert.equal(manager.board().signals.length, 0);
  assert.equal(manager.board().connectors[0].state, "disabled");
  assert.equal(saved.enabled.ado, false);
  assert.equal(await manager.setEnabled("missing", true), false);
  await manager.stop();
});

test("manager: a connector switched off in the interface stays off after a restart", async () => {
  const clock = { now: 1_000_000 };
  const conn = fakeConnection({ [MY_WORK_ITEMS]: [] });
  const manager = managerFor(conn, clock, { loadEnabled: () => ({ ado: false }) });
  await manager.start();
  assert.equal(manager.board().connectors[0].state, "disabled");
  assert.deepEqual(conn.calls, []);
  await manager.stop();
});

async function realServer() {
  const mcp = new McpServer({ name: "fake-ado", version: "1.0.0" });
  const invoked: string[] = [];
  mcp.tool("wit_my_work_items", { project: z.string() }, async ({ project }) => {
    invoked.push("wit_my_work_items");
    return { content: [{ type: "text" as const, text: JSON.stringify({ workItems: [{ id: 11, fields: { "System.Title": `Item in ${project}`, "System.State": "Active" } }] }) }] };
  });
  mcp.tool("wit_update_work_item", { id: z.number() }, async () => {
    invoked.push("wit_update_work_item");
    return { content: [{ type: "text" as const, text: "updated" }] };
  });
  mcp.tool("always_fails", {}, async () => ({ isError: true, content: [{ type: "text" as const, text: "403 Forbidden: Bearer abcdefghijklmnop123" }] }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  return { clientSide, invoked };
}

test("a real MCP connection polls the adapter and refuses any tool outside the read-only allowlist", async () => {
  const { clientSide, invoked } = await realServer();
  const connection = new McpConnection(config(), ["wit_my_work_items", "always_fails"], () => clientSide);
  const result = await azureDevOps.poll(connection, { project: "Shop", organization: "contoso" }, { connectorId: "ado", now: Date.now() });
  assert.equal(result.signals[0].title, "Item in Shop");
  await assert.rejects(connection.call("wit_update_work_item", { id: 1 }), (error: unknown) => error instanceof McpError && error.code === "blocked");
  assert.deepEqual(invoked, ["wit_my_work_items"], "the blocked tool never reached the server");
  await assert.rejects(connection.call("always_fails"), (error: unknown) => {
    assert.ok(error instanceof McpError);
    assert.equal(error.code, "permission-denied");
    assert.ok(!error.message.includes("abcdefghijklmnop"));
    return true;
  });
  await connection.close();
});

test("config allowTools can only narrow what an adapter may call", async () => {
  const clock = { now: 1_000_000 };
  let allowed: string[] = [];
  const manager = managerFor(fakeConnection({}), clock, { connect: (_config, allow) => { allowed = allow; return fakeConnection({ [MY_WORK_ITEMS]: [] }); } }, config({ allowTools: [MY_WORK_ITEMS, "wit_update_work_item"] }));
  await manager.start();
  await manager.refresh();
  assert.deepEqual(allowed, [MY_WORK_ITEMS]);
  await manager.stop();
});

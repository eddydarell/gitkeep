import assert from "node:assert/strict";
import test from "node:test";
import { HarnessRegistry, matchVillageDirectory } from "../server/harness/registry.js";
import { reconcileUniversal } from "../server/opencode.js";
import type { Harness, HarnessSession } from "../server/harness/types.js";
import { realmName, universalAgents } from "../src/universal.js";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import type { Agent, Village } from "../src/types.js";

const villages: Village[] = [
  { id: "v1", name: "One", path: "/one", branch: "main", remote: null, dirty: false },
  { id: "v2", name: "Two", path: "/two", branch: "main", remote: null, dirty: false },
];
const agent = (id: string, villageId?: string, state: Agent["state"] = "working"): Agent => ({
  id, sessionId: id, name: id, role: "Coder", kind: "agent", state, villageId, color: "#fff",
});

test("universal view includes active agents across realms and labels unknowns", () => {
  const list = universalAgents([agent("a", "v1"), agent("b", "v2", "idle"), agent("c"), agent("done", "v1", "complete"), { ...agent("npc"), kind: "villager" }], villages, "v1");
  assert.deepEqual(list.map(({ id, realmName: name, foreign }) => [id, name, foreign]), [["a", "One", false], ["b", "Two", true], ["c", "Unknown realm", true]]);
  assert.equal(assetForAgent(list[0]), "/models/black-smith-base.glb");
  assert.equal(assetForAgent(list[1], () => 0.3), "/models/tourist.glb");
  assert.equal(assetForAgent(list[2], () => 0.8), "/models/teenager.glb");
  const moved = universalAgents([agent("a", "v1"), agent("b", "v2")], villages, "v2");
  assert.equal(assetForAgent(moved[0], () => 0.6), "/models/jogger.glb");
  assert.equal(assetForAgent(moved[1]), "/models/black-smith-base.glb");
  assert.equal(realmName(villages, "deleted"), "Unknown realm");
});

test("universal view keeps a completed parent while a subagent is active", () => {
  const parent = { ...agent("parent", "v1", "complete") };
  const child = { ...agent("child", "v1"), parentSessionId: parent.sessionId };
  assert.deepEqual(universalAgents([parent, child], villages, "v1").map(({ id }) => id), ["parent", "child"]);
});

test("OpenCode reconciliation discovers paginated sessions and matches their own directories", async () => {
  const calls: Array<string | undefined> = [];
  const source = {
    session: {
      list: async ({ cursor }: { cursor?: string }) => {
        calls.push(cursor);
        return cursor
          ? { data: [{ id: "unknown", location: { directory: "/other" } }], cursor: {} }
          : { data: [{ id: "known", location: { directory: "/one/src" } }], cursor: { next: "next" } };
      },
      active: async () => ({ known: { type: "running" }, unknown: { type: "running" } }),
    },
    permission: { request: { list: async () => ({ data: [] }) } },
  };
  const directories = [{ villageId: "v1", path: "/one", branch: "main" }];
  const result = await reconcileUniversal([], (directory) => matchVillageDirectory(directory, directories), source as never);
  assert.deepEqual(calls, [undefined, "next"]);
  assert.deepEqual(result.map((item) => [item.sessionId, item.villageId, item.state]), [["known", "v1", "working"], ["unknown", undefined, "working"]]);
});

test("enabled harness discovers unregistered sessions only when requested", async () => {
  const sessions: HarnessSession[] = [
    { harness: "codex", sessionId: "known", cwd: "/one/work", state: "working", lastActivityAt: 1 },
    { harness: "codex", sessionId: "unknown", cwd: "/elsewhere", state: "idle", lastActivityAt: 1 },
  ];
  const harness: Harness = {
    id: "codex", label: "Codex", capabilities: { permissions: false, dispatch: false },
    detect: async () => ({ found: true, detail: "available" }), poll: async () => [], sessions: () => sessions,
  };
  const registry = new HarnessRegistry([harness]);
  await registry.pollOnce();
  const directories = [{ villageId: "v1", path: "/one", branch: "main" }];
  assert.deepEqual(registry.agents(directories).map((item) => item.sessionId), ["known"]);
  const all = registry.agents(directories, Date.now(), true);
  assert.deepEqual(all.map((item) => [item.sessionId, item.villageId]), [["known", "v1"], ["unknown", undefined]]);
});

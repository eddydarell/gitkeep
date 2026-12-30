import assert from "node:assert/strict";
import test from "node:test";
import { HarnessRegistry, matchVillageDirectory } from "../server/harness/registry.js";
import { reconcileUniversal, reconcileVillage } from "../server/opencode.js";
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

test("OpenCode pending question forms are attached to the waiting agent", async () => {
  const formLocations: string[] = [];
  const permissionLocations: string[] = [];
  const source = {
    session: {
      list: async () => ({ data: [{ id: "session-1", location: { directory: "/one" } }, { id: "session-2", location: { directory: "/two" } }], cursor: {} }),
      active: async () => ({ "session-1": { type: "running" }, "session-2": { type: "running" } }),
    },
    permission: { request: { list: async ({ location }: { location: { directory: string } }) => {
      permissionLocations.push(location.directory);
      return { data: location.directory === "/two" ? [{ id: "permission-2", sessionID: "session-2", action: "edit", resources: ["file.ts"] }] : [] };
    } } },
    form: { list: async ({ location }: { location: { directory: string } }) => {
      formLocations.push(location.directory);
      return { data: location.directory === "/one" ? [{
      id: "form-1",
      sessionID: "session-1",
      title: "May I update the deployment?",
      fields: [{ key: "decision", type: "string", title: "Choose", options: [{ value: "yes", label: "Approve" }, { value: "no", label: "Reject" }] }],
      }] : [] };
    } },
  };
  const result = await reconcileUniversal([], () => ({ villageId: "v1" }), source as never);
  assert.deepEqual(formLocations.sort(), ["/one", "/two"]);
  assert.deepEqual(permissionLocations.sort(), ["/one", "/two"]);
  assert.equal(result[0].state, "attention");
  assert.equal(result[0].question?.formId, "form-1");
  assert.equal(result[0].question?.title, "May I update the deployment?");
  assert.deepEqual(result[0].question?.fields.map(({ key, type, title, options }) => [key, type, title, options?.map(({ value, label }) => [value, label])]), [
    ["decision", "string", "Choose", [["yes", "Approve"], ["no", "Reject"]]],
  ]);
  assert.equal(result[1].state, "attention");
  assert.equal(result[1].permission?.requestId, "permission-2");
  formLocations.length = 0;
  permissionLocations.length = 0;
  await reconcileVillage(villages[0], "/one", "main", [], {
    ...source,
    session: { ...source.session, list: async () => ({ data: [{ id: "session-1", location: { directory: "/one" } }], cursor: {} }) },
  } as never);
  assert.deepEqual(formLocations, ["/one"]);
  assert.deepEqual(permissionLocations, ["/one"]);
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

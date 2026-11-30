import assert from "node:assert/strict";
import test from "node:test";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import type { Agent } from "../src/types.js";
import { AGENT_NAMES, assignAgentNames, pickAgentName } from "../server/names.js";

const session = (sessionId: string, name = `Agent ${sessionId.slice(0, 6)}`): Agent => ({
  id: `session-${sessionId}`, sessionId, name, role: "Coding agent", state: "idle", kind: "agent", color: "#fff",
});

test("agents get human names instead of the session-id prefix", () => {
  const agents = assignAgentNames([session("ses_dd37d9540ffe"), session("ses_dd9a1b2c3d4e")], []);
  agents.forEach((agent) => {
    assert.ok(!/ses_|^Agent/.test(agent.name), `${agent.name} should not be derived from the id`);
    assert.ok((AGENT_NAMES as readonly string[]).includes(agent.name));
  });
});

test("ids that share a prefix still get different names", () => {
  const ids = Array.from({ length: 30 }, (_, index) => `ses_dd${String(index).padStart(10, "0")}`);
  const names = assignAgentNames(ids.map((id) => session(id)), []).map((agent) => agent.name);
  assert.equal(new Set(names).size, names.length);
});

test("more agents than names are still unique, with numerals", () => {
  const ids = Array.from({ length: AGENT_NAMES.length + 5 }, (_, index) => `ses_${index}`);
  const names = assignAgentNames(ids.map((id) => session(id)), []).map((agent) => agent.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.some((name) => / II$/.test(name)));
});

test("an agent keeps its name when the list refreshes", () => {
  const first = assignAgentNames([session("ses_aaa"), session("ses_bbb")], []);
  const again = assignAgentNames([session("ses_ccc"), session("ses_bbb"), session("ses_aaa")], first);
  assert.equal(again.find((agent) => agent.sessionId === "ses_aaa")?.name, first[0].name);
  assert.equal(again.find((agent) => agent.sessionId === "ses_bbb")?.name, first[1].name);
  assert.equal(new Set(again.map((agent) => agent.name)).size, 3);
});

test("the same session always starts from the same name", () => {
  assert.equal(pickAgentName("ses_stable", new Set()), pickAgentName("ses_stable", new Set()));
});

test("a name never changes which model an agent is drawn with", () => {
  const plain = assetForAgent({ ...session("x"), name: "Agent" });
  AGENT_NAMES.forEach((name) => {
    assert.equal(assetForAgent({ ...session("x"), name }), plain, `${name} must not match a model keyword`);
  });
});

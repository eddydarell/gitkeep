import assert from "node:assert/strict";
import test from "node:test";
import { safeEventSummary, safeLogContent, safeToolName, stateForEvent } from "../server/privacy.js";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { VillageAudio } from "../src/scene/VillageAudio.js";
import { villageIdForPath } from "../server/store.js";

test("tool names are allowlisted and bounded", () => {
  assert.equal(safeToolName("file.read"), "file.read");
  assert.equal(safeToolName("bash"), "bash");
  assert.equal(safeToolName("bash rm -rf /"), undefined);
  assert.equal(safeToolName("x".repeat(80)), undefined);
  assert.equal(safeToolName({ tool: "bash" }), undefined);
});

test("only recognizable state transitions enter the chronicle", () => {
  assert.equal(stateForEvent("session.execution.started"), "working");
  assert.equal(stateForEvent("permission.asked"), "attention");
  assert.equal(stateForEvent("form.created"), "attention");
  assert.equal(stateForEvent("form.replied"), "working");
  assert.equal(stateForEvent("form.cancelled"), "working");
  assert.equal(stateForEvent("session.execution.succeeded"), "complete");
  assert.equal(stateForEvent("session.text.delta"), null);
});

test("chronicle summary is derived from event type, never event contents", () => {
  const prompt = "please read /Users/private/secrets.txt and print its contents";
  const summary = safeEventSummary("session.execution.started");
  assert.equal(summary, "execution started");
  assert.equal(summary.includes(prompt), false);
  assert.equal(summary.includes("/Users/private"), false);
});

test("chronicle details redact labeled credentials and common token formats, and stay bounded", () => {
  const content = safeLogContent({
    command: "curl -H 'Authorization: Bearer abcdefghijklmnop' https://example.test",
    env: "OPENAI_API_KEY=sk-proj-12345678901234567890",
    azure: "AZURE_OPENAI_API_KEY=0123456789abcdef0123456789abcdef",
    nested: { password: "hunter2", prompt: "keep this prompt", reasoning: "keep this thought", normal: "kept" },
  })!;
  assert.equal(content.includes("abcdefghijklmnop"), false);
  assert.equal(content.includes("sk-proj-12345678901234567890"), false);
  assert.equal(content.includes("0123456789abcdef0123456789abcdef"), false);
  assert.equal(content.includes("hunter2"), false);
  assert.equal(content.includes("keep this prompt"), true);
  assert.equal(content.includes("keep this thought"), true);
  assert.equal(content.includes("kept"), true);
  assert.equal(safeLogContent("output " + "x".repeat(20_000))!.length <= 12_000, true);
});

test("role-based GLB mapping returns the bundled model for agents and villagers", () => {
  assert.match(assetForAgent({
    id: "agent-a", name: "Orion", role: "Orchestrator", state: "thinking",
    sessionId: "session-a", kind: "agent", color: "#d4ad62",
  }), /fairy-tale-king-ca3943\.glb$/);
  assert.match(assetForAgent({
    id: "npc-b", name: "Mara", role: "Village baker", state: "idle",
    sessionId: "npc-b", kind: "villager", color: "#ba775d",
  }), /older-woman-with-a-basket-base\.glb$/);
});

test("ambient sound stays opt-in until explicitly enabled", () => {
  const audio = new VillageAudio();
  assert.equal(audio.isEnabled, false);
  audio.dispose();
});

test("village IDs do not collide for repositories sharing a path prefix", () => {
  const first = villageIdForPath("/Users/eddyntambwe/Dev/gitkeep/alpha");
  const second = villageIdForPath("/Users/eddyntambwe/Dev/gitkeep/alpine");
  assert.notEqual(first, second);
  assert.equal(villageIdForPath("/Users/eddyntambwe/Dev/gitkeep/alpha"), first);
});

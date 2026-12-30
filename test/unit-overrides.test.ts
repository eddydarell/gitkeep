import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { UNIT_CATALOG, UNIT_SLOTS, catalogEntry } from "../src/scene/unitCatalog.js";
import { parseOverrides, resolveModel, serializeOverrides, validateOverrides } from "../src/scene/unitOverrides.js";
import type { Agent } from "../src/types.js";

const agent = (partial: Record<string, unknown>) => ({ id: "a", name: "A", role: "", kind: "agent", ...partial }) as unknown as Agent;
const publicFile = (file: string) => new URL(`../public${file}`, import.meta.url);

test("every catalog entry is bundled in public/models", () => {
  for (const entry of UNIT_CATALOG) assert.ok(existsSync(publicFile(entry.file)), entry.file);
});

test("catalog ids are unique and slot defaults are humanoid", () => {
  assert.equal(new Set(UNIT_CATALOG.map((entry) => entry.id)).size, UNIT_CATALOG.length);
  for (const slot of UNIT_SLOTS) assert.equal(catalogEntry(slot.defaultModel)?.category, "humanoid", slot.id);
});

test("humanoids ship the Idle, Walk and Run clips", () => {
  for (const entry of UNIT_CATALOG.filter((item) => item.category === "humanoid")) {
    const file = readFileSync(publicFile(entry.file));
    const json = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));
    const names = (json.animations ?? []).map((clip: { name: string }) => clip.name.toLowerCase());
    for (const clip of ["idle", "walk", "run"]) assert.ok(names.includes(clip), `${entry.id} lacks ${clip}`);
  }
});

test("validation ignores unknown slots, unknown models and non-humanoids", () => {
  assert.deepEqual(
    validateOverrides({ "agent.code": "king", "nope.slot": "king", "agent.mage": "nonexistent", "agent.ranger": "dragon", "agent.docs": 5 }),
    { "agent.code": "king" },
  );
  assert.deepEqual(validateOverrides(null), {});
});

test("overrides round trip and bad or wrong-version JSON is ignored", () => {
  const value = { "villager.bard": "priest" };
  assert.deepEqual(parseOverrides(serializeOverrides(value)), value);
  assert.deepEqual(parseOverrides("{bad"), {});
  assert.deepEqual(parseOverrides(JSON.stringify({ version: 99, overrides: value })), {});
  assert.deepEqual(parseOverrides(null), {});
});

test("resolveModel uses a valid override and otherwise the default", () => {
  assert.equal(resolveModel("agent.code", {}), "/models/black-smith-base.glb");
  assert.equal(resolveModel("agent.code", { "agent.code": "king" }), "/models/fairy-tale-king-ca3943.glb");
  assert.equal(resolveModel("agent.code", { "agent.code": "dragon" }), "/models/black-smith-base.glb");
});

test("assetForAgent keeps the built-in mapping without overrides", () => {
  assert.equal(assetForAgent(agent({ role: "Orchestrator" })), "/models/fairy-tale-king-ca3943.glb");
  assert.equal(assetForAgent(agent({ role: "x", parentSessionId: "p" })), "/models/gnome-mage-base.glb");
  assert.equal(assetForAgent(agent({ kind: "villager", role: "Baker" })), "/models/older-woman-with-a-basket-base.glb");
  assert.equal(assetForAgent(agent({ kind: "villager", name: "Chronos", role: "Timekeeper elder" })), "/models/starkeeper-6c3760.glb");
  assert.equal(assetForAgent(agent({ kind: "villager", role: "?" })), "/models/farmer-base.glb");
});

test("foreign agents randomly choose one of four models and keep it through updates", () => {
  const expected = ["time-traveler", "tourist", "jogger", "teenager"];
  for (const [index, model] of expected.entries()) {
    const visitor = agent({ foreign: true });
    const file = assetForAgent(visitor, () => (index + 0.5) / expected.length);
    assert.equal(file, `/models/${model}.glb`);
    visitor.role = "Plan";
    assert.equal(assetForAgent(visitor, () => 0), file);
    visitor.foreign = false;
    assert.equal(assetForAgent(visitor), "/models/strategist-base.glb");
    visitor.foreign = true;
    assert.equal(assetForAgent(visitor, () => 0), file);
  }
  const newSpawn = agent({ foreign: true });
  assert.equal(assetForAgent(newSpawn, () => 0.99), "/models/teenager.glb");
  assert.equal(assetForAgent(agent({ kind: "villager", role: "Baker", foreign: true })), "/models/older-woman-with-a-basket-base.glb");
});

test("Build, Plan and other named agents each get their own model", () => {
  const build = assetForAgent(agent({ role: "build" }));
  const plan = assetForAgent(agent({ role: "Plan" }));
  const docsy = assetForAgent(agent({ role: "release-captain" }));
  const other = assetForAgent(agent({ role: "migration-bot" }));
  assert.equal(new Set([build, plan, docsy, other]).size, 4);
  assert.equal(assetForAgent(agent({ role: "release-captain" })), docsy, "a name keeps its model");
  assert.notEqual(assetForAgent(agent({ role: "Coding agent" })), build);
  for (const file of [build, plan, docsy, other]) assert.ok(existsSync(publicFile(file)));
});

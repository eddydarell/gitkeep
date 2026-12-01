import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { MUSIC_TRACKS } from "../src/scene/audio/Music.js";
import { shouldPlayDuringAttack } from "../src/scene/audio/threatPolicy.js";
import { speciesFor } from "../src/scene/species.js";
import { RAIN_HIDES, RAIN_ONLY } from "../src/scene/world/Ecology.js";
import { SPELLS, pickSpell, type SpellKind } from "../src/scene/world/spells.js";
import { showerGap, showerLength, strikeGap } from "../src/scene/world/Weather.js";
import type { Agent } from "../src/types.js";

const pet = (name: string, role: string): Agent => ({ id: name, sessionId: name, name, role, state: "idle", kind: "pet", color: "#fff" });
const person = (name: string, role: string): Agent => ({ id: name, sessionId: name, name, role, state: "idle", kind: "villager", color: "#fff" });
const publicFile = (path: string) => existsSync(new URL(`../public${path}`, import.meta.url));

test("the thunderstorm track replaces the normal music while it rains", () => {
  assert.deepEqual(MUSIC_TRACKS.storm, ["thunderstorm.mp3"]);
  assert.ok(publicFile("/audio/music/thunderstorm.mp3"));
  MUSIC_TRACKS.storm.forEach((track) => assert.ok(!MUSIC_TRACKS.peace.includes(track)));
});

test("the rain raiders, defenders and puddle creatures have models and species", () => {
  const cases: Array<[Agent, RegExp, string]> = [
    [pet("Thornback", "Thorn boar"), /thorn-boar/, "boar"],
    [pet("Old Root", "Root colossus"), /root-colossus/, "colossus"],
    [pet("Frog 1", "Frog"), /frog-base/, "frog"],
    [pet("Frog 2", "Giant frog"), /beelzebufo/, "giantfrog"],
    [pet("Duck 1", "Duck"), /duck-base/, "duck"],
    [pet("Cricket 1", "Cricket"), /meadow-grasshopper/, "cricket"],
    [person("Dryad hunter 1", "Dryad hunter"), /dryad-hunter/, "dryad"],
    [person("Elf mage 1", "Elf mage"), /elf-mage/, "elfmage"],
  ];
  cases.forEach(([agent, model, species]) => {
    const path = assetForAgent(agent);
    assert.match(path, model, agent.role);
    assert.ok(publicFile(path), `${path} is missing from public/models`);
    assert.equal(speciesFor(agent).key, species, agent.role);
  });
});

test("the old village soldiers and animals keep their models", () => {
  assert.match(assetForAgent(person("Guard", "Village soldier")), /broad-knight/);
  assert.match(assetForAgent(pet("Rat 1", "Rat")), /rat-base/);
  assert.match(assetForAgent(pet("Biscuit", "Farm dog")), /farm-dog/);
});

test("villagers and the cat, rats, pigeons and crows shelter from the rain; frogs, ducks and crickets do not", () => {
  (["cat", "rat", "pigeon", "crow", "chicken"] as const).forEach((kind) => assert.ok(RAIN_HIDES.has(kind), kind));
  (["frog", "duck", "cricket", "boar", "colossus"] as const).forEach((kind) => assert.ok(RAIN_ONLY.has(kind) && !RAIN_HIDES.has(kind), kind));
});

test("every spell type has its own sound and colour, and its recording exists", () => {
  const kinds = Object.keys(SPELLS) as SpellKind[];
  assert.equal(new Set(kinds.map((kind) => SPELLS[kind].color)).size, kinds.length);
  assert.equal(new Set(kinds.map((kind) => SPELLS[kind].cue)).size, kinds.length);
  ["spell_cast.mp3", "spell_cast_2.mp3", "lightning_spell_cast.mp3"].forEach((file) => assert.ok(publicFile(`/audio/sfx/${file}`), file));
  kinds.forEach((kind) => assert.equal(shouldPlayDuringAttack(SPELLS[kind].cue), true, kind));
});

test("mages favour frost against the boar and lightning against the colossus", () => {
  const tally = (target: "boar" | "colossus") => {
    const counts: Record<SpellKind, number> = { arcane: 0, frost: 0, lightning: 0 };
    let state = 7;
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x1_0000_0000;
    };
    for (let index = 0; index < 4000; index += 1) counts[pickSpell(random, target)] += 1;
    return counts;
  };
  const boar = tally("boar");
  const colossus = tally("colossus");
  assert.ok(boar.frost > boar.arcane && boar.frost > boar.lightning);
  assert.ok(colossus.lightning > colossus.arcane && colossus.lightning > colossus.frost);
  [boar, colossus].forEach((counts) => (Object.keys(counts) as SpellKind[]).forEach((kind) => assert.ok(counts[kind] > 0)));
});

test("showers and lightning are paced sensibly", () => {
  for (const roll of [0, 0.5, 0.999]) {
    const random = () => roll;
    assert.ok(showerGap(random) >= 360 && showerGap(random) <= 720);
    assert.ok(showerLength(random) >= 150 && showerLength(random) <= 250);
    assert.ok(strikeGap(random) >= 6 && strikeGap(random) <= 18);
  }
});

test("storm sound cues are heard during an attack", () => {
  (["boar", "colossus", "thunder"] as const).forEach((cue) => assert.equal(shouldPlayDuringAttack(cue), true, cue));
});

test("the puddles use the bundled water blob models", async () => {
  const { PUDDLE_MODELS } = await import("../src/scene/AssetRegistry.js");
  assert.equal(PUDDLE_MODELS.length, 2);
  PUDDLE_MODELS.forEach((path) => assert.ok(publicFile(path), `${path} is missing from public/models`));
});

test("the chapel bell tolls three times at dawn and dusk and rings six fast strikes for a raid", async () => {
  const { bellPlan } = await import("../src/scene/world/ChapelBell.js");
  assert.deepEqual(bellPlan("dawn"), { strikes: 3, gap: 1.8 });
  assert.deepEqual(bellPlan("dusk"), bellPlan("dawn"));
  assert.ok(bellPlan("raid").strikes > bellPlan("dawn").strikes && bellPlan("raid").gap < bellPlan("dawn").gap);
});

test("the bard and the grave marker have their own bundled models", async () => {
  const { GRAVE_MODEL } = await import("../src/scene/AssetRegistry.js");
  const bard: Agent = { id: "b", sessionId: "b", name: "Pip the Bard", role: "Bard", state: "idle", kind: "villager", color: "#fff" };
  assert.match(assetForAgent(bard), /bard\.glb/);
  assert.ok(publicFile(assetForAgent(bard)));
  assert.ok(publicFile(GRAVE_MODEL));
});

test("a thorn boar raid is a pack of two or three and defenders scale with it", async () => {
  const { boarPackSize } = await import("../src/scene/world/Ecology.js");
  const { groveRoster } = await import("../src/scene/world/Combat.js");
  const sizes = new Set([0, 0.25, 0.49, 0.5, 0.75, 0.999].map(boarPackSize));
  assert.deepEqual([...sizes].sort(), [2, 3]);
  assert.deepEqual(groveRoster("boar", 1), { hunters: 3, mages: 2 });
  assert.equal(groveRoster("boar", 2).hunters, 4);
  assert.deepEqual(groveRoster("boar", 3), { hunters: 5, mages: 3 });
  assert.deepEqual(groveRoster("boar", 9), { hunters: 5, mages: 3 });
  assert.deepEqual(groveRoster("colossus", 1), { hunters: 4, mages: 2 });
});

import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource, solidBoxTriangles } from "../src/scene/nav/extract.js";
import { speciesFor } from "../src/scene/species.js";
import { CYCLE_LENGTH, DAY_LENGTH, DayNight, NIGHT_LENGTH, TWILIGHT, clockLabel, daylightAt, phaseAt } from "../src/scene/world/DayNight.js";
import type { Agent } from "../src/types.js";
import { loadGlbAsObject, normalizeKit } from "./helpers/kit.js";

test("a full cycle is 25 minutes: 15 of day and 10 of night", () => {
  assert.equal(DAY_LENGTH, 15 * 60);
  assert.equal(NIGHT_LENGTH, 10 * 60);
  assert.equal(CYCLE_LENGTH, 25 * 60);
  assert.equal(phaseAt(0), "day");
  assert.equal(phaseAt(DAY_LENGTH - 1), "day");
  assert.equal(phaseAt(DAY_LENGTH), "night");
  assert.equal(phaseAt(CYCLE_LENGTH - 1), "night");
  assert.equal(phaseAt(CYCLE_LENGTH), "day");
});

test("daylight is bright by day, dark at night and fades through dusk and dawn without jumps", () => {
  assert.equal(daylightAt(DAY_LENGTH / 2), 1);
  assert.equal(daylightAt(DAY_LENGTH + NIGHT_LENGTH / 2), 0);
  assert.ok(Math.abs(daylightAt(DAY_LENGTH) - 0.5) < 0.01);
  assert.ok(Math.abs(daylightAt(0) - 0.5) < 0.01);
  let previous = daylightAt(0);
  for (let time = 0.5; time <= CYCLE_LENGTH; time += 0.5) {
    const value = daylightAt(time);
    assert.ok(Math.abs(value - previous) < 0.06, `daylight jumped at ${time}s (${previous} -> ${value})`);
    previous = value;
  }
  assert.ok(daylightAt(DAY_LENGTH - TWILIGHT) > 0.95);
  assert.ok(daylightAt(DAY_LENGTH + TWILIGHT) < 0.05);
});

test("the clock reports phase changes, wraps around and can be switched by hand", () => {
  const clock = new DayNight(DAY_LENGTH - 5);
  assert.equal(clock.phase, "day");
  assert.equal(clock.advance(2), null);
  assert.equal(clock.advance(4), "night");
  assert.equal(clock.advance(NIGHT_LENGTH), "day");
  assert.ok(clock.time < CYCLE_LENGTH);
  assert.equal(clock.toggle(), "night");
  assert.equal(clock.phase, "night");
  assert.equal(clock.set("night"), false);
  assert.equal(clock.set("day"), true);
  assert.equal(clock.phase, "day");
  assert.equal(clock.toggle(), "night");
});

test("the dog, owls and Santa get their own species and models", () => {
  const pet = (name: string, role: string): Agent => ({ id: name, sessionId: name, name, role, state: "idle", kind: "pet", color: "#fff" });
  assert.equal(speciesFor(pet("Biscuit", "Farm dog")).key, "dog");
  assert.equal(speciesFor(pet("Owl 1", "Owl")).key, "owl");
  assert.equal(speciesFor(pet("Owl 2", "Snowy owl")).key, "owl");
  assert.equal(speciesFor(pet("Santa Claus", "Father Christmas")).key, "santa");
  assert.match(assetForAgent(pet("Biscuit", "Farm dog")), /farm-dog/);
  assert.match(assetForAgent(pet("Owl 1", "Owl")), /owl-base/);
  assert.match(assetForAgent(pet("Owl 2", "Snowy owl")), /snowy-owl/);
  assert.match(assetForAgent(pet("Santa Claus", "Father Christmas")), /santa-base/);
  assert.equal(speciesFor(pet("Marmalade", "Cat")).key, "cat");
  assert.equal(speciesFor(pet("Vixen", "Red fox")).key, "fox");
});

test("seasonal props block movement while out and free the ground when removed", () => {
  const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
  const grid = NavGrid.build(extractNavSource(kit));
  const spot = grid.randomCell(() => 0.37, 0.6)!;
  assert.ok(spot);
  const before = grid.cellsFor(0.3).length;
  assert.equal(grid.isWalkable(spot.x, spot.z, 0.3), true);
  const ground = grid.groundAt(spot.x, spot.z, 0);
  grid.reblock(solidBoxTriangles(spot.x, spot.z, 1, 1, ground, ground + 1.5));
  assert.equal(grid.isWalkable(spot.x, spot.z, 0.3), false);
  assert.ok(grid.cellsFor(0.3).length < before);
  grid.reblock(null);
  assert.equal(grid.isWalkable(spot.x, spot.z, 0.3), true);
  assert.equal(grid.cellsFor(0.3).length, before);
});

test("the village has oak trees near the centre that the Christmas tree can replace", () => {
  const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
  const oaks: THREE.Object3D[] = [];
  kit.traverse((object) => { if (/^tree-oak([._]\d+)?$/.test(object.name)) oaks.push(object); });
  assert.ok(oaks.length >= 1);
  const nearest = Math.min(...oaks.map((oak) => {
    const centre = new THREE.Box3().setFromObject(oak).getCenter(new THREE.Vector3());
    return Math.hypot(centre.x, centre.z);
  }));
  assert.ok(nearest < 20);
});

test("clockLabel maps the cycle onto a 24h in-game clock", () => {
  assert.equal(clockLabel(0).label, "06:00");
  assert.equal(clockLabel(450).label, "12:00");
  assert.equal(clockLabel(900).label, "18:00");
  assert.equal(clockLabel(1200).label, "00:00");
  assert.equal(clockLabel(CYCLE_LENGTH - 0.01).label, "05:59");
  assert.equal(clockLabel(CYCLE_LENGTH).label, "06:00");
  assert.deepEqual(clockLabel(450), { hours: 12, minutes: 0, label: "12:00" });
});

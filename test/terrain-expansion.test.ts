import assert from "node:assert/strict";
import test from "node:test";
import { buildingCount, landFallback, needsLand, UNLOCKS } from "../src/progression.js";
import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { NO_EXPANSION, planExpansion, TerrainExpansion } from "../src/scene/world/TerrainExpansion.js";
import { loadGlbAsObject, normalizeKit } from "./helpers/kit.js";

const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
const source = extractNavSource(kit);
const plan = planExpansion(kit, NavGrid.build(source), buildingCount());

test("every building is a land-needing unlock with a banner and flower fallback", () => {
  const buildings = UNLOCKS.filter((unlock) => unlock.kind === "building");
  assert.ok(buildings.length > 0);
  assert.equal(buildings.length, buildingCount());
  for (const unlock of buildings) {
    assert.ok(needsLand(unlock));
    const fallback = landFallback(unlock);
    assert.ok(fallback.every((piece) => piece.kind === "decoration"));
    assert.ok(fallback.some((piece) => piece.params.procedural === "banner"));
  }
  assert.ok(UNLOCKS.filter((unlock) => unlock.kind !== "building").every((unlock) => !needsLand(unlock)));
});

test("the plan finds a plot for each building, well apart from each other and from the old land", () => {
  assert.equal(plan.plots.length, buildingCount());
  assert.ok(plan.reserve);
  const base = NavGrid.build(source);
  for (const plot of plan.plots) {
    assert.ok(Number.isNaN(base.groundAt(plot.anchor.x, plot.anchor.z, NaN)), "plot lies beyond the existing land");
    assert.equal(plot.holder.visible, false);
  }
  for (let a = 0; a < plan.plots.length; a += 1) {
    for (let b = a + 1; b < plan.plots.length; b += 1) {
      assert.ok(Math.hypot(plan.plots[a].anchor.x - plan.plots[b].anchor.x, plan.plots[a].anchor.z - plan.plots[b].anchor.z) >= 11);
    }
  }
});

test("claiming a plot grows the walkable map and connects to the village; releasing shrinks it back", () => {
  const nav = NavGrid.build(source, { reserve: plan.reserve! });
  const before = nav.cellsFor(0.35).length;
  const terrain = new TerrainExpansion(nav, plan);
  const plot = terrain.claim("cottage-guest")!;
  assert.ok(plot);
  assert.equal(terrain.claim("cottage-guest"), plot, "claiming twice returns the same plot");
  assert.ok(nav.cellsFor(0.35).length > before + 300);
  assert.ok(nav.isWalkable(plot.anchor.x, plot.anchor.z, 0.6));
  assert.ok(nav.inRegion(plot.anchor.x, plot.anchor.z, 0.4), "new land is reachable from the village");
  terrain.release("cottage-guest");
  assert.equal(nav.cellsFor(0.35).length, before);
  assert.equal(nav.isWalkable(plot.anchor.x, plot.anchor.z, 0.2), false);
});

test("when every plot is taken, or there is no terrain to copy, no land is handed out", () => {
  const nav = NavGrid.build(source, { reserve: plan.reserve! });
  const terrain = new TerrainExpansion(nav, plan);
  for (let index = 0; index < plan.plots.length; index += 1) assert.ok(terrain.claim(`b${index}`));
  assert.equal(terrain.claim("one-too-many"), null);
  assert.equal(new TerrainExpansion(nav, NO_EXPANSION).claim("x"), null);
  assert.deepEqual(planExpansion(null, nav, 3), NO_EXPANSION);
});

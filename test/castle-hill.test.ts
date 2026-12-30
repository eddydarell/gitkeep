import assert from "node:assert/strict";
import test from "node:test";
import { buildingCount } from "../src/progression.js";
import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { planCastleHill } from "../src/scene/world/CastleHill.js";
import { planExpansion } from "../src/scene/world/TerrainExpansion.js";
import { loadGlbAsObject, normalizeKit } from "./helpers/kit.js";

const combine = (a: Float32Array, b: Float32Array) => {
  const output = new Float32Array(a.length + b.length);
  output.set(a);
  output.set(b, a.length);
  return output;
};

test("castle prototype reserves a spacious site and a connected road without taking unlock plots", () => {
  const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
  const source = extractNavSource(kit);
  const existing = NavGrid.build(source);
  const oldCells = existing.cellsFor(0.45).length;
  const unlocks = planExpansion(kit, existing, buildingCount()).plots;
  const plan = planCastleHill(source, existing, unlocks);
  assert.ok(plan, "a connected site exists next to the current village");
  assert.equal(plan.site.maxX - plan.site.minX, 36);
  assert.equal(plan.site.maxZ - plan.site.minZ, 36);
  assert.equal(plan.road.maxZ - plan.road.minZ, 4);
  assert.ok(plan.castle.x - 6 >= plan.site.minX + 2);
  assert.ok(plan.castle.x + 6 <= plan.site.maxX - 2);
  for (const { anchor: point, triangles } of unlocks) {
    for (const rect of [plan.site, plan.road]) {
      assert.ok(point.x < rect.minX - 6 || point.x > rect.maxX + 6 || point.z < rect.minZ - 6 || point.z > rect.maxZ + 6, "unlock plot stays clear");
      const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
      for (let index = 0; index < triangles.length; index += 3) {
        bounds.minX = Math.min(bounds.minX, triangles[index]);
        bounds.maxX = Math.max(bounds.maxX, triangles[index]);
        bounds.minZ = Math.min(bounds.minZ, triangles[index + 2]);
        bounds.maxZ = Math.max(bounds.maxZ, triangles[index + 2]);
      }
      assert.ok(bounds.maxX < rect.minX || bounds.minX > rect.maxX || bounds.maxZ < rect.minZ || bounds.minZ > rect.maxZ, "unlock terrain does not overlap");
      assert.ok(bounds.minX >= plan.reserve.minX && bounds.maxX <= plan.reserve.maxX && bounds.minZ >= plan.reserve.minZ && bounds.maxZ <= plan.reserve.maxZ, "the grid reserve still covers the unlock terrain");
    }
  }
  const preview = NavGrid.build({
    ...source, ground: combine(source.ground, plan.ground), obstacles: combine(source.obstacles, plan.blockers),
  }, { reserve: plan.reserve });
  const center = preview.nearestWalkable(0, 0, 0.45, 14, true)!;
  assert.ok(preview.findPath(center, plan.courtyard, { radius: 0.45 }));
  assert.ok(preview.findPath(plan.courtyard, center, { radius: 0.45 }));
  assert.equal(preview.isWalkable(plan.castle.x, plan.castle.z, 0.45), false, "castle footprint is solid");
  assert.ok(preview.cellsFor(0.45).length > oldCells + 10000);
  assert.equal(existing.cellsFor(0.45).length, oldCells, "planning never changes the live grid");
  const protectedLand = { anchor: { x: -100, z: -100 }, triangles: Float32Array.from([0, 0, -100, 100, 0, -100, 100, 0, 100]) };
  assert.equal(planCastleHill(source, existing, [protectedLand]), null, "overlapping reserved terrain rejects every candidate even when its anchor is distant");
});

test("castle planning fails safely without walkable terrain", () => {
  const source = { ground: new Float32Array(), paths: new Float32Array(), obstacles: new Float32Array(), water: new Float32Array() };
  assert.equal(planCastleHill(source, NavGrid.build(source), []), null);
});

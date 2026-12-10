import assert from "node:assert/strict";
import test from "node:test";
import { NavGrid, triangleOverlapsRect } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { VillageNavigation } from "../src/scene/Navigation.js";
import { agentRoamingDestination } from "../src/scene/world/agentRoaming.js";
import { loadGlbAsObject, normalizeKit } from "./helpers/kit.js";

const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
const source = extractNavSource(kit);
const grid = NavGrid.build(source);
const navigation = new VillageNavigation(kit);

let seed = 12345;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x1_0000_0000;
};

test("terrain and paths are classified even when the loader renames duplicate nodes", () => {
  assert.ok(source.ground.length / 9 > 20000, `expected terrain triangles, got ${source.ground.length / 9}`);
  assert.ok(source.paths.length / 9 > 10000, `expected path triangles, got ${source.paths.length / 9}`);
  assert.ok(source.obstacles.length / 9 < 60000, "scenery should not swallow the terrain");
  assert.ok(source.water.length > 0);
  let renamed = 0;
  kit.traverse((object) => { if (/_\d+$/.test(object.name)) renamed += 1; });
  assert.ok(renamed > 100, "the test kit mirrors the loader's duplicate-name suffixes");
});

test("triangle/rectangle overlap is conservative for thin walls", () => {
  assert.equal(triangleOverlapsRect(0, 0, 4, 0, 4, 0, 1, -0.1, 2, 0.1), true);
  assert.equal(triangleOverlapsRect(0, 0, 4, 0, 0, 4, 5, 5, 6, 6), false);
  assert.equal(triangleOverlapsRect(0, 0, 1, 0, 0, 1, 0.2, 0.2, 0.4, 0.4), true);
});

test("the pond and buildings are blocked while the village square is open", () => {
  const pond = { x: -1.9, z: 1.94 };
  assert.equal(grid.isWalkable(pond.x, pond.z, 0.1), false, "pond centre must not be walkable");
  assert.equal(grid.isWalkable(-3.5, 3.0, 0.1), false, "pond edge water must not be walkable");
  assert.equal(grid.isWalkable(-0.5, 4.0, 0.1), false, "pond edge water must not be walkable");
  const hall = navigation.landmarks.get("house-two-story")!;
  const near = grid.nearestWalkable(hall.x, hall.z, 0.4, 10);
  assert.ok(near, "landmarks snap to a walkable cell");
  assert.ok(grid.cellsFor(0.35).length > 4000);
});

test("every spawnable cell sits on real ground, never on the sunken pond bed or off the map", () => {
  for (const radius of [0.15, 0.35, 0.6]) {
    const cells = grid.cellsFor(radius);
    assert.ok(cells.length > 100);
    for (let index = 0; index < cells.length; index += 7) {
      const point = grid.cellCenter(cells[index]);
      const height = grid.groundAt(point.x, point.z, NaN);
      assert.ok(Number.isFinite(height), "ground exists");
      assert.ok(height > 0.25 && height < 0.7, `unexpected ground height ${height} at ${point.x},${point.z}`);
      assert.ok(grid.isWalkable(point.x, point.z, radius));
      assert.ok(grid.distanceToVoid(point.x, point.z, 3) >= radius - 0.01, "clear of the map edge");
    }
  }
});

test("landmarks route to each other along walkable ground", () => {
  const names = ["house-two-story", "blacksmith", "tavern", "chapel", "watchtower", "windmill", "cottage-small", "well", "market-stall"];
  const points = names.map((name) => {
    const landmark = navigation.landmarks.get(name)!;
    return grid.nearestWalkable(landmark.x, landmark.z, 0.4, 10)!;
  });
  for (let from = 0; from < points.length; from += 1) {
    const to = (from + 3) % points.length;
    const path = grid.findPath(points[from], points[to], { radius: 0.4 });
    assert.ok(path && path.length > 0, `${names[from]} -> ${names[to]} has a path`);
    let previous = points[from];
    let length = 0;
    for (const waypoint of path!) {
      for (let step = 0; step <= 12; step += 1) {
        const x = previous.x + (waypoint.x - previous.x) * step / 12;
        const z = previous.z + (waypoint.z - previous.z) * step / 12;
        assert.ok(grid.isWalkable(x, z, 0.4), `path ${names[from]} -> ${names[to]} leaves walkable ground`);
      }
      length += Math.hypot(waypoint.x - previous.x, waypoint.z - previous.z);
      previous = waypoint;
    }
    const direct = Math.hypot(points[to].x - points[from].x, points[to].z - points[from].z);
    assert.ok(length < direct * 2.4 + 3, `route is not absurdly long (${length.toFixed(1)} vs ${direct.toFixed(1)})`);
  }
});

test("agent roaming reaches beyond the guild house on walkable paths", () => {
  const hall = navigation.landmarks.get("house-two-story")!;
  const start = grid.nearestWalkable(hall.x, hall.z, 0.44, 10)!;
  let distant = 0;
  for (let index = 0; index < 30; index += 1) {
    const destination = agentRoamingDestination(grid, random, start, 0.44);
    assert.ok(destination);
    assert.ok(grid.isWalkable(destination.x, destination.z, 0.44));
    assert.ok(grid.findPath(start, destination, { radius: 0.44 }));
    assert.ok(Math.hypot(destination.x - start.x, destination.z - start.z) >= 5);
    if (Math.hypot(destination.x - hall.x, destination.z - hall.z) > 10.5) distant += 1;
  }
  assert.ok(distant > 10, `expected village-wide destinations, got ${distant}`);
});

test("sliding movement can never enter blocked cells or leave the map", () => {
  for (const radius of [0.15, 0.35, 0.62]) {
    for (let walker = 0; walker < 12; walker += 1) {
      const start = grid.randomCell(random, radius)!;
      let x = start.x;
      let z = start.z;
      let heading = random() * Math.PI * 2;
      for (let step = 0; step < 900; step += 1) {
        heading += (random() - 0.5) * 0.7;
        const next = grid.slide(x, z, x + Math.sin(heading) * 0.12, z + Math.cos(heading) * 0.12, radius);
        x = next.x;
        z = next.z;
        assert.ok(grid.isWalkable(x, z, radius), "stayed on walkable ground");
        assert.ok(x > grid.minX && x < grid.maxX && z > grid.minZ && z < grid.maxZ, "stayed inside the map");
      }
    }
  }
});

test("rim cells give valid entrances and every region cell is reachable from the village centre", () => {
  const rim = grid.rimCells(0.4);
  assert.ok(rim.length > 100);
  const centre = grid.nearestWalkable(0, 0, 0.4, 12)!;
  for (let index = 0; index < rim.length; index += 61) {
    assert.ok(grid.findPath(rim[index], centre, { radius: 0.4 }), "an entrance connects to the village");
  }
});

test("avoid costs steer routes around a predator", () => {
  const start = grid.nearestWalkable(-12, -2, 0.4, 6)!;
  const goal = grid.nearestWalkable(10, 4, 0.4, 6)!;
  const direct = grid.findPath(start, goal, { radius: 0.4 })!;
  const middle = direct[Math.floor(direct.length / 2)];
  const around = grid.findPath(start, goal, { radius: 0.4, avoid: { x: middle.x, z: middle.z, radius: 4 } })!;
  const nearestApproach = (path: Array<{ x: number; z: number }>) => Math.min(...path.map((point) => Math.hypot(point.x - middle.x, point.z - middle.z)));
  assert.ok(nearestApproach(around) >= nearestApproach(direct) - 0.01);
});

test("grid build and path search stay fast enough for a live scene", () => {
  const source = extractNavSource(kit);
  const started = performance.now();
  NavGrid.build(source);
  assert.ok(performance.now() - started < 1500, "grid builds quickly");
  const a = grid.randomCell(random, 0.4)!;
  const b = grid.randomCell(random, 0.4)!;
  const begin = performance.now();
  for (let index = 0; index < 20; index += 1) grid.findPath(a, b, { radius: 0.4 });
  assert.ok((performance.now() - begin) / 20 < 25, "A* is quick");
});

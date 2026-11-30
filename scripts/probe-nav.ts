import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { loadGlbAsObject, normalizeKit } from "../test/helpers/kit.js";
import { VillageNavigation } from "../src/scene/Navigation.js";
import * as THREE from "three";
const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
const grid = NavGrid.build(extractNavSource(kit));
const nav = new VillageNavigation(kit);
console.log("landmarks", [...nav.landmarks].map(([k, v]) => `${k}:${v.x.toFixed(1)},${v.z.toFixed(1)}`).join(" "));
const names = ["house-two-story", "blacksmith", "tavern", "chapel", "watchtower", "windmill", "cottage-small", "well", "market-stall"];
for (const name of names) {
  const p = nav.landmarks.get(name)!;
  const w = grid.nearestWalkable(p.x, p.z, 0.4, 10);
  console.log(name, p.x.toFixed(1), p.z.toFixed(1), "->", w ? `${w.x.toFixed(1)},${w.z.toFixed(1)} d=${Math.hypot(w.x - p.x, w.z - p.z).toFixed(1)} ground=${grid.groundAt(w.x, w.z).toFixed(2)}` : "none");
}
const a = grid.nearestWalkable(nav.landmarks.get("house-two-story")!.x, nav.landmarks.get("house-two-story")!.z, 0.4)!;
const b = grid.nearestWalkable(nav.landmarks.get("windmill")!.x, nav.landmarks.get("windmill")!.z, 0.4)!;
let t = performance.now();
let path = null;
for (let i = 0; i < 20; i += 1) path = grid.findPath(a, b, { radius: 0.4 });
console.log("A* avg ms", ((performance.now() - t) / 20).toFixed(2), "waypoints", path?.length, "len", path?.reduce((s, p, i, arr) => s + (i ? Math.hypot(p.x - arr[i - 1].x, p.z - arr[i - 1].z) : Math.hypot(p.x - a.x, p.z - a.z)), 0).toFixed(1));
// every sample along the path must be walkable and above the pond bed
let bad = 0, minY = 9, maxY = -9;
let prev = a;
for (const p of path!) { for (let s = 0; s <= 20; s += 1) { const x = prev.x + (p.x - prev.x) * s / 20, z = prev.z + (p.z - prev.z) * s / 20; if (!grid.isWalkable(x, z, 0.4)) bad += 1; const y = grid.groundAt(x, z); minY = Math.min(minY, y); maxY = Math.max(maxY, y); } prev = p; }
console.log("bad samples", bad, "ground range", minY.toFixed(3), maxY.toFixed(3));
// pond
console.log("pond walkable?", grid.isWalkable(-2.1 * 0.88, 2.2 * 0.88, 0.1), "pond ground", grid.groundAt(-1.8, 1.9).toFixed(2));
// random sample of all cells: ground heights
let lo = 9, hi = -9; const cells = grid.cellsFor(0.15); for (const c of cells) { const p = grid.cellCenter(c); const y = grid.groundAt(p.x, p.z); lo = Math.min(lo, y); hi = Math.max(hi, y); }
console.log("walkable ground height range", lo.toFixed(3), hi.toFixed(3));
const rim = grid.rimCells(0.4); console.log("rim cells", rim.length);
// open areas for the dragon
for (const r of [1.0, 1.5, 2.0, 2.5]) console.log("cells with clearance", r, grid.cellsFor(r).length);
void THREE;

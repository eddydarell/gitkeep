import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { loadGlbAsObject, normalizeKit } from "../test/helpers/kit.js";

const t0 = performance.now();
const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
const t1 = performance.now();
const source = extractNavSource(kit);
const t2 = performance.now();
const grid = NavGrid.build(source);
const t3 = performance.now();
console.log(`load ${(t1 - t0).toFixed(0)}ms extract ${(t2 - t1).toFixed(0)}ms build ${(t3 - t2).toFixed(0)}ms tris g=${source.ground.length / 9} p=${source.paths.length / 9} o=${source.obstacles.length / 9} w=${source.water.length / 9}`);
console.log(`grid ${grid.width}x${grid.height} min ${grid.minX.toFixed(1)},${grid.minZ.toFixed(1)} max ${grid.maxX.toFixed(1)},${grid.maxZ.toFixed(1)}`);
console.log(grid.toAscii(Number(process.argv[2] ?? 2)));
console.log("cells big", grid.cellsFor(0.4).length, "small", grid.cellsFor(0.15).length);

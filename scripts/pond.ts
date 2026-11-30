import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { loadGlbAsObject, normalizeKit } from "../test/helpers/kit.js";
const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
const src = extractNavSource(kit);
const grid = NavGrid.build(src);
for (let z = -3; z <= 7; z += 0.5) { let line = z.toFixed(1).padStart(5) + " "; for (let x = -8; x <= 4; x += 0.5) line += grid.isWalkable(x, z, 0.05) ? "." : "#"; console.log(line); }
let minX = 9, maxX = -9, minZ = 9, maxZ = -9; for (let i = 0; i < src.water.length; i += 3) { minX = Math.min(minX, src.water[i]); maxX = Math.max(maxX, src.water[i]); minZ = Math.min(minZ, src.water[i + 2]); maxZ = Math.max(maxZ, src.water[i + 2]); }
console.log("water bbox", minX.toFixed(2), maxX.toFixed(2), minZ.toFixed(2), maxZ.toFixed(2));

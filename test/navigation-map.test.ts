import assert from "node:assert/strict";
import test from "node:test";
import { NavGrid } from "../src/scene/nav/NavGrid.js";
import { navigationMapSvg } from "../src/scene/nav/debugMap.js";
import { extractNavSource } from "../src/scene/nav/extract.js";
import { planExpansion } from "../src/scene/world/TerrainExpansion.js";
import { loadGlbAsObject, normalizeKit } from "./helpers/kit.js";

test("navigation map captures the real kit and escapes labels", () => {
  const kit = normalizeKit(loadGlbAsObject(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url)));
  const source = extractNavSource(kit);
  const plan = planExpansion(kit, NavGrid.build(source), 2);
  const grid = NavGrid.build(source, { reserve: plan.reserve! });
  const svg = navigationMapSvg(grid, source.water, {
    landmarks: [{ label: "hall <&>", point: { x: 0, z: 0 } }],
    plots: plan.plots.map((plot) => ({ label: `plot ${plot.index + 1}`, point: plot.anchor })),
    actors: [{ x: 1, z: 2 }],
    camera: { x: 4, z: 5 },
    bounds: { minX: grid.minX, minZ: grid.minZ, maxX: grid.maxX, maxZ: grid.maxZ },
  });
  assert.match(svg, /^<svg /);
  assert.match(svg, /<title>Village navigation diagnostic map<\/title>/);
  assert.match(svg, /hall &lt;&amp;&gt;/);
  assert.match(svg, /plot 1/);
  assert.match(svg, /fill="#5087a4" opacity="0.85" d="M/);
  assert.match(svg, /cx="1" cy="2" r="0.16"/);
  assert.match(svg, /stroke-dasharray=/);
  assert.equal(svg.includes("NaN"), false);
});

test("navigation map works when no water, actors or plots are present", () => {
  const grid = NavGrid.build({ ground: new Float32Array(), paths: new Float32Array(), obstacles: new Float32Array(), water: new Float32Array() });
  const svg = navigationMapSvg(grid, new Float32Array(), {
    landmarks: [], plots: [], actors: [], camera: { x: 0, z: 0 },
    bounds: { minX: 0, minZ: 0, maxX: 0.25, maxZ: 0.25 },
  });
  assert.match(svg, /viewBox="0 0 0.25 0.25"/);
  assert.match(svg, /fill="#5087a4" opacity="0.85" d=""/);
});

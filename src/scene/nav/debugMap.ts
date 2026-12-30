import type { NavGrid, Vec2 } from "./NavGrid";

type Marker = { label: string; point: Vec2 };

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
})[character]!);
const n = (value: number) => Number(value.toFixed(3));

/** Builds an on-demand diagnostic snapshot; coordinates and dimensions are world metres. */
export function navigationMapSvg(grid: NavGrid, water: Float32Array, markers: {
  landmarks: Marker[];
  plots: Marker[];
  actors: Vec2[];
  camera: Vec2;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}): string {
  const paths: Record<string, string[]> = { blocked: [], limited: [], walkable: [], path: [] };
  const category = (index: number) => Number.isNaN(grid.ground[index]) ? null
    : grid.blocked[index] ? "blocked" : !grid.regionBig[index] ? "limited" : grid.pathMask[index] ? "path" : "walkable";
  for (let row = 0; row < grid.height; row += 1) {
    let start = 0;
    let current = category(row * grid.width);
    for (let column = 1; column <= grid.width; column += 1) {
      const next = column < grid.width ? category(row * grid.width + column) : null;
      if (next === current && column < grid.width) continue;
      if (current) {
        const x = n(grid.minX + start * grid.cell);
        const z = n(grid.minZ + row * grid.cell);
        paths[current].push(`M${x} ${z}h${n((column - start) * grid.cell)}v${n(grid.cell)}h-${n((column - start) * grid.cell)}Z`);
      }
      current = next;
      start = column;
    }
  }
  const waterPaths: string[] = [];
  for (let index = 0; index + 8 < water.length; index += 9) {
    waterPaths.push(`M${n(water[index])} ${n(water[index + 2])}L${n(water[index + 3])} ${n(water[index + 5])}L${n(water[index + 6])} ${n(water[index + 8])}Z`);
  }
  const dot = (point: Vec2, color: string, radius: number) =>
    `<circle cx="${n(point.x)}" cy="${n(point.z)}" r="${radius}" fill="${color}"/>`;
  const labeled = (marker: Marker, color: string) => `${dot(marker.point, color, 0.3)}<text x="${n(marker.point.x + 0.4)}" y="${n(marker.point.z - 0.3)}">${escapeXml(marker.label)}</text>`;
  const b = markers.bounds;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(grid.minX)} ${n(grid.minZ)} ${n(grid.width * grid.cell)} ${n(grid.height * grid.cell)}" width="1200" role="img" aria-label="Village navigation diagnostic map">
<title>Village navigation diagnostic map</title>
<desc>Dark: no ground; red: blocked; amber: limited clearance; green: reachable; pale: paths; blue: water. Yellow: landmarks; purple: unlock plots; white: current actors; cyan: camera. Dashed line: actor bounds. This is a snapshot, not a crowd-traffic history.</desc>
<rect x="${n(grid.minX)}" y="${n(grid.minZ)}" width="${n(grid.width * grid.cell)}" height="${n(grid.height * grid.cell)}" fill="#172126"/>
${Object.entries({ blocked: "#a15148", limited: "#d2a354", walkable: "#628260", path: "#c6c59a" }).map(([key, fill]) => `<path fill="${fill}" d="${paths[key].join("")}"/>`).join("\n")}
<path fill="#5087a4" opacity="0.85" d="${waterPaths.join("")}"/>
<rect x="${n(b.minX)}" y="${n(b.minZ)}" width="${n(b.maxX - b.minX)}" height="${n(b.maxZ - b.minZ)}" fill="none" stroke="#d3dbe0" stroke-width=".08" stroke-dasharray=".4 .3"/>
<g font-family="sans-serif" font-size=".7" paint-order="stroke" stroke="#172126" stroke-width=".16" stroke-linejoin="round" fill="#fff">
${markers.landmarks.map((marker) => labeled(marker, "#ffd66b")).join("\n")}
${markers.plots.map((marker) => labeled(marker, "#d5a4ff")).join("\n")}
${markers.actors.map((point) => dot(point, "#fff", 0.16)).join("")}
${dot(markers.camera, "#69e8ff", 0.35)}
</g></svg>`;
}

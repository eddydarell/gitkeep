import { NavGrid, type NavSource, type Vec2 } from "../nav/NavGrid";
import { solidBoxTriangles } from "../nav/extract";

type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };
type ReservedPlot = { anchor: Vec2; triangles: Float32Array };

export interface CastleHillPlan {
  site: Rect;
  road: Rect;
  entry: Vec2;
  courtyard: Vec2;
  castle: Vec2;
  height: number;
  ground: Float32Array;
  blockers: Float32Array;
  reserve: Rect;
}

const SITE_SIZE = 36;
const ROAD_WIDTH = 4;
const PLOT_CLEARANCE = 6;

function containsWithMargin(rect: Rect, point: Vec2, margin: number) {
  return point.x >= rect.minX - margin && point.x <= rect.maxX + margin
    && point.z >= rect.minZ - margin && point.z <= rect.maxZ + margin;
}

function groundRect(rect: Rect, y: number): number[] {
  const { minX: x0, maxX: x1, minZ: z0, maxZ: z1 } = rect;
  return [x0, y, z0, x1, y, z1, x1, y, z0, x0, y, z0, x0, y, z1, x1, y, z1];
}

function plotBounds(triangles: Float32Array): Rect | null {
  if (!triangles.length) return null;
  const rect = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let index = 0; index + 2 < triangles.length; index += 3) {
    rect.minX = Math.min(rect.minX, triangles[index]);
    rect.maxX = Math.max(rect.maxX, triangles[index]);
    rect.minZ = Math.min(rect.minZ, triangles[index + 2]);
    rect.maxZ = Math.max(rect.maxZ, triangles[index + 2]);
  }
  return Number.isFinite(rect.minX) ? rect : null;
}

function overlaps(a: Rect, b: Rect) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

function joined(a: Float32Array, b: Float32Array): Float32Array {
  const result = new Float32Array(a.length + b.length);
  result.set(a);
  result.set(b, a.length);
  return result;
}

/**
 * Tests a broad eastward road and an open 36 m site without changing the live world.
 * Existing terrain and planned unlock plots stay untouched. A null result means no safe approach was found.
 */
export function planCastleHill(source: NavSource, existing: NavGrid, plots: readonly ReservedPlot[]): CastleHillPlan | null {
  if (!existing.cellsFor(1.2).length) return null;
  const reserved = plots.map((plot) => plotBounds(plot.triangles));
  const siteMin = existing.maxX + 10;
  const middleZ = (existing.minZ + existing.maxZ) / 2;
  for (const offset of [0, -4, 4, -8, 8, -12, 12]) {
    const entry = existing.nearestWalkable(existing.maxX - 6, middleZ + offset, 1.2, 4, true);
    if (!entry) continue;
    const site = { minX: siteMin, maxX: siteMin + SITE_SIZE, minZ: entry.z - SITE_SIZE / 2, maxZ: entry.z + SITE_SIZE / 2 };
    const road = { minX: entry.x, maxX: site.minX + 2, minZ: entry.z - ROAD_WIDTH / 2, maxZ: entry.z + ROAD_WIDTH / 2 };
    if (plots.some((plot, index) => containsWithMargin(site, plot.anchor, PLOT_CLEARANCE) || containsWithMargin(road, plot.anchor, PLOT_CLEARANCE)
      || Boolean(reserved[index] && (overlaps(site, reserved[index]!) || overlaps(road, reserved[index]!))))) continue;
    const height = existing.groundAt(entry.x, entry.z, NaN);
    if (!Number.isFinite(height)) continue;
    const castle = { x: site.minX + 24, z: entry.z };
    const courtyard = { x: site.minX + 6, z: entry.z };
    const ground = Float32Array.from([...groundRect(site, height), ...groundRect(road, height)]);
    const blockers = solidBoxTriangles(castle.x, castle.z, 12, 12, height, height + 20);
    const reserve = {
      minX: Math.min(existing.minX, site.minX, road.minX), maxX: Math.max(existing.maxX, site.maxX, road.maxX),
      minZ: Math.min(existing.minZ, site.minZ, road.minZ), maxZ: Math.max(existing.maxZ, site.maxZ, road.maxZ),
    };
    for (const rect of reserved) {
      if (!rect) continue;
      reserve.minX = Math.min(reserve.minX, rect.minX);
      reserve.maxX = Math.max(reserve.maxX, rect.maxX);
      reserve.minZ = Math.min(reserve.minZ, rect.minZ);
      reserve.maxZ = Math.max(reserve.maxZ, rect.maxZ);
    }
    const preview = NavGrid.build({ ...source, ground: joined(source.ground, ground), obstacles: joined(source.obstacles, blockers) }, { reserve });
    if (!preview.isWalkable(entry.x, entry.z, 0.45) || !preview.isWalkable(courtyard.x, courtyard.z, 0.45)) continue;
    if (!preview.findPath(entry, courtyard, { radius: 0.45 })) continue;
    return { site, road, entry, courtyard, castle, height, ground, blockers, reserve };
  }
  return null;
}

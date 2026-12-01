import * as THREE from "three";
import { extractNavSource } from "../nav/extract";
import type { NavGrid, Vec2 } from "../nav/NavGrid";

/** How far, in metres, a plot pushes the shoreline outward. */
const PUSH = 5.4;
/** Edge blobs within this distance of the shoreline are copied outward to make a plot. */
const SOURCE_RADIUS = 8.5;
/** Plots are at least this far apart so the new land never reads as one crammed strip. */
const MIN_SEPARATION = 11;
const CANDIDATE_ANGLES = 24;

export interface LandPlot {
  index: number;
  /** A point well inside the new land, where a building can stand. */
  anchor: Vec2;
  /** Unit vector pointing from the old shoreline out over the new land. */
  outward: Vec2;
}

interface PlannedPlot extends LandPlot {
  holder: THREE.Group;
  triangles: Float32Array;
}

export interface ExpansionPlan {
  plots: PlannedPlot[];
  /** World rectangle the nav grid has to cover so the plots can be switched on later. */
  reserve: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
}

export const NO_EXPANSION: ExpansionPlan = { plots: [], reserve: null };

function isGrassBlob(object: THREE.Object3D) {
  return object.name.replace(/[._]\d+$/, "") === "grass-terrain-blob";
}

/** Finds the shoreline in direction `angle` by walking in from far away until the first ground. */
function shoreline(probe: NavGrid, angle: number): Vec2 | null {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  for (let radius = 44; radius > 0; radius -= 0.5) {
    const x = dx * radius;
    const z = dz * radius;
    if (Number.isFinite(probe.groundAt(x, z, NaN))) return { x, z };
  }
  return null;
}

/**
 * Works out where the village can grow: for each wanted plot it copies the grass blobs along a stretch of shoreline
 * outward (so the new land looks like the old), keeping them hidden until claimed. Returns fewer plots than wanted,
 * or none, when the map has no room or no terrain to copy, and callers then fall back to decorations.
 */
export function planExpansion(root: THREE.Object3D | null, probe: NavGrid, wanted: number): ExpansionPlan {
  if (!root || wanted <= 0) return NO_EXPANSION;
  root.updateWorldMatrix(true, true);
  const blobs: Array<{ object: THREE.Object3D; center: THREE.Vector3 }> = [];
  root.traverse((object) => {
    if (object.parent && isGrassBlob(object)) blobs.push({ object, center: new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()) });
  });
  if (!blobs.length) return NO_EXPANSION;

  const plots: PlannedPlot[] = [];
  for (let slot = 0; slot < CANDIDATE_ANGLES && plots.length < wanted; slot += 1) {
    // Golden-angle steps spread the early candidates round the whole shoreline.
    const angle = 0.2 + slot * 2.399963;
    const outward = { x: Math.cos(angle), z: Math.sin(angle) };
    const edge = shoreline(probe, angle);
    if (!edge) continue;
    const anchor = { x: edge.x + outward.x * PUSH * 0.6, z: edge.z + outward.z * PUSH * 0.6 };
    if (plots.some((plot) => Math.hypot(plot.anchor.x - anchor.x, plot.anchor.z - anchor.z) < MIN_SEPARATION)) continue;
    if (Number.isFinite(probe.groundAt(anchor.x, anchor.z, NaN))) continue;
    const sources = blobs.filter((blob) => Math.hypot(blob.center.x - edge.x, blob.center.z - edge.z) < SOURCE_RADIUS);
    if (!sources.length) continue;
    const parent = sources[0].object.parent!;
    const origin = parent.worldToLocal(new THREE.Vector3(0, 0, 0));
    const shift = parent.worldToLocal(new THREE.Vector3(outward.x * PUSH, 0, outward.z * PUSH)).sub(origin);
    const holder = new THREE.Group();
    holder.name = `land-plot-${plots.length}`;
    holder.visible = false;
    const covered: THREE.Box3[] = [];
    for (const { object } of sources) {
      const copy = object.clone(true);
      copy.position.add(shift);
      holder.add(copy);
    }
    parent.add(holder);
    holder.updateWorldMatrix(true, true);
    holder.children.forEach((copy) => {
      covered.push(new THREE.Box3().setFromObject(copy).expandByScalar(-1));
    });
    const point = new THREE.Vector3(anchor.x, 0.5, anchor.z);
    if (!covered.some((box) => point.x >= box.min.x && point.x <= box.max.x && point.z >= box.min.z && point.z <= box.max.z)) {
      holder.removeFromParent();
      continue;
    }
    const triangles = extractNavSource(holder).ground;
    plots.push({ index: plots.length, anchor, outward: { x: outward.x, z: outward.z }, holder, triangles });
  }

  if (!plots.length) return NO_EXPANSION;
  const reserve = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const plot of plots) {
    for (let index = 0; index < plot.triangles.length; index += 3) {
      reserve.minX = Math.min(reserve.minX, plot.triangles[index]);
      reserve.maxX = Math.max(reserve.maxX, plot.triangles[index]);
      reserve.minZ = Math.min(reserve.minZ, plot.triangles[index + 2]);
      reserve.maxZ = Math.max(reserve.maxZ, plot.triangles[index + 2]);
    }
  }
  return { plots, reserve: { minX: reserve.minX - 1, maxX: reserve.maxX + 1, minZ: reserve.minZ - 1, maxZ: reserve.maxZ + 1 } };
}

/** Hands out the planned plots of new land one at a time as the village earns buildings. */
export class TerrainExpansion {
  private readonly owners = new Map<string, PlannedPlot>();

  constructor(private readonly nav: NavGrid, private readonly plan: ExpansionPlan, private readonly onChange: () => void = () => {}) {}

  get capacity() {
    return this.plan.plots.length;
  }

  get claimed() {
    return this.owners.size;
  }

  /** Switches on the next free plot of land for `owner`, or returns null when the map cannot grow any further. */
  claim(owner: string): LandPlot | null {
    const existing = this.owners.get(owner);
    if (existing) return existing;
    const taken = new Set([...this.owners.values()].map((plot) => plot.index));
    const plot = this.plan.plots.find((candidate) => !taken.has(candidate.index));
    if (!plot) return null;
    this.owners.set(owner, plot);
    plot.holder.visible = true;
    this.nav.setTerrain(`plot-${plot.index}`, plot.triangles);
    this.onChange();
    return plot;
  }

  release(owner: string) {
    const plot = this.owners.get(owner);
    if (!plot) return;
    this.owners.delete(owner);
    plot.holder.visible = false;
    this.nav.setTerrain(`plot-${plot.index}`, null);
    this.onChange();
  }

  dispose() {
    [...this.owners.keys()].forEach((owner) => this.release(owner));
    this.plan.plots.forEach((plot) => plot.holder.removeFromParent());
  }
}

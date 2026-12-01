import * as THREE from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { Agent } from "../../types";
import { effectsAt, landFallback, needsLand, unlocksUpTo, type Unlock } from "../../progression";
import type { Actor } from "../actors/Actor";
import { disposeObject } from "../agents/poses";
import { solidBoxTriangles } from "../nav/extract";
import { setExtraBlockers } from "../nav/extraBlockers";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import type { LandPlot, TerrainExpansion } from "./TerrainExpansion";
import { progressState } from "./progressState";

const RESIDENT_NAMES = ["Hobb", "Wynn", "Tamsin", "Bram", "Isolde", "Corwin", "Maud", "Piers", "Sibyl", "Garrick", "Edda", "Osric"];
const RESIDENT_COLORS = ["#b4795e", "#7a8f6c", "#7886a0", "#a88a62", "#9a6f8a", "#6f9a98"];
const BANNER_COLORS = [0x8c2f2f, 0x2f4f8c, 0xc79a2a, 0x3d7a4a];

interface Applied {
  objects: THREE.Object3D[];
  actors: Actor[];
  blockers: string[];
  /** Holds a plot of new land that is given back when the unlock goes away. */
  land: boolean;
}

export interface ProgressionDeps {
  /** The loaded village kit; its named pieces (cottage-small, lamp-post, …) are cloned for unlocks. */
  root: THREE.Object3D | null;
  /** Source of new land; buildings are only raised on it, and become banners and flowers when it is null or full. */
  terrain?: TerrainExpansion | null;
}

/** Spawns the decorations, buildings and residents a realm's level has unlocked, and sets the defender modifiers. */
export class Progression {
  private level = 1;
  private readonly applied = new Map<string, Applied>();
  private readonly banners: THREE.Object3D[] = [];
  private serial = 0;
  private disposed = false;

  constructor(private readonly ctx: WorldContext, private readonly deps: ProgressionDeps) {}

  /** Idempotent: brings the village to what `level` unlocks, adding and removing as the level changes. */
  setLevel(level: number) {
    if (this.disposed) return;
    this.level = Math.max(1, Math.floor(level));
    const wanted = unlocksUpTo(this.level);
    const wantedIds = new Set(wanted.map((unlock) => unlock.id));
    [...this.applied.keys()].filter((id) => !wantedIds.has(id)).forEach((id) => this.remove(id));
    wanted.forEach((unlock) => {
      if (!this.applied.has(unlock.id)) this.apply(unlock);
    });
    const effects = effectsAt(this.level);
    progressState.extraGuards = effects.extraGuards;
    progressState.defenderStrength = effects.defenderStrength;
  }

  get currentLevel() {
    return this.level;
  }

  private apply(unlock: Unlock) {
    const entry: Applied = { objects: [], actors: [], blockers: [], land: false };
    this.applied.set(unlock.id, entry);
    if (unlock.kind === "villagers") this.addVillagers(entry, Number(unlock.params.count ?? 1));
    else if (needsLand(unlock)) this.raiseOnNewLand(unlock, entry);
    else if (unlock.kind === "building" || unlock.kind === "decoration") this.addProps(unlock, entry);
  }

  /** Enlarges the map for a building; with no room to grow, rewards the player with banners and flowers instead. */
  private raiseOnNewLand(unlock: Unlock, entry: Applied) {
    const terrain = this.deps.terrain;
    const plot = terrain?.claim(unlock.id) ?? null;
    if (plot) {
      entry.land = true;
      if (this.addProps(unlock, entry, plot) > 0) return;
      terrain?.release(unlock.id);
      entry.land = false;
    }
    landFallback(unlock).forEach((piece) => this.addProps(piece, entry));
  }

  private remove(id: string) {
    const entry = this.applied.get(id);
    if (!entry) return;
    this.applied.delete(id);
    entry.objects.forEach((object) => {
      object.removeFromParent();
      const at = this.banners.indexOf(object);
      if (at >= 0) {
        this.banners.splice(at, 1);
        disposeObject(object);
      }
    });
    entry.actors.forEach((actor) => { if (!actor.disposed) this.ctx.remove(actor, { fade: 0.6 }); });
    entry.blockers.forEach((owner) => setExtraBlockers(this.ctx.nav, owner, null));
    if (entry.land) this.deps.terrain?.release(id);
  }

  private addVillagers(entry: Applied, count: number) {
    const { ctx } = this;
    for (let index = 0; index < count; index += 1) {
      const n = ++this.serial;
      const id = `resident-grown-${n}`;
      const agent: Agent = {
        id, sessionId: id, name: RESIDENT_NAMES[(n - 1) % RESIDENT_NAMES.length], role: "Villager", state: "idle", kind: "villager",
        color: RESIDENT_COLORS[n % RESIDENT_COLORS.length],
      };
      const spot = ctx.nav.bestCellNear(ctx.center.x, ctx.center.z, 0.4, 8, (cell) => Math.hypot(cell.x - ctx.center.x, cell.z - ctx.center.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0) + ctx.random());
      const actor = ctx.spawn(agent, { position: spot ?? ctx.center, fadeIn: true, permanent: true });
      actor.ambient = true;
      entry.actors.push(actor);
    }
  }

  private findNode(name: string): THREE.Object3D | null {
    return this.deps.root?.getObjectByName(name) ?? null;
  }

  /** Returns how many pieces were placed. On a `plot` they stand on the new land, facing the village. */
  private addProps(unlock: Unlock, entry: Applied, plot?: LandPlot): number {
    const { ctx } = this;
    const count = Number(unlock.params.count ?? 1);
    const anchor: Vec2 = plot ? plot.anchor : ctx.landmark(String(unlock.params.near ?? "")) ?? ctx.center;
    let placed = 0;
    const nodeName = unlock.params.node ? String(unlock.params.node) : "";
    const source = nodeName ? this.findNode(nodeName) : null;
    if (nodeName && !source) return 0;
    const grand = Boolean(unlock.params.grand);
    const triangles: Float32Array[] = [];
    for (let index = 0; index < count; index += 1) {
      const object = source ? this.cloneNode(source) : this.buildBanner(grand);
      const box = new THREE.Box3().setFromObject(object);
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(0.25, Math.min(2.4, Math.max(size.x, size.z) / 2));
      const farther = plot ? index * 1.6 : 2.5 + radius + index * 1.1;
      let spot: Vec2 | null = null;
      for (const factor of [0.9, 0.6, 0.35]) {
        spot = ctx.nav.bestCellNear(anchor.x, anchor.z, radius * factor, farther + 5, (point) => {
          const cell = ctx.nav.index(point.x, point.z);
          if (cell >= 0 && ctx.nav.pathMask[cell]) return Infinity;
          if (Math.hypot(point.x - ctx.center.x, point.z - ctx.center.z) < 2.5) return Infinity;
          if (plot && (point.x - anchor.x) * plot.outward.x + (point.z - anchor.z) * plot.outward.z < -1) return Infinity;
          return Math.abs(Math.hypot(point.x - anchor.x, point.z - anchor.z) - farther) + ctx.random() * 0.6;
        });
        if (spot) break;
      }
      if (!spot) {
        if (!source) disposeObject(object);
        continue;
      }
      const ground = ctx.nav.groundAt(spot.x, spot.z, 0);
      const holder = new THREE.Group();
      holder.add(object);
      object.position.y -= box.min.y;
      object.position.x -= (box.min.x + box.max.x) / 2;
      object.position.z -= (box.min.z + box.max.z) / 2;
      holder.position.set(spot.x, ground, spot.z);
      const face = plot ? ctx.center : anchor;
      holder.rotation.y = Math.atan2(face.x - spot.x, face.z - spot.z) + (source ? 0 : ctx.random() * 0.6);
      ctx.scene.add(holder);
      entry.objects.push(holder);
      if (!source) this.banners.push(holder);
      triangles.push(solidBoxTriangles(spot.x, spot.z, radius * 1.6, radius * 1.6, ground, ground + Math.max(size.y, 0.5)));
      placed += 1;
      if (!entry.blockers.includes(`progress:${unlock.id}`)) entry.blockers.push(`progress:${unlock.id}`);
      setExtraBlockers(ctx.nav, `progress:${unlock.id}`, concat(triangles));
    }
    return placed;
  }

  private cloneNode(source: THREE.Object3D): THREE.Object3D {
    const model = cloneSkeleton(source);
    const scale = source.getWorldScale(new THREE.Vector3());
    model.position.set(0, 0, 0);
    model.quaternion.identity();
    model.scale.copy(scale);
    model.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; }
    });
    return model;
  }

  private buildBanner(grand: boolean): THREE.Object3D {
    const height = grand ? 3.6 : 2.4;
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, height, 6), new THREE.MeshStandardMaterial({ color: 0x5c4129, roughness: 1 }));
    pole.position.y = height / 2;
    const color = BANNER_COLORS[this.serial++ % BANNER_COLORS.length];
    const cloth = new THREE.Mesh(
      new THREE.PlaneGeometry(grand ? 1.1 : 0.6, grand ? 1.7 : 1.0, 1, 4),
      new THREE.MeshStandardMaterial({ color: grand ? 0xc79a2a : color, roughness: 0.85, side: THREE.DoubleSide }),
    );
    cloth.position.set((grand ? 1.1 : 0.6) / 2 + 0.04, height - (grand ? 0.95 : 0.6), 0);
    cloth.name = "banner-cloth";
    group.add(pole, cloth);
    group.traverse((object) => { if ((object as THREE.Mesh).isMesh) (object as THREE.Mesh).castShadow = true; });
    return group;
  }

  update(_delta: number, now: number) {
    this.banners.forEach((holder, index) => {
      const cloth = holder.getObjectByName("banner-cloth");
      if (cloth) cloth.rotation.y = Math.sin(now * 1.6 + index) * 0.25;
    });
  }

  dispose() {
    this.disposed = true;
    [...this.applied.keys()].forEach((id) => {
      const entry = this.applied.get(id);
      entry?.objects.forEach((object) => {
        object.removeFromParent();
        if (this.banners.includes(object)) disposeObject(object);
      });
    });
    this.applied.clear();
    progressState.extraGuards = 0;
    progressState.defenderStrength = 1;
  }
}

function concat(parts: Float32Array[]): Float32Array {
  const merged = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  parts.forEach((part) => {
    merged.set(part, offset);
    offset += part.length;
  });
  return merged;
}

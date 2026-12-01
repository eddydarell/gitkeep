import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { Agent } from "../../types";
import { GRAVE_MODEL } from "../AssetRegistry";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { graveSites } from "./graves";
import { emitSceneEvent } from "./progressState";

export const MAX_GRAVES = 8;
export const GRAVE_KEY = "gitkeep-graves";

/** Tolerant parse of the persisted `{ [villageId]: number }` store. */
export function parseGraveStore(json: string | null | undefined): Record<string, number> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const result: Record<string, number> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, count]) => {
      if (typeof count === "number" && Number.isFinite(count) && count >= 0) result[key] = Math.floor(count);
    });
    return result;
  } catch {
    return {};
  }
}

/** Stones standing after `added` more failures, never more than `max`. */
export function graveCount(stored: number, added: number, max = MAX_GRAVES): number {
  const total = (Number.isFinite(stored) ? Math.max(0, Math.floor(stored)) : 0) + Math.max(0, Math.floor(added));
  return Math.min(max, total);
}

interface Stone {
  group: THREE.Group;
  born: number;
  slot: number;
}

const GRANITE = new THREE.MeshStandardMaterial({ color: 0x8b8d90, roughness: 0.95 });
const DARK = new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 1 });
const MOSS = new THREE.MeshStandardMaterial({ color: 0x4f6b3a, roughness: 1 });
const DIRT = new THREE.MeshStandardMaterial({ color: 0x5d4632, roughness: 1 });

function slabGeometry() {
  const w = 0.3;
  const h = 0.62;
  const shape = new THREE.Shape();
  shape.moveTo(-w, 0);
  shape.lineTo(w, 0);
  shape.lineTo(w, h);
  shape.absarc(0, h, w, 0, Math.PI, false);
  shape.lineTo(-w, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1, curveSegments: 10 });
  geometry.translate(0, 0, -0.07);
  return geometry;
}

const SLAB = slabGeometry();
const MOUND = new THREE.SphereGeometry(0.4, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
const CROSS_V = new THREE.BoxGeometry(0.05, 0.28, 0.02);
const CROSS_H = new THREE.BoxGeometry(0.17, 0.05, 0.02);
const PATCH = new THREE.SphereGeometry(0.1, 8, 5);

const MARKER_HEIGHT = 0.8;

function markerFrom(source: THREE.Object3D): THREE.Object3D {
  const model = cloneSkeleton(source);
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const scale = MARKER_HEIGHT / Math.max(size.y, 0.01);
  model.scale.setScalar(scale);
  model.position.set(-centre.x * scale, -box.min.y * scale, -centre.z * scale);
  const holder = new THREE.Group();
  holder.add(model);
  return holder;
}

function buildStone(random: () => number, marker?: THREE.Object3D | null): THREE.Group {
  const group = new THREE.Group();
  if (marker) {
    const mound = new THREE.Mesh(MOUND, DIRT);
    mound.scale.set(0.85, 0.35, 1.5);
    mound.position.z = 0.55;
    group.add(markerFrom(marker), mound);
    return group;
  }
  const slab = new THREE.Mesh(SLAB, GRANITE);
  slab.castShadow = true;
  const mound = new THREE.Mesh(MOUND, DIRT);
  mound.scale.set(0.85, 0.35, 1.5);
  mound.position.z = 0.55;
  if (random() < 0.6) {
    const v = new THREE.Mesh(CROSS_V, DARK);
    const h = new THREE.Mesh(CROSS_H, DARK);
    v.position.set(0, 0.5, 0.095);
    h.position.set(0, 0.55, 0.095);
    group.add(v, h);
  } else {
    const patch = new THREE.Mesh(PATCH, MOSS);
    patch.scale.set(1.6, 1, 0.3);
    patch.position.set((random() - 0.5) * 0.3, 0.2 + random() * 0.25, 0.09);
    group.add(patch);
  }
  group.add(slab, mound);
  return group;
}

/** A small graveyard by the chapel that remembers failed agent runs. */
export class Graveyard {
  private stones: Stone[] = [];
  private loaded = false;
  private villageId = "default";
  private added = 0;
  private readonly at = new THREE.Vector3();

  private marker: THREE.Object3D | null = null;

  constructor(private readonly ctx: WorldContext, load?: (path: string) => Promise<GLTF>) {
    ctx.onOutcome((outcome, _at, agent) => this.onOutcome(outcome, agent));
    void load?.(GRAVE_MODEL).then((gltf) => {
      this.marker = gltf.scene;
      this.stones.forEach((stone) => {
        [...stone.group.children].forEach((child) => stone.group.remove(child));
        buildStone(() => this.ctx.random(), this.marker).children.forEach((child) => stone.group.add(child));
      });
    }).catch(() => undefined);
  }

  private read(): Record<string, number> {
    try {
      return parseGraveStore(globalThis.localStorage?.getItem(GRAVE_KEY));
    } catch {
      return {};
    }
  }

  private write() {
    try {
      const store = this.read();
      store[this.villageId] = graveCount(this.added, 0);
      globalThis.localStorage?.setItem(GRAVE_KEY, JSON.stringify(store));
    } catch {
      /* storage unavailable */
    }
  }

  private load(villageId: string) {
    if (this.loaded) return;
    this.loaded = true;
    this.villageId = villageId;
    this.added = Math.max(0, Math.floor(this.read()[villageId] ?? 0));
    const standing = graveCount(this.added, 0);
    const first = this.added - standing;
    for (let index = 0; index < standing; index += 1) this.place(first + index, false);
  }

  private onOutcome(outcome: "success" | "failure", agent: Agent) {
    this.load(agent.villageId ?? "default");
    if (outcome !== "failure") return;
    emitSceneEvent("grave");
    this.place(this.added, true);
    this.added += 1;
    this.write();
  }

  private slotPosition(slot: number): Vec2 | null {
    const { ctx } = this;
    const chapel = ctx.landmark("chapel");
    if (!chapel) return null;
    const away = Math.atan2(chapel.z - ctx.center.z, chapel.x - ctx.center.x);
    const row = Math.floor(slot / 4);
    const col = slot % 4;
    const radius = 5.4 + row * 1.5;
    const angle = away + (col - 1.5) * 0.27 + (row % 2 ? 0.12 : 0);
    const wanted = { x: chapel.x + Math.cos(angle) * radius, z: chapel.z + Math.sin(angle) * radius };
    const others = this.stones.filter((stone) => stone.slot !== slot).map((stone) => stone.group.position);
    const { nav } = ctx;
    return nav.bestCellNear(wanted.x, wanted.z, 0.3, 1.8, (point) => {
      if (Math.hypot(point.x - chapel.x, point.z - chapel.z) < 5) return Infinity;
      if (others.some((other) => Math.hypot(other.x - point.x, other.z - point.z) < 1.2)) return Infinity;
      const onPath = nav.pathMask[nav.index(point.x, point.z)] ? 3 : 0;
      return Math.hypot(point.x - wanted.x, point.z - wanted.z) + onPath;
    });
  }

  private place(serial: number, animate: boolean) {
    const { ctx } = this;
    const slot = serial % MAX_GRAVES;
    const old = this.stones.find((stone) => stone.slot === slot);
    if (old) this.removeStone(old);
    const spot = this.slotPosition(slot);
    if (!spot) return;
    const group = buildStone(() => ctx.random(), this.marker);
    group.position.set(spot.x, ctx.worldHeight(spot.x, spot.z, 0), spot.z);
    group.rotation.y = Math.atan2(ctx.center.x - spot.x, ctx.center.z - spot.z) + (ctx.random() - 0.5) * 0.5;
    group.rotation.z = (ctx.random() - 0.5) * 0.12;
    group.rotation.x = (ctx.random() - 0.5) * 0.08;
    group.scale.setScalar(animate ? 0.01 : 1);
    ctx.scene.add(group);
    this.stones.push({ group, born: animate ? ctx.now() : -Infinity, slot });
    graveSites.push({ x: spot.x, z: spot.z });
    if (animate) {
      this.at.set(spot.x, group.position.y + 0.2, spot.z);
      ctx.smoke.burst(this.at, 8, { spread: 1.2, life: 1.1, size: 0.35, color: 0x9a8a72, velocity: new THREE.Vector3(0, 0.4, 0) });
      ctx.sparks.burst(this.at, 6, { spread: 0.4, life: 1.6, size: 0.13, color: 0xffffff, velocity: new THREE.Vector3(0, 0.8, 0), gravity: -0.1 });
    }
  }

  private removeStone(stone: Stone) {
    stone.group.removeFromParent();
    const index = graveSites.findIndex((site) => site.x === stone.group.position.x && site.z === stone.group.position.z);
    if (index >= 0) graveSites.splice(index, 1);
    this.stones = this.stones.filter((other) => other !== stone);
  }

  update(_delta: number, now: number) {
    if (!this.loaded) {
      for (const actor of this.ctx.actors.values()) {
        if (actor.villageId) {
          this.load(actor.villageId);
          break;
        }
      }
    }
    this.stones.forEach((stone) => {
      const t = (now - stone.born) / 1.2;
      if (t >= 1 || !Number.isFinite(t)) return;
      stone.group.scale.setScalar(1 - Math.pow(1 - Math.max(0.01, t), 3));
    });
  }

  dispose() {
    [...this.stones].forEach((stone) => this.removeStone(stone));
    graveSites.length = 0;
  }
}

import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { Agent } from "../../types";
import { GRAVE_MODEL } from "../AssetRegistry";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { graveSites } from "./graves";
import { emitSceneEvent } from "./progressState";
import { GRAVE_RECORDS_KEY, chooseSlot, isExpired, legacyRecords, parseGraveRecords, pruneGraves, recordFromAgent, type GraveRecord } from "./graveRecords";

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
  record: GraveRecord;
  /** Sim time at which the stone began to sink away. */
  fading?: number;
}

const CHECK_EVERY_MS = 15_000;
const FADE_SECONDS = 1.6;
const HIT_AREA = new THREE.CylinderGeometry(0.55, 0.55, 1.2, 8);
const HIT_MATERIAL = new THREE.MeshBasicMaterial({ visible: false });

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

/** A small graveyard by the chapel that remembers failed agent runs for a day. Click a stone to read what happened. */
export class Graveyard {
  private stones: Stone[] = [];
  private loaded = false;
  private villageId = "default";
  private serial = 0;
  private lastCheck = 0;
  private readonly at = new THREE.Vector3();

  private marker: THREE.Object3D | null = null;

  constructor(private readonly ctx: WorldContext, load?: (path: string) => Promise<GLTF>, private readonly onOpen?: (record: GraveRecord) => void) {
    ctx.onOutcome((outcome, _at, agent) => this.onOutcome(outcome, agent));
    ctx.onClick((click) => {
      const id = click.entityId;
      if (!id?.startsWith("grave:")) return false;
      const stone = this.stones.find((item) => item.record.id === id.slice(6) && item.fading === undefined);
      if (!stone) return false;
      this.onOpen?.(stone.record);
      return true;
    });
    void load?.(GRAVE_MODEL).then((gltf) => {
      this.marker = gltf.scene;
      this.stones.forEach((stone) => {
        [...stone.group.children].forEach((child) => stone.group.remove(child));
        buildStone(() => this.ctx.random(), this.marker).children.forEach((child) => stone.group.add(child));
        stone.group.add(this.hitArea());
      });
    }).catch(() => undefined);
  }

  private readAll(): Record<string, GraveRecord[]> {
    try {
      return parseGraveRecords(globalThis.localStorage?.getItem(GRAVE_RECORDS_KEY));
    } catch {
      return {};
    }
  }

  private write() {
    try {
      const store = this.readAll();
      store[this.villageId] = this.stones.filter((stone) => stone.fading === undefined).map((stone) => stone.record);
      globalThis.localStorage?.setItem(GRAVE_RECORDS_KEY, JSON.stringify(store));
    } catch {
      /* storage unavailable */
    }
  }

  /** Counts kept by earlier versions become stones of their own, which then also last a day. */
  private legacyCount(villageId: string): number {
    try {
      const store = parseGraveStore(globalThis.localStorage?.getItem(GRAVE_KEY));
      const count = store[villageId] ?? 0;
      if (count > 0) {
        store[villageId] = 0;
        globalThis.localStorage?.setItem(GRAVE_KEY, JSON.stringify(store));
      }
      return count;
    } catch {
      return 0;
    }
  }

  private load(villageId: string) {
    if (this.loaded) return;
    this.loaded = true;
    this.villageId = villageId;
    const now = Date.now();
    const stored = this.readAll()[villageId];
    const records = pruneGraves(stored ?? [], now);
    if (stored === undefined) records.push(...legacyRecords(villageId, this.legacyCount(villageId), now, MAX_GRAVES));
    records.slice(-MAX_GRAVES).forEach((record) => this.place(record, false));
    this.write();
  }

  private onOutcome(outcome: "success" | "failure", agent: Agent) {
    this.load(agent.villageId ?? "default");
    if (outcome !== "failure") return;
    emitSceneEvent("grave");
    const now = Date.now();
    const standing = this.stones.filter((stone) => stone.fading === undefined).map((stone) => stone.record);
    const { slot, evict } = chooseSlot(standing, MAX_GRAVES);
    if (evict) this.dismiss(this.stones.find((stone) => stone.record.id === evict.id));
    this.serial += 1;
    const record = recordFromAgent(agent, slot, now, this.serial);
    this.place(record, true);
    this.write();
    if ((agent.harness ?? "opencode") === "opencode" && agent.lastOutcomeAt) {
      const params = new URLSearchParams({ sessionId: agent.sessionId, at: String(agent.lastOutcomeAt) });
      void fetch(`/api/grave-context?${params}`).then(async (response) => {
        if (!response.ok) return;
        const details = await response.json();
        const stone = this.stones.find((item) => item.record.id === record.id && item.fading === undefined);
        if (!stone) return;
        stone.record.failureContext = details;
        this.write();
        window.dispatchEvent(new CustomEvent("gitkeep-grave-context", { detail: { id: record.id, context: details } }));
      }).catch(() => undefined);
    }
  }

  private hitArea() {
    const hit = new THREE.Mesh(HIT_AREA, HIT_MATERIAL);
    hit.position.y = 0.55;
    return hit;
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

  private place(record: GraveRecord, animate: boolean) {
    const { ctx } = this;
    const old = this.stones.find((stone) => stone.slot === record.slot);
    if (old) this.removeStone(old);
    const spot = this.slotPosition(record.slot);
    if (!spot) return;
    const group = buildStone(() => ctx.random(), this.marker);
    group.add(this.hitArea());
    group.userData.entityId = `grave:${record.id}`;
    group.position.set(spot.x, ctx.worldHeight(spot.x, spot.z, 0), spot.z);
    group.rotation.y = Math.atan2(ctx.center.x - spot.x, ctx.center.z - spot.z) + (ctx.random() - 0.5) * 0.5;
    group.rotation.z = (ctx.random() - 0.5) * 0.12;
    group.rotation.x = (ctx.random() - 0.5) * 0.08;
    group.scale.setScalar(animate ? 0.01 : 1);
    ctx.scene.add(group);
    ctx.setClickable(group, true);
    this.stones.push({ group, born: animate ? ctx.now() : -Infinity, slot: record.slot, record });
    graveSites.push({ x: spot.x, z: spot.z });
    if (animate) {
      this.at.set(spot.x, group.position.y + 0.2, spot.z);
      ctx.smoke.burst(this.at, 8, { spread: 1.2, life: 1.1, size: 0.35, color: 0x9a8a72, velocity: new THREE.Vector3(0, 0.4, 0) });
      ctx.sparks.burst(this.at, 6, { spread: 0.4, life: 1.6, size: 0.13, color: 0xffffff, velocity: new THREE.Vector3(0, 0.8, 0), gravity: -0.1 });
    }
  }

  /** Starts a stone's fade; it is removed when it has sunk. */
  private dismiss(stone: Stone | undefined) {
    if (!stone || stone.fading !== undefined) return;
    stone.fading = this.ctx.now();
    this.ctx.setClickable(stone.group, false);
    this.at.set(stone.group.position.x, stone.group.position.y + 0.4, stone.group.position.z);
    this.ctx.smoke.burst(this.at, 6, { spread: 0.9, life: 1.2, size: 0.3, color: 0xcfcfd6, velocity: new THREE.Vector3(0, 0.5, 0) });
  }

  private removeStone(stone: Stone) {
    this.ctx.setClickable(stone.group, false);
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
    const wall = Date.now();
    if (this.loaded && wall - this.lastCheck > CHECK_EVERY_MS) {
      this.lastCheck = wall;
      const expired = this.stones.filter((stone) => stone.fading === undefined && isExpired(stone.record, wall));
      if (expired.length) {
        expired.forEach((stone) => this.dismiss(stone));
        this.write();
      }
    }
    [...this.stones].forEach((stone) => {
      if (stone.fading !== undefined) {
        const t = (now - stone.fading) / FADE_SECONDS;
        if (t >= 1) {
          this.removeStone(stone);
          return;
        }
        stone.group.scale.setScalar(Math.max(0.01, 1 - t * t));
        stone.group.position.y -= 0.004;
        return;
      }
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

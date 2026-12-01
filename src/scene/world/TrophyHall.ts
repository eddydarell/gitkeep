import * as THREE from "three";
import type { TrophyCategory, TrophyTier } from "../../trophies";
import { setExtraBlockers } from "../nav/extraBlockers";
import { solidBoxTriangles } from "../nav/extract";
import type { WorldContext } from "./context";

export interface HallTrophy {
  id: string;
  category: TrophyCategory;
  tier: TrophyTier | null;
}

export const TIER_COLOR: Record<TrophyTier, number> = { bronze: 0xcd7f32, silver: 0xc4ccd4, gold: 0xffc83d, platinum: 0xbfeaff };

type Shape = "cup" | "medal" | "gem" | "star";

export function shapeFor(category: TrophyCategory): Shape {
  switch (category) {
    case "Agents": case "Commits": case "Sessions": return "cup";
    case "Reviews": case "Spend": return "medal";
    case "Village": return "gem";
    default: return "star";
  }
}

/** Seats for trophies: an outer ring on the dais and a raised inner ring; returns offsets from the plinth centre. */
export function trophySeats(count: number): Array<{ x: number; y: number; z: number }> {
  const seats: Array<{ x: number; y: number; z: number }> = [];
  const outer = Math.min(count, 10);
  for (let index = 0; index < outer; index += 1) {
    const angle = (index / Math.max(outer, 1)) * Math.PI * 2;
    seats.push({ x: Math.cos(angle) * 1.05, y: 0.3, z: Math.sin(angle) * 1.05 });
  }
  const inner = Math.max(0, count - outer);
  for (let index = 0; index < inner; index += 1) {
    const angle = ((index + 0.5) / Math.max(inner, 1)) * Math.PI * 2;
    seats.push({ x: Math.cos(angle) * 0.5, y: 0.62, z: Math.sin(angle) * 0.5 });
  }
  return seats;
}

const STONE = new THREE.MeshStandardMaterial({ color: 0x9c9a94, roughness: 0.95, flatShading: true });
const DARK_STONE = new THREE.MeshStandardMaterial({ color: 0x6f6d68, roughness: 1, flatShading: true });
const WOOD = new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.9, flatShading: true });
const CLOTH = new THREE.MeshStandardMaterial({ color: 0x8c2f2f, roughness: 0.9, side: THREE.DoubleSide });

const CUP_PROFILE = [[0, 0], [0.09, 0], [0.09, 0.03], [0.03, 0.06], [0.03, 0.15], [0.1, 0.2], [0.13, 0.34], [0.11, 0.34], [0.08, 0.22], [0, 0.2]]
  .map(([x, y]) => new THREE.Vector2(x, y));
const CUP_GEOMETRY = new THREE.LatheGeometry(CUP_PROFILE, 14);
const HANDLE = new THREE.TorusGeometry(0.06, 0.012, 6, 10, Math.PI);
const MEDAL_DISC = new THREE.CylinderGeometry(0.12, 0.12, 0.025, 18);
const MEDAL_RIBBON = new THREE.BoxGeometry(0.06, 0.2, 0.012);
const GEM = new THREE.OctahedronGeometry(0.15, 0);
const STAR = new THREE.CylinderGeometry(0.17, 0.1, 0.04, 5);

function material(tier: TrophyTier | null) {
  if (!tier) return new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 1, transparent: true, opacity: 0.35 });
  return new THREE.MeshStandardMaterial({
    color: TIER_COLOR[tier], roughness: tier === "bronze" ? 0.5 : 0.28, metalness: 0.85, flatShading: true,
    emissive: tier === "platinum" ? 0x4fa8d8 : tier === "gold" ? 0x3a2a00 : 0x000000, emissiveIntensity: tier === "platinum" ? 0.5 : 1,
  });
}

/** A small procedural trophy (cup, medal, gem or star) coloured by tier. */
export function buildTrophy(category: TrophyCategory, tier: TrophyTier | null): THREE.Group {
  const group = new THREE.Group();
  const mat = material(tier);
  const shape = shapeFor(category);
  if (shape === "cup") {
    const cup = new THREE.Mesh(CUP_GEOMETRY, mat);
    const left = new THREE.Mesh(HANDLE, mat);
    left.position.set(-0.12, 0.27, 0);
    left.rotation.z = Math.PI / 2;
    const right = left.clone();
    right.position.x = 0.12;
    right.rotation.z = -Math.PI / 2;
    group.add(cup, left, right);
  } else if (shape === "medal") {
    const disc = new THREE.Mesh(MEDAL_DISC, mat);
    disc.rotation.x = Math.PI / 2;
    disc.position.y = 0.2;
    const ribbon = new THREE.Mesh(MEDAL_RIBBON, CLOTH);
    ribbon.position.y = 0.34;
    group.add(disc, ribbon);
  } else if (shape === "gem") {
    const gem = new THREE.Mesh(GEM, mat);
    gem.position.y = 0.2;
    group.add(gem);
  } else {
    const star = new THREE.Mesh(STAR, mat);
    star.position.y = 0.2;
    star.rotation.x = Math.PI / 2;
    group.add(star);
  }
  group.traverse((object) => { if ((object as THREE.Mesh).isMesh) (object as THREE.Mesh).castShadow = true; });
  return group;
}

/** A small stone dais in the village square that shows a trophy for each earned category. */
export class TrophyHall {
  readonly group = new THREE.Group();
  private readonly shelf = new THREE.Group();
  private spot: { x: number; z: number } | null = null;
  private spinners: THREE.Object3D[] = [];
  private disposed = false;
  private pending: HallTrophy[] = [];

  constructor(private readonly ctx: WorldContext, onOpen: () => void) {
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.65, 0.22, 20), STONE);
    dais.position.y = 0.11;
    const step = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.25, 0.1, 20), DARK_STONE);
    step.position.y = 0.27;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.6, 10), DARK_STONE);
    column.position.y = 0.55;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 6), WOOD);
    pole.position.set(1.35, 1.15, 0);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.8), CLOTH);
    banner.position.set(1.35, 1.75, 0.02);
    banner.rotation.y = Math.PI / 2;
    this.group.add(dais, step, column, pole, banner, this.shelf);
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; }
    });
    const place = this.findSpot();
    if (place) {
      this.spot = place;
      const ground = ctx.nav.groundAt(place.x, place.z, 0);
      this.group.position.set(place.x, ground, place.z);
      this.group.rotation.y = Math.atan2(ctx.center.x - place.x, ctx.center.z - place.z);
      ctx.scene.add(this.group);
      setExtraBlockers(ctx.nav, "trophy-hall", solidBoxTriangles(place.x, place.z, 3, 3, ground, ground + 1.1));
    }
    ctx.onClick(({ ground }) => {
      if (!this.spot || !ground || Math.hypot(ground.x - this.spot.x, ground.z - this.spot.z) > 1.9) return false;
      onOpen();
      return true;
    });
  }

  private findSpot() {
    const { ctx } = this;
    return ctx.nav.bestCellNear(ctx.center.x, ctx.center.z, 1.5, 9, (point) => {
      const cell = ctx.nav.index(point.x, point.z);
      if (cell >= 0 && ctx.nav.pathMask[cell]) return Infinity;
      const fromCentre = Math.hypot(point.x - ctx.center.x, point.z - ctx.center.z);
      if (fromCentre < 2.5) return Infinity;
      return Math.abs(fromCentre - 4.5);
    }) ?? ctx.nav.bestCellNear(ctx.center.x, ctx.center.z, 1.0, 12, (point) => {
      const cell = ctx.nav.index(point.x, point.z);
      return cell >= 0 && ctx.nav.pathMask[cell] ? Infinity : Math.hypot(point.x - ctx.center.x, point.z - ctx.center.z);
    });
  }

  /** Earned trophies sit on the dais; unearned categories are not shown. */
  setTrophies(list: HallTrophy[]) {
    this.pending = list;
    if (this.disposed) return;
    this.shelf.children.slice().forEach((child) => this.shelf.remove(child));
    this.spinners = [];
    const earned = list.filter((item) => item.tier);
    const seats = trophySeats(earned.length);
    earned.forEach((item, index) => {
      const seat = seats[index];
      if (!seat) return;
      const trophy = buildTrophy(item.category, item.tier);
      trophy.position.set(seat.x, seat.y, seat.z);
      trophy.userData.baseY = seat.y;
      trophy.userData.phase = index;
      this.shelf.add(trophy);
      if (item.tier === "platinum" || item.tier === "gold") this.spinners.push(trophy);
    });
  }

  update(_delta: number, now: number) {
    this.spinners.forEach((trophy) => {
      trophy.rotation.y = now * 0.8 + trophy.userData.phase;
    });
  }

  get entries() {
    return this.pending;
  }

  dispose() {
    this.disposed = true;
    this.group.removeFromParent();
  }
}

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

export const CATEGORY_COLOR: Record<TrophyCategory, number> = {
  Agents: 0x2f4f8c, Commits: 0x3d7a4a, Sessions: 0x6a4a8c, Reviews: 0x8c2f2f, Spend: 0xc79a2a, Village: 0x2f7f86, Quirky: 0xb5602f, Harnesses: 0x5a6670, Focus: 0xd4543a,
};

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

/** Banners keep at least this far from each other so they read as spread over the village, not a cluster. */
export const BANNER_SPACING = 4.2;

/**
 * Where the nth trophy banner would like to stand, as an offset from the village centre: golden-angle steps round the
 * map with the distance cycling through four rings, so any number of banners ends up evenly scattered.
 */
export function bannerTarget(index: number): { x: number; z: number } {
  const angle = 0.5 + index * 2.399963;
  const radius = 6 + (index % 4) * 3.4;
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
}

const BANNER_POLE = new THREE.CylinderGeometry(0.025, 0.035, 1.9, 6);
const BANNER_CLOTH = new THREE.PlaneGeometry(0.44, 0.8, 1, 3);
const BANNER_FINIAL = new THREE.SphereGeometry(0.055, 8, 6);
const BANNER_TRIM = new THREE.PlaneGeometry(0.44, 0.07);
const bannerMaterials = new Map<string, THREE.MeshStandardMaterial>();

function bannerMaterial(color: number, glow = false, double = false) {
  const key = `${color}:${glow}:${double}`;
  let found = bannerMaterials.get(key);
  if (!found) {
    found = new THREE.MeshStandardMaterial({
      color, roughness: glow ? 0.35 : 0.85, metalness: glow ? 0.8 : 0, side: double ? THREE.DoubleSide : THREE.FrontSide,
      emissive: glow ? color : 0x000000, emissiveIntensity: glow ? 0.25 : 1,
    });
    bannerMaterials.set(key, found);
  }
  return found;
}

/** A small standard for one earned trophy: cloth in the category colour, a trim and finial in the tier metal. */
export function buildTrophyBanner(category: TrophyCategory, tier: TrophyTier): THREE.Group {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(BANNER_POLE, bannerMaterial(0x5c4129));
  pole.position.y = 0.95;
  const finial = new THREE.Mesh(BANNER_FINIAL, bannerMaterial(TIER_COLOR[tier], tier === "platinum" || tier === "gold"));
  finial.position.y = 1.95;
  const sway = new THREE.Group();
  sway.name = "banner-cloth";
  sway.position.set(0.24, 1.78, 0);
  const cloth = new THREE.Mesh(BANNER_CLOTH, bannerMaterial(CATEGORY_COLOR[category], false, true));
  cloth.position.y = -0.4;
  const trim = new THREE.Mesh(BANNER_TRIM, bannerMaterial(TIER_COLOR[tier], tier === "platinum", true));
  trim.position.y = -0.04;
  trim.position.z = 0.003;
  sway.add(cloth, trim);
  group.add(pole, finial, sway);
  group.traverse((object) => { if ((object as THREE.Mesh).isMesh) (object as THREE.Mesh).castShadow = true; });
  return group;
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
  private readonly banners = new THREE.Group();
  private readonly bannerSlot = new Map<string, number>();
  private readonly bannerSpots = new Map<number, { x: number; y: number; z: number }>();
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
    ctx.scene.add(this.banners);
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

  /** Open ground for banner `index`, near its target round the village; remembered so a banner stays put once raised. */
  private spotFor(index: number) {
    const { ctx } = this;
    const kept = this.bannerSpots.get(index);
    if (kept && ctx.nav.isWalkable(kept.x, kept.z, 0.35)) return kept;
    const others = [...this.bannerSpots.entries()].filter(([key]) => key !== index).map(([, spot]) => spot);
    const target = bannerTarget(index);
    const wantedX = ctx.center.x + target.x;
    const wantedZ = ctx.center.z + target.z;
    const found = ctx.nav.bestCellNear(wantedX, wantedZ, 0.45, 5, (point) => {
      const cell = ctx.nav.index(point.x, point.z);
      if (cell < 0 || ctx.nav.pathMask[cell]) return Infinity;
      if (Math.hypot(point.x - ctx.center.x, point.z - ctx.center.z) < 3) return Infinity;
      if (this.spot && Math.hypot(point.x - this.spot.x, point.z - this.spot.z) < 2.4) return Infinity;
      if (others.some((other) => Math.hypot(point.x - other.x, point.z - other.z) < BANNER_SPACING)) return Infinity;
      return Math.hypot(point.x - wantedX, point.z - wantedZ);
    });
    if (!found) return null;
    const spot = { x: found.x, y: ctx.nav.groundAt(found.x, found.z, 0), z: found.z };
    this.bannerSpots.set(index, spot);
    return spot;
  }

  /** Earned trophies sit on the dais; unearned categories are not shown. */
  setTrophies(list: HallTrophy[]) {
    this.pending = list;
    if (this.disposed) return;
    this.shelf.children.slice().forEach((child) => this.shelf.remove(child));
    this.spinners = [];
    const earned = list.filter((item) => item.tier);
    this.setBanners(earned);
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

  /** One banner per earned trophy, scattered round the village; if the ground has no free spot left, that banner is skipped. */
  private setBanners(earned: HallTrophy[]) {
    this.banners.children.slice().forEach((child) => this.banners.remove(child));
    earned.forEach((item, index) => {
      if (!this.bannerSlot.has(item.id)) this.bannerSlot.set(item.id, this.bannerSlot.size);
      const spot = item.tier ? this.spotFor(this.bannerSlot.get(item.id)!) : null;
      if (!spot || !item.tier) return;
      const banner = buildTrophyBanner(item.category, item.tier);
      banner.position.set(spot.x, spot.y, spot.z);
      banner.rotation.y = Math.atan2(this.ctx.center.x - spot.x, this.ctx.center.z - spot.z);
      banner.userData.phase = index * 1.7;
      this.banners.add(banner);
    });
  }

  update(_delta: number, now: number) {
    this.banners.children.forEach((banner) => {
      const cloth = banner.getObjectByName("banner-cloth");
      if (cloth) cloth.rotation.y = Math.sin(now * 1.5 + (banner.userData.phase as number)) * 0.22;
    });
    this.spinners.forEach((trophy) => {
      trophy.rotation.y = now * 0.8 + trophy.userData.phase;
    });
  }

  /** Where the dais stands, if it found room. */
  get position() {
    return this.spot;
  }

  get entries() {
    return this.pending;
  }

  dispose() {
    this.disposed = true;
    this.group.removeFromParent();
    this.banners.removeFromParent();
  }
}

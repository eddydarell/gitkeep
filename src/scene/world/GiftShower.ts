import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { GIFT_MODEL } from "../AssetRegistry";
import type { Particles } from "../fx/Particles";
import type { Vec2 } from "../nav/NavGrid";

/** Hue shifts for the wrapping paper, so the shower is more than one colour. */
const HUE_SHIFTS = [0, 0.08, 0.33, 0.52, 0.72, 0.9];
const MODEL_CENTER = 0.6;
const MODEL_WIDTH = 0.86;
const MAX_GIFTS = 60;

export interface GiftPlan {
  x: number;
  z: number;
  /** Height above the ground where the gift appears. */
  height: number;
  /** Width in world units. */
  size: number;
  variant: number;
  /** Fall speed in units per second. */
  fall: number;
  sway: number;
  swayRate: number;
  phase: number;
  spin: { x: number; y: number; z: number };
  /** Seconds before the gift appears, so they rain down over a moment instead of all at once. */
  delay: number;
  /** Seconds the gift lies on the ground before it vanishes. */
  rest: number;
}

/** Decides where and how every gift falls. Pure, so it can be tested without a scene. */
export function planGifts(random: () => number, count: number, around: Vec2): GiftPlan[] {
  return Array.from({ length: count }, () => {
    const angle = random() * Math.PI * 2;
    const reach = Math.sqrt(random()) * 5.5;
    return {
      x: around.x + Math.cos(angle) * reach,
      z: around.z + Math.sin(angle) * reach,
      height: 5 + random() * 3,
      size: 0.28 + Math.pow(random(), 1.6) * 0.67,
      variant: Math.floor(random() * HUE_SHIFTS.length),
      fall: 1.6 + random() * 1,
      sway: 0.2 + random() * 0.5,
      swayRate: 0.9 + random() * 1.4,
      phase: random() * Math.PI * 2,
      spin: { x: (random() - 0.5) * 2.2, y: (random() - 0.5) * 3, z: (random() - 0.5) * 2.2 },
      delay: random() * 1.4,
      rest: 0.9 + random() * 0.9,
    };
  });
}

interface Gift {
  holder: THREE.Group;
  plan: GiftPlan;
  scale: number;
  groundY: number;
  age: number;
  landedAt: number | null;
  x: number;
  z: number;
}

interface Deps {
  scene: THREE.Object3D;
  load: (path: string) => Promise<GLTF>;
  groundAt: (x: number, z: number) => number;
  random: () => number;
  sparks: Particles;
}

const VANISH_SECONDS = 0.45;

/** Gifts that tumble down like snow, settle for a moment and then vanish in a puff of sparkles. */
export class GiftShower {
  private variants: THREE.Object3D[] | null = null;
  private loading: Promise<void> | null = null;
  private readonly gifts: Gift[] = [];
  private disposed = false;
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(private readonly deps: Deps) {}

  /** Starts loading the model so the first shower is instant. */
  preload() {
    void this.ensureLoaded();
  }

  get count() {
    return this.gifts.length;
  }

  async drop(around: Vec2, count = 24) {
    await this.ensureLoaded();
    const variants = this.variants;
    if (!variants || this.disposed) return;
    const room = Math.max(0, MAX_GIFTS - this.gifts.length);
    planGifts(this.deps.random, Math.min(count, room), around).forEach((plan) => {
      const inner = variants[plan.variant].clone();
      inner.position.set(0, -MODEL_CENTER, 0);
      const holder = new THREE.Group();
      holder.add(inner);
      const scale = plan.size / MODEL_WIDTH;
      holder.scale.setScalar(scale);
      holder.visible = false;
      holder.rotation.set(plan.phase, plan.phase * 2, plan.phase * 0.5);
      this.deps.scene.add(holder);
      this.gifts.push({
        holder, plan, scale, groundY: this.deps.groundAt(plan.x, plan.z), age: 0, landedAt: null, x: plan.x, z: plan.z,
      });
    });
  }

  update(delta: number) {
    for (let index = this.gifts.length - 1; index >= 0; index -= 1) {
      const gift = this.gifts[index];
      const { plan, holder } = gift;
      gift.age += delta;
      const flying = gift.age - plan.delay;
      if (flying < 0) continue;
      holder.visible = true;

      if (gift.landedAt === null) {
        const fallen = plan.fall * flying;
        const top = gift.groundY + MODEL_CENTER * gift.scale;
        const y = gift.groundY + plan.height - fallen;
        gift.x = plan.x + Math.sin(flying * plan.swayRate + plan.phase) * plan.sway;
        gift.z = plan.z + Math.cos(flying * plan.swayRate * 0.8 + plan.phase) * plan.sway * 0.6;
        holder.position.set(gift.x, Math.max(top, y + MODEL_CENTER * gift.scale), gift.z);
        holder.rotation.x += plan.spin.x * delta;
        holder.rotation.y += plan.spin.y * delta;
        holder.rotation.z += plan.spin.z * delta;
        if (y + MODEL_CENTER * gift.scale <= top) gift.landedAt = gift.age;
        continue;
      }

      const settle = Math.min(1, delta * 9);
      holder.rotation.x -= holder.rotation.x * settle;
      holder.rotation.z -= holder.rotation.z * settle;
      const lying = gift.age - gift.landedAt;
      const vanishing = (lying - plan.rest) / VANISH_SECONDS;
      if (vanishing >= 1) {
        const at = holder.position.clone();
        this.deps.sparks.burst(at, 8, {
          velocity: new THREE.Vector3(0, 1.4, 0), spread: 1.6, life: 0.6, size: 0.12, color: 0xffe08a, gravity: 1.5,
        });
        holder.removeFromParent();
        this.gifts.splice(index, 1);
        continue;
      }
      if (vanishing > 0) holder.scale.setScalar(Math.max(0.001, gift.scale * (1 - vanishing * vanishing)));
    }
  }

  dispose() {
    this.disposed = true;
    this.gifts.forEach((gift) => gift.holder.removeFromParent());
    this.gifts.length = 0;
    this.geometries.forEach((geometry) => geometry.dispose());
    this.geometries.length = 0;
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loading) {
      this.loading = this.deps.load(GIFT_MODEL).then((gltf) => {
        if (this.disposed) return;
        this.variants = HUE_SHIFTS.map((shift) => this.makeVariant(gltf.scene, shift));
      }).catch(() => undefined);
    }
    return this.loading;
  }

  private makeVariant(source: THREE.Object3D, shift: number): THREE.Object3D {
    const root = source.clone(true);
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      if (shift === 0) return;
      const geometry = mesh.geometry.clone();
      this.geometries.push(geometry);
      mesh.geometry = geometry;
      const colors = geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
      if (!colors) return;
      for (let index = 0; index < colors.count; index += 1) {
        color.setRGB(colors.getX(index), colors.getY(index), colors.getZ(index), THREE.LinearSRGBColorSpace);
        color.getHSL(hsl, THREE.LinearSRGBColorSpace);
        color.setHSL((hsl.h + shift) % 1, hsl.s, hsl.l, THREE.LinearSRGBColorSpace);
        colors.setXYZ(index, color.r, color.g, color.b);
      }
      colors.needsUpdate = true;
    });
    return root;
  }
}

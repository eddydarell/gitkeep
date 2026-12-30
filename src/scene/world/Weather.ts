import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import { PUDDLE_MODELS } from "../AssetRegistry";
import type { Particles } from "../fx/Particles";
import type { NavGrid, Vec2 } from "../nav/NavGrid";
import type { Puddle } from "./context";

export type WeatherMode = "clear" | "rain" | "auto" | "live";
export type WeatherKind = "clear" | "partlyCloudy" | "overcast" | "mist" | "fog" | "drizzle" | "rain" | "snow" | "hail" | "thunderstorm";

export interface WeatherConditions {
  kind: WeatherKind;
  intensity: number;
  cloudCover: number;
  thunderstorm: boolean;
}

/** Seconds of clear weather between automatic showers. */
export function showerGap(random: () => number): number {
  return 360 + random() * 360;
}

/** Seconds an automatic shower lasts. */
export function showerLength(random: () => number): number {
  return 150 + random() * 100;
}

/** Seconds until the next lightning strike. */
export function strikeGap(random: () => number): number {
  return 6 + random() * 12;
}

const smooth = (value: number) => value * value * (3 - 2 * value);
const DROPS = 2400;
const BOX = { x: 64, y: 28, z: 64 };
const FALL = 24;

interface PuddleVisual {
  puddle: Puddle;
  group: THREE.Group;
  /** A plain disc that stands in until the water-blob model loads. */
  disc: THREE.Mesh | null;
  rings: THREE.Mesh[];
}

interface WeatherDeps {
  scene: THREE.Scene;
  nav: NavGrid;
  sparks: Particles;
  center: Vec2;
  random: () => number;
  load: (path: string) => Promise<GLTF>;
  onThunder: (distance: number) => void;
}

/** Rain, puddles and lightning. Reports when it starts or stops raining so the village can react. */
export class Weather {
  mode: WeatherMode = "clear";
  kind: WeatherKind = "clear";
  intensity = 0;
  cloudCover = 0;
  fog = 0;
  snowfall = 0;
  hail = 0;
  thunderstorm = false;
  /** How hard it is raining, 0 to 1, easing in and out. */
  amount = 0;
  /** Brief brightness of a lightning strike, 0 to 1. */
  flash = 0;
  /** How full the puddles are; they linger a while after the rain stops. */
  wetness = 0;
  readonly puddles: Puddle[] = [];

  private disposed = false;
  private raining = false;
  private showerEndsAt = 0;
  private nextShowerAt = Infinity;
  private strikeIn = 8;
  private liveConditions: WeatherConditions | null = null;
  private pendingStrikes: number[] = [];
  private thunderQueue: Array<{ at: number; distance: number }> = [];
  private time = 0;
  private readonly streaks: THREE.LineSegments;
  private readonly positions: Float32Array;
  private readonly speeds: Float32Array;
  private readonly streakMaterial: THREE.LineBasicMaterial;
  private readonly hailstones: THREE.InstancedMesh;
  private readonly hailPositions: Float32Array;
  private readonly hailSpeeds: Float32Array;
  private readonly hailSizes: Float32Array;
  private readonly hailDummy = new THREE.Object3D();
  private readonly visuals: PuddleVisual[] = [];
  private readonly boltLayer = new THREE.Group();
  private bolt: { line: THREE.Line; age: number } | null = null;
  private readonly discMaterial = new THREE.MeshStandardMaterial({
    color: 0x2f4558, roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  private readonly ringMaterial = new THREE.MeshBasicMaterial({
    color: 0xcfe3f5, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });

  constructor(private readonly deps: WeatherDeps) {
    this.positions = new Float32Array(DROPS * 6);
    this.speeds = new Float32Array(DROPS);
    for (let index = 0; index < DROPS; index += 1) {
      this.positions[index * 6] = (Math.random() - 0.5) * BOX.x;
      this.positions[index * 6 + 1] = Math.random() * BOX.y;
      this.positions[index * 6 + 2] = (Math.random() - 0.5) * BOX.z;
      this.speeds[index] = FALL * (0.85 + Math.random() * 0.3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.streakMaterial = new THREE.LineBasicMaterial({ color: 0xb4cde6, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.streaks = new THREE.LineSegments(geometry, this.streakMaterial);
    this.streaks.frustumCulled = false;
    this.streaks.visible = false;
    this.streaks.renderOrder = 7;
    const hailCount = 220;
    this.hailPositions = new Float32Array(hailCount * 3);
    this.hailSpeeds = new Float32Array(hailCount);
    this.hailSizes = new Float32Array(hailCount);
    for (let index = 0; index < hailCount; index += 1) {
      this.hailPositions[index * 3] = (deps.random() - 0.5) * BOX.x;
      this.hailPositions[index * 3 + 1] = deps.random() * BOX.y;
      this.hailPositions[index * 3 + 2] = (deps.random() - 0.5) * BOX.z;
      this.hailSpeeds[index] = 18 + deps.random() * 10;
      this.hailSizes[index] = 0.055 + deps.random() * 0.055;
    }
    const hailMaterial = new THREE.MeshStandardMaterial({ color: 0xd9e7f4, roughness: 0.22, metalness: 0.08, transparent: true, opacity: 0 });
    this.hailstones = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 5), hailMaterial, hailCount);
    this.hailstones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hailstones.frustumCulled = false;
    this.hailstones.visible = false;
    this.hailstones.renderOrder = 7;
    deps.scene.add(this.streaks, this.hailstones, this.boltLayer);
    this.placePuddles();
  }

  get isRaining() {
    return this.raining;
  }

  setMode(mode: WeatherMode, now: number) {
    this.mode = mode;
    if (mode === "clear") {
      this.nextShowerAt = Infinity;
      this.showerEndsAt = 0;
      this.setConditions({ kind: "clear", intensity: 0, cloudCover: 0, thunderstorm: false });
    } else if (mode === "rain") {
      this.nextShowerAt = Infinity;
      this.showerEndsAt = Infinity;
      this.setConditions({ kind: "rain", intensity: 1, cloudCover: 1, thunderstorm: true });
    } else if (mode === "auto") {
      this.showerEndsAt = this.raining ? now + showerLength(this.deps.random) : 0;
      this.nextShowerAt = this.raining ? Infinity : now + 25 + this.deps.random() * 40;
      this.setConditions(this.raining
        ? { kind: "rain", intensity: 1, cloudCover: 1, thunderstorm: true }
        : { kind: "clear", intensity: 0, cloudCover: 0, thunderstorm: false });
    } else {
      this.nextShowerAt = Infinity;
      this.showerEndsAt = 0;
      this.applyLiveConditions();
    }
  }

  setLiveConditions(conditions: WeatherConditions | null) {
    this.liveConditions = conditions;
    if (this.mode === "live") this.applyLiveConditions();
  }

  private applyLiveConditions() {
    this.setConditions(this.liveConditions ?? { kind: "clear", intensity: 0, cloudCover: 0, thunderstorm: false });
  }

  private setConditions(conditions: WeatherConditions) {
    this.kind = conditions.kind;
    this.intensity = THREE.MathUtils.clamp(conditions.intensity, 0, 1);
    this.cloudCover = THREE.MathUtils.clamp(conditions.cloudCover, 0, 1);
    this.fog = this.kind === "fog" ? this.intensity : this.kind === "mist" ? this.intensity * 0.5 : 0;
    this.snowfall = this.kind === "snow" ? this.intensity : 0;
    this.hail = this.kind === "hail" ? this.intensity : 0;
    this.thunderstorm = conditions.thunderstorm || this.kind === "thunderstorm";
  }

  /** Starts a shower right now, as an automatic one that ends by itself. */
  forceShower(now: number) {
    this.mode = "auto";
    this.showerEndsAt = now + showerLength(this.deps.random);
    this.nextShowerAt = Infinity;
    this.setConditions({ kind: "rain", intensity: 1, cloudCover: 1, thunderstorm: true });
  }

  /** Returns the new raining state when it changed this frame. */
  update(delta: number, now: number, focus: THREE.Vector3): boolean | null {
    this.time += delta;
    if (this.mode === "auto") {
      if (this.raining && now >= this.showerEndsAt) {
        this.showerEndsAt = 0;
        this.nextShowerAt = now + showerGap(this.deps.random);
        this.setConditions({ kind: "clear", intensity: 0, cloudCover: 0, thunderstorm: false });
      } else if (!this.raining && now >= this.nextShowerAt) {
        this.showerEndsAt = now + showerLength(this.deps.random);
        this.nextShowerAt = Infinity;
        this.setConditions({ kind: "rain", intensity: 1, cloudCover: 1, thunderstorm: true });
      }
    }
    const changed = this.syncRaining(now);

    const target = this.raining ? (this.kind === "drizzle" ? Math.max(0.3, 0.55 * this.intensity) : this.intensity) : 0;
    this.amount += Math.sign(target - this.amount) * Math.min(Math.abs(target - this.amount), delta * 0.35);
    const rate = this.raining ? 0.22 * Math.max(0.3, this.amount) : -0.035;
    this.wetness = THREE.MathUtils.clamp(this.wetness + rate * delta, 0, 1);

    this.updateStreaks(delta, focus);
    this.updateHail(delta, focus);
    this.updatePuddles();
    this.updateLightning(delta, now, focus);
    return changed;
  }

  private syncRaining(now: number): boolean | null {
    const wanted = this.mode === "rain" ||
      (this.mode === "auto" && this.showerEndsAt > 0 && now < this.showerEndsAt) ||
      (this.mode === "live" && ["drizzle", "rain", "hail", "thunderstorm"].includes(this.kind));
    if (wanted === this.raining) return null;
    this.raining = wanted;
    this.strikeIn = 3 + this.deps.random() * 5;
    return wanted;
  }

  private placePuddles() {
    const { nav, random, center } = this.deps;
    const wanted = 12;
    for (let attempt = 0; attempt < 160 && this.puddles.length < wanted; attempt += 1) {
      const radius = 0.7 + random() * 0.8;
      const spot = nav.randomCell(random, radius, (point) =>
        Math.hypot(point.x - center.x, point.z - center.z) < 17 &&
        this.puddles.every((other) => Math.hypot(other.x - point.x, other.z - point.z) > other.radius + radius + 2.6), 20);
      if (!spot) continue;
      this.puddles.push({ x: spot.x, z: spot.z, radius });
    }
    this.puddles.forEach((puddle) => {
      const group = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CircleGeometry(puddle.radius, 28), this.discMaterial);
      disc.rotation.x = -Math.PI / 2;
      disc.scale.set(1, 1 + (random() - 0.5) * 0.5, 1);
      disc.receiveShadow = true;
      group.add(disc);
      const rings: THREE.Mesh[] = [];
      for (let index = 0; index < 2; index += 1) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 28), this.ringMaterial);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.004;
        group.add(ring);
        rings.push(ring);
      }
      group.position.set(puddle.x, nav.groundAt(puddle.x, puddle.z, 0) + 0.035, puddle.z);
      group.visible = false;
      this.deps.scene.add(group);
      this.visuals.push({ puddle, group, disc, rings });
    });
    void this.useBlobModels();
  }

  /** Swaps the stand-in discs for the water-blob models, each at a random turn and size. */
  private async useBlobModels() {
    let blobs: GLTF[];
    try {
      blobs = await Promise.all(PUDDLE_MODELS.map((path) => this.deps.load(path)));
    } catch {
      return;
    }
    if (this.disposed) return;
    const { random } = this.deps;
    this.visuals.forEach((visual, index) => {
      const model = cloneSkeleton(blobs[index % blobs.length].scene);
      model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.material = this.discMaterial;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
      });
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      const scale = (visual.puddle.radius * 2) / Math.max(size.x, size.z, 0.01);
      model.scale.set(scale, Math.max(scale, 0.5), scale * (0.8 + random() * 0.4));
      model.position.set(-centre.x * scale, -box.min.y * model.scale.y, -centre.z * model.scale.z);
      const holder = new THREE.Group();
      holder.rotation.y = random() * Math.PI * 2;
      holder.add(model);
      visual.group.add(holder);
      if (visual.disc) {
        visual.disc.removeFromParent();
        visual.disc.geometry.dispose();
        visual.disc = null;
      }
    });
  }

  private updateStreaks(delta: number, focus: THREE.Vector3) {
    const amount = smooth(this.amount);
    this.streaks.visible = amount > 0.02;
    if (!this.streaks.visible) return;
    this.streakMaterial.opacity = 0.4 * amount;
    this.streaks.position.set(focus.x, 0, focus.z);
    const slant = 0.14;
    for (let index = 0; index < DROPS; index += 1) {
      const base = index * 6;
      const drop = this.speeds[index] * delta;
      this.positions[base + 1] -= drop;
      this.positions[base] -= drop * slant;
      if (this.positions[base + 1] < 0) {
        this.positions[base + 1] += BOX.y;
        this.positions[base] = (Math.random() - 0.5) * BOX.x;
        this.positions[base + 2] = (Math.random() - 0.5) * BOX.z;
        if (Math.random() < 0.5 * amount) this.splash(focus.x + this.positions[base], focus.z + this.positions[base + 2]);
      }
      const length = 0.55 + this.speeds[index] * 0.012;
      this.positions[base + 3] = this.positions[base] + length * slant;
      this.positions[base + 4] = this.positions[base + 1] + length;
      this.positions[base + 5] = this.positions[base + 2];
    }
    this.streaks.geometry.getAttribute("position").needsUpdate = true;
  }

  private updateHail(delta: number, focus: THREE.Vector3) {
    this.hailstones.visible = this.hail > 0.02;
    if (!this.hailstones.visible) return;
    (this.hailstones.material as THREE.MeshStandardMaterial).opacity = 0.9 * smooth(this.hail);
    this.hailstones.position.set(focus.x, 0, focus.z);
    for (let index = 0; index < this.hailSpeeds.length; index += 1) {
      const base = index * 3;
      this.hailPositions[base + 1] -= this.hailSpeeds[index] * delta;
      this.hailPositions[base] -= delta * 1.4;
      if (this.hailPositions[base + 1] < 0) {
        if (this.deps.random() < 0.08) this.splash(focus.x + this.hailPositions[base], focus.z + this.hailPositions[base + 2]);
        this.hailPositions[base + 1] = BOX.y;
        this.hailPositions[base] = (this.deps.random() - 0.5) * BOX.x;
        this.hailPositions[base + 2] = (this.deps.random() - 0.5) * BOX.z;
      }
      this.hailDummy.position.set(this.hailPositions[base], this.hailPositions[base + 1], this.hailPositions[base + 2]);
      this.hailDummy.scale.setScalar(this.hailSizes[index]);
      this.hailDummy.updateMatrix();
      this.hailstones.setMatrixAt(index, this.hailDummy.matrix);
    }
    this.hailstones.instanceMatrix.needsUpdate = true;
  }

  private splash(x: number, z: number) {
    const { nav, sparks } = this.deps;
    if (!nav.isWalkable(x, z, 0.05)) return;
    sparks.emit({
      position: new THREE.Vector3(x, nav.groundAt(x, z, 0) + 0.05, z),
      velocity: new THREE.Vector3(0, 1.1, 0), spread: 0.9, life: 0.22, size: 0.06, color: 0xdce9f5, gravity: 7,
    });
  }

  private updatePuddles() {
    const level = smooth(this.wetness);
    this.discMaterial.opacity = 0.78 * level;
    const rippling = this.amount > 0.2;
    this.ringMaterial.opacity = rippling ? 0.5 * smooth(this.amount) : 0;
    this.visuals.forEach((visual, index) => {
      visual.group.visible = level > 0.01;
      if (!visual.group.visible) return;
      visual.group.scale.setScalar(0.35 + 0.65 * level);
      visual.rings.forEach((ring, ringIndex) => {
        const t = ((this.time * 0.55 + index * 0.37 + ringIndex * 0.5) % 1);
        ring.scale.setScalar(Math.max(0.05, t * visual.puddle.radius * 0.95));
        ring.visible = rippling && t > 0.02;
      });
    });
  }

  private updateLightning(delta: number, now: number, focus: THREE.Vector3) {
    this.flash *= Math.exp(-delta * 9);
    if (this.flash < 0.01) this.flash = 0;
    if (this.bolt) {
      this.bolt.age += delta;
      const material = this.bolt.line.material as THREE.LineBasicMaterial;
      material.opacity = Math.max(0, 1 - this.bolt.age / 0.22) * (Math.random() < 0.7 ? 1 : 0.4);
      if (this.bolt.age > 0.22) this.clearBolt();
    }
    for (let index = this.pendingStrikes.length - 1; index >= 0; index -= 1) {
      this.pendingStrikes[index] -= delta;
      if (this.pendingStrikes[index] <= 0) {
        this.pendingStrikes.splice(index, 1);
        this.flash = Math.max(this.flash, 0.7);
      }
    }
    for (let index = this.thunderQueue.length - 1; index >= 0; index -= 1) {
      if (now >= this.thunderQueue[index].at) {
        this.deps.onThunder(this.thunderQueue[index].distance);
        this.thunderQueue.splice(index, 1);
      }
    }
    if (this.amount < 0.6 || !this.raining || (this.mode === "live" && !this.thunderstorm)) return;
    this.strikeIn -= delta;
    if (this.strikeIn > 0) return;
    this.strikeIn = strikeGap(this.deps.random);
    this.strike(focus, now);
  }

  /** A lightning flash with a jagged bolt on the horizon, then a rumble delayed by its distance. */
  strike(focus: THREE.Vector3, now: number) {
    const { random } = this.deps;
    this.flash = 1;
    if (random() < 0.5) this.pendingStrikes.push(0.1 + random() * 0.1);
    const angle = random() * Math.PI * 2;
    const distance = 26 + random() * 34;
    const x = focus.x + Math.cos(angle) * distance;
    const z = focus.z + Math.sin(angle) * distance;
    this.clearBolt();
    const points: THREE.Vector3[] = [];
    const top = 46;
    const segments = 14;
    let px = x + (random() - 0.5) * 6;
    let pz = z + (random() - 0.5) * 6;
    for (let index = 0; index <= segments; index += 1) {
      const t = index / segments;
      points.push(new THREE.Vector3(px, top * (1 - t), pz));
      px += (x - px) * 0.25 + (random() - 0.5) * 3.2 * (1 - t * 0.4);
      pz += (z - pz) * 0.25 + (random() - 0.5) * 3.2 * (1 - t * 0.4);
    }
    const material = new THREE.LineBasicMaterial({ color: 0xe8efff, transparent: true, opacity: 1, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
    line.frustumCulled = false;
    line.renderOrder = 8;
    this.boltLayer.add(line);
    this.bolt = { line, age: 0 };
    this.thunderQueue.push({ at: now + distance / 34, distance });
  }

  private clearBolt() {
    if (!this.bolt) return;
    this.bolt.line.removeFromParent();
    this.bolt.line.geometry.dispose();
    (this.bolt.line.material as THREE.Material).dispose();
    this.bolt = null;
  }

  dispose() {
    this.disposed = true;
    this.clearBolt();
    this.streaks.removeFromParent();
    this.streaks.geometry.dispose();
    this.streakMaterial.dispose();
    this.hailstones.removeFromParent();
    this.hailstones.geometry.dispose();
    (this.hailstones.material as THREE.Material).dispose();
    this.boltLayer.removeFromParent();
    this.visuals.forEach((visual) => {
      visual.group.removeFromParent();
      visual.disc?.geometry.dispose();
      visual.rings.forEach((ring) => ring.geometry.dispose());
    });
    this.discMaterial.dispose();
    this.ringMaterial.dispose();
  }
}

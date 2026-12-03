import * as THREE from "three";
import type { Vec2 } from "../nav/NavGrid";

export interface CinematicHost {
  camera: THREE.PerspectiveCamera;
  center(): Vec2;
  landmark(name: string): Vec2 | null;
  groundAt(x: number, z: number): number;
  /** Characters worth following: walking villagers and agents. */
  candidates(): Array<{ id: string; position: THREE.Vector3 }>;
  /** Where an actor is now, or null if it is gone. */
  where(id: string): THREE.Vector3 | null;
}

type ShotKind = "orbit" | "follow" | "vantage" | "low";

interface Shot {
  kind: ShotKind;
  duration: number;
  age: number;
  from: { pos: THREE.Vector3; look: THREE.Vector3 };
  /** Writes the shot's ideal camera pose at `age` seconds. */
  pose: (age: number, pos: THREE.Vector3, look: THREE.Vector3) => boolean;
}

const BLEND = 3;
const VANTAGES = ["chapel", "windmill", "tavern", "well", "watchtower", "gate", "blacksmith", "house-two-story", "cottage-small", "market-stall"];
const WEIGHTS: Record<ShotKind, number> = { orbit: 25, follow: 32, vantage: 28, low: 15 };

const smooth = (t: number) => t * t * (3 - 2 * t);
const rand = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * A slow, film-like camera: it drifts round the village, sometimes follows a villager or agent, and sometimes holds a
 * chosen angle on a landmark. Shots blend into each other, so the camera never jumps.
 */
export class Cinematic {
  active = false;
  private shot: Shot | null = null;
  private last: ShotKind | null = null;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly want = new THREE.Vector3();
  private readonly wantLook = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();

  constructor(private readonly host: CinematicHost) {}

  /** The point the camera is looking at, so the orbit controls can take over without a jump. */
  get target() {
    return this.look;
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.pos.copy(this.host.camera.position);
    this.look.copy(this.currentLookFallback());
    this.shot = null;
  }

  stop() {
    this.active = false;
    this.shot = null;
  }

  private currentLookFallback() {
    const direction = new THREE.Vector3();
    this.host.camera.getWorldDirection(direction);
    const { center } = this.host;
    const c = center();
    const ground = new THREE.Vector3(c.x, 1, c.z);
    return ground.lengthSq() ? ground : this.host.camera.position.clone().addScaledVector(direction, 20);
  }

  /** Cuts to a character for `seconds`, then carries on with the usual shots. */
  follow(id: string, seconds: number) {
    if (!this.active || !this.host.where(id)) return;
    this.begin(this.followShot(id, seconds));
  }

  private pick(): ShotKind {
    const kinds = (Object.keys(WEIGHTS) as ShotKind[]).filter((kind) => kind !== this.last);
    let roll = Math.random() * kinds.reduce((sum, kind) => sum + WEIGHTS[kind], 0);
    for (const kind of kinds) {
      roll -= WEIGHTS[kind];
      if (roll <= 0) return kind;
    }
    return "orbit";
  }

  private begin(shot: Shot) {
    shot.from.pos.copy(this.pos);
    shot.from.look.copy(this.look);
    this.last = shot.kind;
    this.shot = shot;
  }

  private next() {
    const kind = this.pick();
    const shot = kind === "follow" ? this.randomFollow() : kind === "vantage" ? this.vantageShot() : kind === "low" ? this.lowShot() : this.orbitShot();
    this.begin(shot ?? this.orbitShot());
  }

  private base(kind: ShotKind, duration: number, pose: Shot["pose"]): Shot {
    return { kind, duration, age: 0, from: { pos: new THREE.Vector3(), look: new THREE.Vector3() }, pose };
  }

  private orbitShot(): Shot {
    const c = this.host.center();
    const radius = rand(26, 36);
    const height = rand(14, 22);
    const angle = Math.random() * Math.PI * 2;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.035, 0.06);
    return this.base("orbit", rand(14, 20), (age, pos, look) => {
      const a = angle + speed * age;
      const r = radius + Math.sin(age * 0.2) * 1.5;
      pos.set(c.x + Math.cos(a) * r, this.host.groundAt(c.x, c.z) + height, c.z + Math.sin(a) * r);
      look.set(c.x, 1.6, c.z);
      return true;
    });
  }

  private lowShot(): Shot {
    const c = this.host.center();
    const radius = rand(20, 27);
    const angle = Math.random() * Math.PI * 2;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.03, 0.05);
    return this.base("low", rand(10, 14), (age, pos, look) => {
      const a = angle + speed * age;
      pos.set(c.x + Math.cos(a) * radius, this.host.groundAt(c.x, c.z) + 8.5 + age * 0.12, c.z + Math.sin(a) * radius);
      look.set(c.x, 4.5, c.z);
      return true;
    });
  }

  private vantageShot(): Shot | null {
    const names = VANTAGES.filter((name) => this.host.landmark(name)).sort(() => Math.random() - 0.5);
    const spot = names.length ? this.host.landmark(names[0]) : null;
    if (!spot) return null;
    const radius = rand(14, 19);
    const height = rand(7, 11);
    const angle = Math.random() * Math.PI * 2;
    const drift = (Math.random() < 0.5 ? -1 : 1) * 0.02;
    const duration = rand(9, 13);
    return this.base("vantage", duration, (age, pos, look) => {
      const a = angle + drift * age;
      const r = radius * (1 - 0.12 * Math.min(1, age / duration));
      const ground = this.host.groundAt(spot.x, spot.z);
      pos.set(spot.x + Math.cos(a) * r, ground + height, spot.z + Math.sin(a) * r);
      look.set(spot.x, ground + 3, spot.z);
      return true;
    });
  }

  private followShot(id: string, seconds: number): Shot {
    const radius = rand(10, 13);
    const height = rand(7, 9);
    const angle = Math.random() * Math.PI * 2;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.05, 0.08);
    return this.base("follow", seconds, (age, pos, look) => {
      const at = this.host.where(id);
      if (!at) return false;
      const a = angle + speed * age;
      pos.set(at.x + Math.cos(a) * radius, at.y + height, at.z + Math.sin(a) * radius);
      look.set(at.x, at.y + 1.1, at.z);
      return true;
    });
  }

  private randomFollow(): Shot | null {
    const list = this.host.candidates();
    if (!list.length) return null;
    return this.followShot(list[Math.floor(Math.random() * list.length)].id, rand(10, 14));
  }

  update(delta: number) {
    if (!this.active) return;
    if (!this.shot) this.next();
    const shot = this.shot!;
    shot.age += delta;
    const alive = shot.pose(shot.age, this.want, this.wantLook);
    if (!alive || shot.age >= shot.duration) {
      this.next();
      return this.apply(delta);
    }
    this.apply(delta);
  }

  private apply(delta: number) {
    const shot = this.shot!;
    const blend = smooth(Math.min(1, shot.age / BLEND));
    this.pos.copy(shot.from.pos).lerp(this.want, blend);
    this.smoothLook.copy(shot.from.look).lerp(this.wantLook, blend);
    this.look.lerp(this.smoothLook, 1 - Math.exp(-6 * delta));
    const floor = this.host.groundAt(this.pos.x, this.pos.z) + 3;
    if (this.pos.y < floor) this.pos.y = floor;
    this.host.camera.position.copy(this.pos);
    this.host.camera.lookAt(this.look);
  }
}

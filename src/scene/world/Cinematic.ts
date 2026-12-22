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
  /** Hostile creatures while the village is under attack (empty otherwise), and the defenders fighting them. */
  battle(): { hostiles: THREE.Vector3[]; defenders: THREE.Vector3[] };
}

type ShotKind = "orbit" | "follow" | "vantage" | "low" | "battle" | "attention";
type AmbientShotKind = "orbit" | "follow" | "vantage" | "low";

/** A shot is only cut short by something of equal or higher priority. */
export const PRIORITY = { ambient: 0, announcement: 1, significant: 2, attack: 3, attention: 4 } as const;
export const ATTENTION_SHOT_SECONDS = 8;

export interface FocusOptions {
  radius?: [number, number];
  height?: [number, number];
}

interface Shot {
  kind: ShotKind;
  duration: number;
  age: number;
  priority: number;
  /** Seconds taken to swing from the previous pose; urgent shots swing faster. */
  blend: number;
  /** Which actor a focus shot is on, so a repeat extends it instead of restarting. */
  subject?: string;
  from: { pos: THREE.Vector3; look: THREE.Vector3 };
  /** Writes the shot's ideal camera pose at `age` seconds. */
  pose: (age: number, pos: THREE.Vector3, look: THREE.Vector3) => boolean;
}

const BLEND = 3;
const VANTAGES = ["chapel", "windmill", "tavern", "well", "watchtower", "gate", "blacksmith", "house-two-story", "cottage-small", "market-stall"];
const WEIGHTS: Record<AmbientShotKind, number> = { orbit: 25, follow: 32, vantage: 28, low: 15 };
const BATTLE_BLEND = 1.4;
const BATTLE_SCAN = 0.4;
const ATTENTION_VIEW: FocusOptions = { radius: [7, 9], height: [3.5, 5] };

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
  private readonly battleCenter = new THREE.Vector3();
  private readonly battleBox = new THREE.Box3();
  private readonly scratch = new THREE.Vector3();
  private readonly scratchSize = new THREE.Vector3();
  private frame = 0.016;
  private battleDistance = 20;
  private battleFresh = true;
  private scanIn = 0;
  private attentionIds: string[] = [];
  private attentionCursor = 0;

  constructor(private readonly host: CinematicHost) {}

  /** The point the camera is looking at, so the orbit controls can take over without a jump. */
  get target() {
    return this.look;
  }

  /** The agent currently held in the attention spotlight, if any. */
  get attentionFocusId() {
    return this.shot?.kind === "attention" ? this.shot.subject ?? null : null;
  }

  /** Sets the agents that currently require attention; the cinematic camera cycles through them while any remain. */
  setAttention(ids: string[]) {
    this.attentionIds = [...new Set(ids.filter(Boolean))];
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

  /**
   * Swings to a character for `seconds`, then carries on with the usual shots. A shot already running at a higher
   * priority (an attack, say) is left alone; asking again for the same character just keeps the shot going longer.
   */
  follow(id: string, seconds: number, priority: number = PRIORITY.announcement, options?: FocusOptions) {
    if (!this.active || !this.host.where(id)) return;
    const shot = this.shot;
    if (shot && shot.priority > priority) return;
    if (shot && shot.subject === id && shot.priority === priority) {
      shot.duration = Math.max(shot.duration, shot.age + seconds);
      return;
    }
    this.begin(this.followShot(id, seconds, options, priority));
  }

  private battleShot(): Shot | null {
    if (!this.host.battle().hostiles.length) return null;
    const angle = Math.random() * Math.PI * 2;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.06, 0.1);
    const lift = rand(0.45, 0.7);
    const duration = rand(7, 10);
    this.battleFresh = true;
    const shot = this.base("battle", duration, (age, pos, look) => {
      const { hostiles, defenders } = this.host.battle();
      if (!hostiles.length) return false;
      const box = this.battleBox.makeEmpty();
      hostiles.forEach((point) => box.expandByPoint(point));
      const core = box.getCenter(this.scratch);
      defenders.forEach((point) => {
        if (Math.hypot(point.x - core.x, point.z - core.z) < 16) box.expandByPoint(point);
      });
      const center = box.getCenter(this.scratch);
      const radius = box.getSize(this.scratchSize).length() / 2;
      const distance = Math.min(34, Math.max(13, radius * 1.8 + 10)) * (1 - 0.1 * Math.min(1, age / duration));
      if (this.battleFresh) {
        this.battleCenter.copy(center);
        this.battleDistance = distance;
        this.battleFresh = false;
      } else {
        const ease = 1 - Math.exp(-3 * this.frame);
        this.battleCenter.lerp(center, ease);
        this.battleDistance += (distance - this.battleDistance) * ease;
      }
      const a = angle + speed * age;
      const c = this.battleCenter;
      const ground = this.host.groundAt(c.x, c.z);
      pos.set(c.x + Math.cos(a) * this.battleDistance, Math.max(c.y, ground) + this.battleDistance * lift + 3, c.z + Math.sin(a) * this.battleDistance);
      look.set(c.x, Math.max(ground + 1.2, c.y * 0.8 + 0.8), c.z);
      return true;
    }, PRIORITY.attack, BATTLE_BLEND);
    return shot;
  }

  private pick(): AmbientShotKind {
    const kinds = (Object.keys(WEIGHTS) as AmbientShotKind[]).filter((kind) => kind !== this.last);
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
    const battle = this.battleShot();
    if (battle) return this.begin(battle);
    const kind = this.pick();
    const shot = kind === "follow" ? this.randomFollow() : kind === "vantage" ? this.vantageShot() : kind === "low" ? this.lowShot() : this.orbitShot();
    this.begin(shot ?? this.orbitShot());
  }

  private base(kind: ShotKind, duration: number, pose: Shot["pose"], priority: number = PRIORITY.ambient, blend = BLEND, subject?: string): Shot {
    return { kind, duration, age: 0, priority, blend, subject, from: { pos: new THREE.Vector3(), look: new THREE.Vector3() }, pose };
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

  private followShot(id: string, seconds: number, options?: FocusOptions, priority: number = PRIORITY.ambient, kind: ShotKind = "follow"): Shot {
    const [rMin, rMax] = options?.radius ?? [10, 13];
    const [hMin, hMax] = options?.height ?? [7, 9];
    const radius = rand(rMin, rMax);
    const height = rand(hMin, hMax);
    const angle = Math.random() * Math.PI * 2;
    const speed = (Math.random() < 0.5 ? -1 : 1) * rand(0.05, 0.08);
    return this.base(kind, seconds, (age, pos, look) => {
      const at = this.host.where(id);
      if (!at) return false;
      const a = angle + speed * age;
      pos.set(at.x + Math.cos(a) * radius, at.y + height, at.z + Math.sin(a) * radius);
      look.set(at.x, at.y + 1.1, at.z);
      return true;
    }, priority, priority > PRIORITY.ambient ? 1.8 : BLEND, id);
  }

  private attentionShot(id: string): Shot {
    return this.followShot(id, ATTENTION_SHOT_SECONDS, ATTENTION_VIEW, PRIORITY.attention, "attention");
  }

  private nextAttentionSubject(ids: string[]): string {
    if (ids.length === 1) return ids[0];
    const current = this.shot?.kind === "attention" ? this.shot.subject : undefined;
    const currentIndex = current ? ids.indexOf(current) : -1;
    if (currentIndex >= 0) return ids[(currentIndex + 1) % ids.length];
    const subject = ids[this.attentionCursor % ids.length];
    this.attentionCursor = (this.attentionCursor + 1) % ids.length;
    return subject;
  }

  private randomFollow(): Shot | null {
    const list = this.host.candidates();
    if (!list.length) return null;
    return this.followShot(list[Math.floor(Math.random() * list.length)].id, rand(10, 14));
  }

  update(delta: number) {
    if (!this.active) return;
    this.frame = delta;
    const attention = this.attentionIds.filter((id) => Boolean(this.host.where(id)));
    if (attention.length !== this.attentionIds.length) this.attentionIds = attention;
    const current = this.shot;
    if (attention.length) {
      const focused = current?.kind === "attention" && current.subject && attention.includes(current.subject);
      if (!focused) {
        this.begin(this.attentionShot(this.nextAttentionSubject(attention)));
        return this.apply(delta);
      }
    } else if (current?.kind === "attention") {
      this.next();
      return this.apply(delta);
    }
    this.scanIn -= delta;
    if (this.scanIn <= 0) {
      this.scanIn = BATTLE_SCAN;
      if (this.shot && this.shot.priority < PRIORITY.attack) {
        const battle = this.battleShot();
        if (battle) this.begin(battle);
      }
    }
    if (!this.shot) this.next();
    const shot = this.shot!;
    shot.age += delta;
    const alive = shot.pose(shot.age, this.want, this.wantLook);
    if (!alive || shot.age >= shot.duration) {
      if (shot.kind === "attention" && this.attentionIds.length) {
        this.begin(this.attentionShot(this.nextAttentionSubject(this.attentionIds)));
      } else {
        this.next();
      }
      return this.apply(delta);
    }
    this.apply(delta);
  }

  private apply(delta: number) {
    const shot = this.shot!;
    const blend = smooth(Math.min(1, shot.age / shot.blend));
    this.pos.copy(shot.from.pos).lerp(this.want, blend);
    this.smoothLook.copy(shot.from.look).lerp(this.wantLook, blend);
    this.look.lerp(this.smoothLook, 1 - Math.exp(-6 * delta));
    const floor = this.host.groundAt(this.pos.x, this.pos.z) + 3;
    if (this.pos.y < floor) this.pos.y = floor;
    this.host.camera.position.copy(this.pos);
    this.host.camera.lookAt(this.look);
  }
}

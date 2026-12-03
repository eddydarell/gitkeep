import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import { applyPose, disposeObject, holdAtHand, type PoseResult } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import type { GuardPool } from "./NightWatch";
import { pickSpell, SPELLS, type SpellKind } from "./spells";
import { progressState } from "./progressState";

export interface FightState {
  /** Melee and archers defend against the dragon and bear; hunters and mages against the rain raiders. */
  role: "melee" | "archer" | "hunter" | "mage";
  targetId?: string;
  slotAngle: number;
  phase: "march" | "ready" | "windup" | "strike" | "recover" | "stunned" | "retreat" | "draw" | "release";
  phaseStartedAt: number;
  nextAttackAt: number;
  slotReplanAt: number;
  knock?: Vec2;
  fall: number;
  stunnedUntil: number;
  weight: number;
  post?: Vec2;
  sword?: THREE.Group;
  shield?: THREE.Group;
  bow?: THREE.Group;
  staff?: THREE.Group;
  /** The spell a mage is currently casting. */
  spell?: SpellKind;
}

interface Arrow {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  shooterId: string;
}

interface Spell {
  mesh: THREE.Mesh;
  kind: SpellKind;
  velocity: THREE.Vector3;
  age: number;
  targetId: string;
}

interface Bolt {
  line: THREE.Line;
  age: number;
}

const ARROW_SPEED = 24;
const GRAVITY = 9;

const READY_POSE: PoseResult = {
  aims: [
    { bone: "rightarm", child: "rightforearm", dir: [-0.2, -0.2, 0.8] },
    { bone: "rightforearm", child: "righthand", dir: [-0.1, 0.3, 0.9] },
    { bone: "leftarm", child: "leftforearm", dir: [0.3, -0.4, 0.7] },
    { bone: "leftforearm", child: "lefthand", dir: [-0.2, 0.2, 0.95] },
  ],
};
const WINDUP_POSE: PoseResult = {
  aims: [
    { bone: "rightarm", child: "rightforearm", dir: [-0.15, 0.9, 0.1] },
    { bone: "rightforearm", child: "righthand", dir: [-0.05, 1, 0.15] },
    ...READY_POSE.aims.slice(2),
  ],
  head: [0, 0.95, 0.3],
};
const STRIKE_POSE: PoseResult = {
  aims: [
    { bone: "rightarm", child: "rightforearm", dir: [-0.1, -0.3, 0.9] },
    { bone: "rightforearm", child: "righthand", dir: [0, -0.4, 1] },
    ...READY_POSE.aims.slice(2),
  ],
  head: [0, 0.9, 0.4],
};
const DRAW_POSE: PoseResult = {
  aims: [
    { bone: "leftarm", child: "leftforearm", dir: [0.25, 0.05, 0.95] },
    { bone: "leftforearm", child: "lefthand", dir: [0.15, 0.08, 1] },
    { bone: "rightarm", child: "rightforearm", dir: [-0.9, 0.05, 0.25] },
    { bone: "rightforearm", child: "righthand", dir: [0.65, 0.1, -0.55] },
  ],
  head: [0.15, 0.95, 0.3],
};
const RELEASE_POSE: PoseResult = {
  aims: [
    DRAW_POSE.aims[0],
    DRAW_POSE.aims[1],
    { bone: "rightarm", child: "rightforearm", dir: [-0.9, 0.05, 0.1] },
    { bone: "rightforearm", child: "righthand", dir: [-0.8, 0.1, -0.1] },
  ],
  head: DRAW_POSE.head,
};

const CAST_WIND_POSE: PoseResult = {
  aims: [
    { bone: "rightarm", child: "rightforearm", dir: [-0.25, 0.85, 0.35] },
    { bone: "rightforearm", child: "righthand", dir: [-0.1, 0.9, 0.4] },
  ],
  head: [0, 0.9, 0.4],
};
const CAST_RELEASE_POSE: PoseResult = {
  aims: [
    { bone: "rightarm", child: "rightforearm", dir: [-0.15, 0.1, 0.95] },
    { bone: "rightforearm", child: "righthand", dir: [-0.05, 0.1, 1] },
  ],
  head: [0, 0.95, 0.35],
};

function staffProp(color: number) {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.5, 6), new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.8 }));
  pole.position.y = 0.35;
  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.075, 10, 8),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6, roughness: 0.3 }),
  );
  orb.position.y = 1.12;
  orb.name = "orb";
  group.add(pole, orb);
  return group;
}

function swordProp() {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xdce5e7, roughness: 0.3, metalness: 0.6 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd4ad62, roughness: 0.5, metalness: 0.4 });
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.78, 0.02), steel);
  blade.position.y = 0.45;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.06), gold);
  guard.position.y = 0.06;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 6), new THREE.MeshStandardMaterial({ color: 0x4b3425 }));
  grip.position.y = -0.04;
  group.add(blade, guard, grip);
  return group;
}

function shieldProp() {
  const group = new THREE.Group();
  const face = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.3, 0.05, 16),
    new THREE.MeshStandardMaterial({ color: 0x5a6f8a, roughness: 0.6, metalness: 0.2 }),
  );
  face.rotation.x = Math.PI / 2;
  face.position.set(0.1, 0.1, 0.12);
  const boss = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd4ad62, metalness: 0.5, roughness: 0.4 }));
  boss.position.set(0.1, 0.1, 0.17);
  group.add(face, boss);
  return group;
}

function bowProp() {
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5535, roughness: 0.8 });
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.015, 5, 14, Math.PI), wood);
  bow.rotation.z = Math.PI / 2;
  bow.position.y = 0.12;
  const string = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.84, 3), new THREE.MeshBasicMaterial({ color: 0xece3c8 }));
  string.position.set(0, 0.12, 0);
  group.add(bow, string);
  return group;
}

export function isRaider(actor: Actor) {
  return actor.wildlife === "boar" || actor.wildlife === "colossus";
}

/** How many of each defender answer a raid; a boar pack adds about one hunter per extra boar (up to 5 hunters, 3 mages). */
export function groveRoster(kind: "boar" | "colossus", count: number) {
  const extra = Math.max(0, count - 1);
  return kind === "colossus"
    ? { hunters: 4, mages: 2 }
    : { hunters: Math.min(5, 3 + extra), mages: Math.min(3, 2 + (extra >= 2 ? 1 : 0)) };
}

const liveRaider = (actor: Actor) => !actor.disposed && actor.mode !== "exiting" && actor.mode !== "dying";

/** Village guards: swordsmen who surround ground threats and archers who shoot at the dragon. */
export class Combat {
  threat: Actor | null = null;
  private guards: Actor[] = [];
  private readonly arrows: Arrow[] = [];
  private readonly spells: Spell[] = [];
  private readonly bolts: Bolt[] = [];
  private readonly orbGeometry = new THREE.SphereGeometry(0.15, 10, 8);
  private readonly shardGeometry = new THREE.ConeGeometry(0.07, 0.55, 5);
  private readonly spellMaterials = Object.fromEntries((Object.keys(SPELLS) as SpellKind[]).map((kind) => [
    kind, new THREE.MeshBasicMaterial({ color: SPELLS[kind].color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
  ])) as Record<SpellKind, THREE.MeshBasicMaterial>;
  private readonly arrowGeometry = new THREE.CylinderGeometry(0.012, 0.012, 0.7, 4);
  private readonly arrowMaterial = new THREE.MeshBasicMaterial({ color: 0xe8dcc0 });
  private guardSerial = 0;
  private pool: GuardPool | null = null;
  private readonly volunteers = new Set<Actor>();
  private readonly counters = new Map<string, { at: number; target: Actor | null; phase: "none" | "rear" | "swipe"; until: number }>();
  private pack: Actor[] = [];
  private engagedAt = 0;

  constructor(private readonly ctx: WorldContext) {}

  /** Guards on night patrol who join a fight instead of walking on. */
  setGuardPool(pool: GuardPool | null) {
    this.pool = pool;
  }

  get engaged() {
    return this.engagedAt > 0;
  }

  /** The raiders attacking together (a boar pack); set before start() and refreshed while they fight. */
  setPack(raiders: Actor[]) {
    this.pack = raiders;
  }

  /** Hand the fight to another raider of the same pack without redeploying the defenders. */
  retarget(threat: Actor) {
    this.threat = threat;
  }

  private targets(): Actor[] {
    const pack = this.pack.filter(liveRaider);
    return this.threat && isRaider(this.threat) && pack.length ? pack : this.threat ? [this.threat] : [];
  }

  private targetFor(guard: Actor, fallback: Actor): Actor {
    const pack = this.targets();
    if (pack.length <= 1) return pack[0] ?? fallback;
    const fight = guard.fight;
    const current = pack.find((raider) => raider.id === fight?.targetId);
    if (current) return current;
    const load = (raider: Actor) => this.guards.filter((other) => other.fight?.targetId === raider.id).length;
    const pick = [...pack].sort((a, b) => load(a) - load(b))[0];
    if (fight) fight.targetId = pick.id;
    return pick;
  }

  start(threat: Actor) {
    if (this.threat === threat) return;
    this.threat = threat;
    this.engagedAt = 0;
    const { ctx } = this;
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    ctx.sound("deploy", tower);
    const grove = isRaider(threat);
    const melee = grove ? 0 : 3 + progressState.extraGuards;
    const archers = grove ? 0 : threat.wildlife === "dragon" ? 2 : 0;
    const roster = grove ? groveRoster(threat.wildlife as "boar" | "colossus", this.pack.filter(liveRaider).length) : { hunters: 0, mages: 0 };
    const { hunters, mages } = roster;
    const raiders = grove ? this.pack.filter(liveRaider) : [];
    const total = melee + archers + hunters + mages;
    const waiting = new Map<FightState["role"], Actor[]>();
    (this.pool?.lend() ?? []).forEach(({ guard, role }) => waiting.set(role, [...(waiting.get(role) ?? []), guard]));
    for (let index = 0; index < total; index += 1) {
      const roster: FightState["role"] = index < melee ? "melee" : index < melee + archers ? "archer" : index < melee + archers + hunters ? "hunter" : "mage";
      const volunteer = waiting.get(roster)?.shift();
      let guard = volunteer;
      if (!guard) {
        const id = `village-guard-${++this.guardSerial}`;
        const agent: Agent = {
          id, sessionId: id, name: roster === "hunter" ? `Dryad hunter ${this.guardSerial}` : roster === "mage" ? `Elf mage ${this.guardSerial}` : `Guard ${this.guardSerial}`,
          role: roster === "hunter" ? "Dryad hunter" : roster === "mage" ? "Elf mage" : roster === "melee" ? "Village soldier" : "Village archer",
          state: "idle", kind: "villager", color: roster === "melee" ? "#8192a4" : roster === "mage" ? "#9a7fd0" : "#7f9b6a",
        };
        const free = ctx.nav.bestCellNear(tower.x, tower.z, 0.5, 6, (cell) =>
          Math.hypot(cell.x - tower.x, cell.z - tower.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? tower;
        guard = ctx.spawn(agent, { soldier: true, position: free, fadeIn: true });
      } else {
        this.volunteers.add(guard);
        ctx.loco.stop(guard);
      }
      guard.archer = roster !== "melee";
      guard.mode = "fighting";
      guard.fight = {
        role: roster,
        targetId: raiders.length ? raiders[index % raiders.length].id : threat.id,
        slotAngle: (index / Math.max(1, melee || total)) * Math.PI * 2 + Math.random() * 0.6,
        phase: "march",
        phaseStartedAt: ctx.now(),
        nextAttackAt: ctx.now() + 1.2 + Math.random(),
        slotReplanAt: 0,
        fall: 0,
        stunnedUntil: 0,
        weight: 0,
      };
      if (roster === "archer") guard.fight.post = this.archerPost(index - melee);
      this.guards.push(guard);
    }
    const unused = [...waiting.values()].flat();
    if (unused.length) this.pool?.reclaim(unused);
  }

  /** A watch guard leaves the fight with nothing in hand and goes back to the pool. */
  private release(guard: Actor) {
    const fight = guard.fight;
    [fight?.sword, fight?.shield, fight?.bow, fight?.staff].forEach((prop) => {
      if (!prop) return;
      prop.removeFromParent();
      disposeObject(prop);
    });
    guard.fight = undefined;
    guard.archer = false;
    guard.faceTarget = null;
    guard.tilt.rotation.x = 0;
    this.ctx.loco.stop(guard);
  }

  private archerPost(index: number): Vec2 {
    const { ctx } = this;
    const angle = index * Math.PI + 0.7;
    const target = { x: ctx.center.x + Math.cos(angle) * 6.5, z: ctx.center.z + Math.sin(angle) * 6.5 };
    return ctx.nav.nearestWalkable(target.x, target.z, 0.5, 8, true) ?? ctx.center;
  }

  stop() {
    if (!this.threat && !this.guards.length) return;
    this.threat = null;
    this.pack = [];
    this.engagedAt = 0;
    this.counters.clear();
    const { ctx } = this;
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    const returning: Actor[] = [];
    this.guards.forEach((guard) => {
      if (this.volunteers.has(guard)) {
        if (!guard.disposed) {
          this.release(guard);
          returning.push(guard);
        }
        return;
      }
      if (!guard.fight) return;
      guard.fight.phase = "retreat";
      guard.fight.targetId = undefined;
      guard.mode = "leaving";
      guard.faceTarget = null;
      guard.tilt.rotation.x = 0;
      guard.leaveDeadline = ctx.now() + 30;
      const spot = ctx.loco.freeSpot(tower, guard, 5) ?? tower;
      const leave = () => ctx.remove(guard, { fade: 0.9 });
      if (!ctx.loco.route(guard, spot, { speed: "run", onArrive: leave })) leave();
    });
    this.volunteers.clear();
    this.guards = [];
    if (returning.length) this.pool?.reclaim(returning);
  }

  /** Called when the dragon's fire reaches someone. */
  scorch(victim: Actor, dragon: Actor) {
    if (victim.soldier) this.knock(victim, dragon.object.position, 6, 1.2);
    else this.ctx.knockDown(victim);
  }

  knock(actor: Actor, from: THREE.Vector3, strength: number, stun: number) {
    const fight = actor.fight;
    if (!fight || fight.phase === "stunned") return;
    const dx = actor.object.position.x - from.x;
    const dz = actor.object.position.z - from.z;
    const length = Math.hypot(dx, dz) || 1;
    fight.knock = { x: (dx / length) * strength, z: (dz / length) * strength };
    fight.phase = "stunned";
    fight.phaseStartedAt = this.ctx.now();
    fight.stunnedUntil = this.ctx.now() + stun;
    this.ctx.loco.stop(actor);
    this.ctx.sound("hurt", { x: actor.object.position.x, z: actor.object.position.z });
    this.ctx.sparks.burst(actor.object.position.clone().setY(actor.object.position.y + 1), 8, { spread: 3, life: 0.4, size: 0.12, color: 0xffe2a0, gravity: 4 });
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    let threat = this.threat;
    this.guards = this.guards.filter((guard) => !guard.disposed);
    if (threat && (threat.disposed || !ctx.actors.has(threat.id))) {
      const heir = threat.wildlife === "boar" ? this.pack.find((raider) => raider !== threat && liveRaider(raider) && ctx.actors.has(raider.id)) : undefined;
      if (!heir) {
        this.stop();
        return;
      }
      this.threat = threat = heir;
    }
    if (threat) this.targets().forEach((raider) => this.counterAttack(raider, now, delta));
    this.guards.forEach((guard) => this.updateGuard(guard, threat && !threat.airborne ? this.targetFor(guard, threat) : threat, delta, now));
    this.updateArrows(delta);
    this.updateSpells(delta);
    const fighting = (guard: Actor) => {
      const fight = guard.fight;
      if (!fight) return false;
      if (fight.role === "melee") return ["ready", "windup", "strike", "recover"].includes(fight.phase);
      return (fight.role === "hunter" || fight.role === "mage") && (fight.phase === "draw" || fight.phase === "release");
    };
    if (threat && !this.engagedAt && this.guards.some(fighting)) {
      this.engagedAt = now;
      ctx.sound(threat.wildlife === "colossus" ? "colossus" : threat.wildlife === "boar" ? "boar" : threat.wildlife === "wolf" ? "wolfGrowl" : "scream", { x: threat.object.position.x, z: threat.object.position.z });
    }
  }

  private updateGuard(guard: Actor, threat: Actor | null, delta: number, now: number) {
    const fight = guard.fight;
    const rig = guard.rig;
    if (!fight || !rig || guard.disposed) return;
    this.attachProps(guard);
    const { ctx } = this;

    if (fight.knock) {
      const position = guard.object.position;
      const resolved = ctx.nav.slide(position.x, position.z, position.x + fight.knock.x * delta, position.z + fight.knock.z * delta, guard.species.radius);
      position.x = resolved.x;
      position.z = resolved.z;
      fight.knock = { x: fight.knock.x * Math.exp(-5 * delta), z: fight.knock.z * Math.exp(-5 * delta) };
      if (Math.hypot(fight.knock.x, fight.knock.z) < 0.2) fight.knock = undefined;
    }
    const lying = fight.phase === "stunned" ? 1 : 0;
    fight.fall += (lying - fight.fall) * (1 - Math.exp(-9 * delta));
    guard.tilt.rotation.x = -1.35 * fight.fall;
    if (fight.phase === "stunned") {
      if (now >= fight.stunnedUntil) {
        fight.phase = fight.role === "melee" ? "march" : "ready";
        fight.phaseStartedAt = now;
      }
      this.poseGuard(guard, null, delta);
      return;
    }
    if (fight.phase === "retreat") {
      this.poseGuard(guard, null, delta);
      return;
    }
    if (!threat) return;

    if (fight.role === "archer") {
      this.updateArcher(guard, threat, delta, now);
      return;
    }
    if (fight.role === "hunter" || fight.role === "mage") {
      this.updateRanged(guard, threat, delta, now);
      return;
    }

    const radius = threat.species.radius + guard.species.radius + 0.55;
    const toThreat = new THREE.Vector2(threat.object.position.x - guard.object.position.x, threat.object.position.z - guard.object.position.z);
    const distance = toThreat.length();
    const reach = radius + 0.9;
    const airborne = threat.airborne;

    if (airborne) {
      if (fight.phase !== "march" && !guard.moving) fight.phase = "march";
      if (!guard.moving && now >= fight.slotReplanAt) {
        fight.slotReplanAt = now + 2.5;
        const spot = ctx.loco.freeSpot(ctx.center, guard, 5);
        if (spot) ctx.loco.route(guard, spot, { speed: "walk" });
      }
      guard.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
      this.poseGuard(guard, READY_POSE, delta);
      return;
    }

    switch (fight.phase) {
      case "march": {
        if (distance <= reach) {
          ctx.loco.stop(guard);
          fight.phase = "ready";
          fight.phaseStartedAt = now;
          break;
        }
        if (!guard.moving || now >= fight.slotReplanAt) {
          fight.slotReplanAt = now + 0.9;
          const slot = {
            x: threat.object.position.x + Math.cos(fight.slotAngle) * radius,
            z: threat.object.position.z + Math.sin(fight.slotAngle) * radius,
          };
          const spot = ctx.nav.nearestWalkable(slot.x, slot.z, guard.species.radius, 4, true) ?? slot;
          ctx.loco.route(guard, spot, { speed: "run" });
        }
        this.poseGuard(guard, null, delta);
        break;
      }
      case "ready": {
        guard.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
        if (distance > reach + 1.2) {
          fight.phase = "march";
          break;
        }
        if (now >= fight.nextAttackAt) {
          fight.phase = "windup";
          fight.phaseStartedAt = now;
          if (Math.random() < 0.45) ctx.sound("attack", { x: guard.object.position.x, z: guard.object.position.z });
        }
        this.poseGuard(guard, READY_POSE, delta);
        break;
      }
      case "windup": {
        guard.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
        if (now - fight.phaseStartedAt > 0.34) {
          fight.phase = "strike";
          fight.phaseStartedAt = now;
          this.strike(guard, threat);
        }
        this.poseGuard(guard, WINDUP_POSE, delta);
        break;
      }
      case "strike": {
        if (now - fight.phaseStartedAt > 0.16) {
          fight.phase = "recover";
          fight.phaseStartedAt = now;
        }
        this.poseGuard(guard, STRIKE_POSE, delta);
        break;
      }
      case "recover": {
        if (now - fight.phaseStartedAt > 0.4) {
          fight.phase = "ready";
          fight.nextAttackAt = now + 0.5 + Math.random() * 0.9;
        }
        this.poseGuard(guard, READY_POSE, delta);
        break;
      }
      default:
        break;
    }
  }

  private strike(guard: Actor, threat: Actor) {
    const { ctx } = this;
    const hit = new THREE.Vector3().lerpVectors(guard.object.position, threat.object.position, 0.55);
    hit.y += 1.1;
    const yaw = Math.atan2(threat.object.position.x - guard.object.position.x, threat.object.position.z - guard.object.position.z);
    ctx.slashes.spawn(hit, yaw + Math.PI / 2, 0.5);
    ctx.sound("swing", { x: guard.object.position.x, z: guard.object.position.z });
    ctx.sparks.burst(hit.clone().addScaledVector(new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), 0.5), 7, {
      velocity: new THREE.Vector3(0, 1.2, 0), spread: 3, life: 0.35, size: 0.1, color: 0xffe9a8, gravity: 5,
    });
    if (threat.hp !== undefined) {
      threat.hp = Math.max(0, threat.hp - (6 + Math.random() * 4) * progressState.defenderStrength);
      threat.hitFlash = 0.18;
    }
  }

  private updateArcher(guard: Actor, threat: Actor, delta: number, now: number) {
    const fight = guard.fight!;
    const { ctx } = this;
    if (!threat.airborne) {
      if (fight.post && !guard.moving && Math.hypot(guard.object.position.x - fight.post.x, guard.object.position.z - fight.post.z) > 4) {
        ctx.loco.route(guard, fight.post, { speed: "run" });
      }
      guard.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
      this.poseGuard(guard, READY_POSE, delta);
      return;
    }
    if (fight.post && !guard.moving && Math.hypot(guard.object.position.x - fight.post.x, guard.object.position.z - fight.post.z) > 1.2) {
      ctx.loco.route(guard, fight.post, { speed: "run" });
      this.poseGuard(guard, null, delta);
      return;
    }
    if (guard.moving) {
      this.poseGuard(guard, null, delta);
      return;
    }
    guard.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
    if (fight.phase !== "draw" && fight.phase !== "release") {
      fight.phase = "ready";
      if (now >= fight.nextAttackAt) {
        fight.phase = "draw";
        fight.phaseStartedAt = now;
      }
    } else if (fight.phase === "draw" && now - fight.phaseStartedAt > 0.9) {
      fight.phase = "release";
      fight.phaseStartedAt = now;
      this.shoot(guard, threat);
    } else if (fight.phase === "release" && now - fight.phaseStartedAt > 0.3) {
      fight.phase = "ready";
      fight.nextAttackAt = now + 2.4 + Math.random() * 1.6;
    }
    this.poseGuard(guard, fight.phase === "draw" ? DRAW_POSE : fight.phase === "release" ? RELEASE_POSE : DRAW_POSE, delta);
  }

  private updateRanged(guard: Actor, threat: Actor, delta: number, now: number) {
    const fight = guard.fight!;
    const { ctx } = this;
    const hunter = fight.role === "hunter";
    const near = hunter ? 6.5 : 7.5;
    const far = hunter ? 12 : 13.5;
    const gp = guard.object.position;
    const tp = threat.object.position;
    const distance = Math.hypot(tp.x - gp.x, tp.z - gp.z);
    const casting = fight.phase === "draw" || fight.phase === "release";

    if (!casting && (distance < near || distance > far) && now >= fight.slotReplanAt) {
      fight.slotReplanAt = now + 0.7;
      const bearing = Math.atan2(gp.z - tp.z, gp.x - tp.x) + Math.sin(fight.slotAngle + now * 0.1) * 0.5;
      const range = (near + far) / 2;
      const wanted = { x: tp.x + Math.cos(bearing) * range, z: tp.z + Math.sin(bearing) * range };
      const spot = ctx.nav.nearestWalkable(wanted.x, wanted.z, guard.species.radius, 5, true);
      if (spot) ctx.loco.route(guard, spot, { speed: "run" });
    }
    if (!casting && guard.moving) {
      this.poseGuard(guard, null, delta);
      return;
    }
    guard.faceTarget = { x: tp.x, z: tp.z };
    if (!casting) {
      fight.phase = "ready";
      if (now >= fight.nextAttackAt) {
        fight.phase = "draw";
        fight.phaseStartedAt = now;
        if (!hunter && isRaider(threat)) fight.spell = pickSpell(() => ctx.random(), threat.wildlife as "boar" | "colossus");
      }
    } else if (fight.phase === "draw" && now - fight.phaseStartedAt > (hunter ? 0.85 : 0.7)) {
      fight.phase = "release";
      fight.phaseStartedAt = now;
      if (hunter) this.shoot(guard, threat);
      else this.cast(guard, threat, fight.spell ?? "arcane");
    } else if (fight.phase === "release" && now - fight.phaseStartedAt > 0.3) {
      fight.phase = "ready";
      fight.nextAttackAt = now + (hunter ? 1.5 + Math.random() * 1.1 : 1.9 + Math.random() * 1.4);
    }
    const pose = hunter
      ? (fight.phase === "release" ? RELEASE_POSE : DRAW_POSE)
      : (fight.phase === "release" ? CAST_RELEASE_POSE : fight.phase === "draw" ? CAST_WIND_POSE : READY_POSE);
    this.poseGuard(guard, pose, delta);
    if (!hunter) this.tintStaff(guard, fight.phase === "draw" || fight.phase === "release" ? fight.spell : undefined);
  }

  private tintStaff(guard: Actor, spell?: SpellKind) {
    const orb = guard.fight?.staff?.getObjectByName("orb") as THREE.Mesh | undefined;
    if (!orb) return;
    const material = orb.material as THREE.MeshStandardMaterial;
    const color = spell ? SPELLS[spell].color : 0x9a7fd0;
    material.color.setHex(color);
    material.emissive.setHex(color);
  }

  private bodyPoint(target: Actor) {
    return target.object.position.clone().setY(target.object.position.y + target.species.height * 0.55);
  }

  private cast(guard: Actor, threat: Actor, kind: SpellKind) {
    const { ctx } = this;
    const spec = SPELLS[kind];
    const forward = new THREE.Vector3(Math.sin(guard.yaw), 0, Math.cos(guard.yaw));
    const start = guard.object.position.clone().addScaledVector(forward, 0.5);
    start.y += 1.75;
    const target = this.bodyPoint(threat);
    ctx.sound(spec.cue, { x: guard.object.position.x, z: guard.object.position.z });
    ctx.sparks.burst(start, 10, { spread: 2, life: 0.4, size: 0.14, color: spec.color });
    if (kind === "lightning") {
      this.strikeBolt(start, target, spec.color);
      this.landSpell(threat, kind, target);
      return;
    }
    const mesh = new THREE.Mesh(kind === "arcane" ? this.orbGeometry : this.shardGeometry, this.spellMaterials[kind]);
    mesh.position.copy(start);
    ctx.scene.add(mesh);
    const velocity = target.clone().sub(start).normalize().multiplyScalar(spec.speed);
    this.spells.push({ mesh, kind, velocity, age: 0, targetId: threat.id });
  }

  private strikeBolt(from: THREE.Vector3, to: THREE.Vector3, color: number) {
    const points: THREE.Vector3[] = [];
    const segments = 9;
    const side = new THREE.Vector3(-(to.z - from.z), 0, to.x - from.x).normalize();
    for (let index = 0; index <= segments; index += 1) {
      const t = index / segments;
      const point = from.clone().lerp(to, t);
      const jitter = index === 0 || index === segments ? 0 : (Math.random() - 0.5) * 0.9;
      point.addScaledVector(side, jitter);
      point.y += index === 0 || index === segments ? 0 : (Math.random() - 0.5) * 0.6;
      points.push(point);
    }
    const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
    line.frustumCulled = false;
    this.ctx.scene.add(line);
    this.bolts.push({ line, age: 0 });
  }

  private landSpell(threat: Actor, kind: SpellKind, at: THREE.Vector3) {
    const { ctx } = this;
    const spec = SPELLS[kind];
    if (threat.hp !== undefined) threat.hp = Math.max(0, threat.hp - (spec.damage[0] + Math.random() * (spec.damage[1] - spec.damage[0])) * progressState.defenderStrength);
    threat.hitFlash = 0.2;
    ctx.sparks.burst(at, kind === "lightning" ? 16 : 12, { spread: 3.4, life: 0.5, size: 0.16, color: spec.color, gravity: kind === "frost" ? 1 : 3 });
    if (kind === "frost") threat.slowUntil = ctx.now() + 2.6;
    if (kind === "lightning") ctx.shake(0.1);
  }

  private updateSpells(delta: number) {
    const { ctx } = this;
    for (let index = this.bolts.length - 1; index >= 0; index -= 1) {
      const bolt = this.bolts[index];
      bolt.age += delta;
      (bolt.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - bolt.age / 0.18);
      if (bolt.age > 0.18) {
        bolt.line.removeFromParent();
        bolt.line.geometry.dispose();
        (bolt.line.material as THREE.Material).dispose();
        this.bolts.splice(index, 1);
      }
    }
    for (let index = this.spells.length - 1; index >= 0; index -= 1) {
      const spell = this.spells[index];
      const target = ctx.actors.get(spell.targetId);
      spell.age += delta;
      let done = spell.age > 3 || !target || target.disposed;
      if (target && !target.disposed) {
        const aim = this.bodyPoint(target);
        const speed = SPELLS[spell.kind].speed;
        if (spell.kind === "arcane") {
          const wanted = aim.clone().sub(spell.mesh.position).normalize().multiplyScalar(speed);
          spell.velocity.lerp(wanted, 1 - Math.exp(-4 * delta));
        }
        spell.mesh.position.addScaledVector(spell.velocity, delta);
        if (spell.kind === "frost") spell.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), spell.velocity.clone().normalize());
        ctx.sparks.emit({ position: spell.mesh.position, velocity: new THREE.Vector3(0, 0.2, 0), spread: 0.25, life: 0.35, size: 0.13, color: SPELLS[spell.kind].color });
        if (spell.mesh.position.distanceTo(aim) < target.species.radius + 0.4) {
          this.landSpell(target, spell.kind, spell.mesh.position);
          done = true;
        }
      }
      if (done) {
        spell.mesh.removeFromParent();
        this.spells.splice(index, 1);
      }
    }
  }

  private shoot(guard: Actor, threat: Actor) {
    const { ctx } = this;
    const start = guard.object.position.clone();
    start.y += 1.5;
    const speedGuess = threat.airborne ? threat.dragon?.speed ?? 6 : threat.speed;
    const flight = start.distanceTo(threat.object.position) / ARROW_SPEED;
    const heading = threat.airborne ? threat.dragon?.heading ?? 0 : threat.yaw;
    const forward = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
    const target = threat.object.position.clone().addScaledVector(forward, speedGuess * flight);
    target.y += threat.airborne ? 1.2 : threat.species.height * 0.55;
    const spread = threat.airborne ? 2.2 : 0.6;
    target.x += (Math.random() - 0.5) * spread;
    target.z += (Math.random() - 0.5) * spread;
    const time = Math.max(0.3, start.distanceTo(target) / ARROW_SPEED);
    const velocity = target.clone().sub(start).divideScalar(time);
    velocity.y += 0.5 * GRAVITY * time;
    const mesh = new THREE.Mesh(this.arrowGeometry, this.arrowMaterial);
    mesh.position.copy(start);
    ctx.scene.add(mesh);
    this.arrows.push({ mesh, velocity, age: 0, shooterId: guard.id });
    ctx.sound("arrow", { x: guard.object.position.x, z: guard.object.position.z });
    ctx.sparks.emit({ position: start, velocity: new THREE.Vector3(0, 0.3, 0), life: 0.25, size: 0.18, color: 0xfff1c4 });
  }

  private updateArrows(delta: number) {
    const { ctx } = this;
    const targets = this.targets();
    for (let index = this.arrows.length - 1; index >= 0; index -= 1) {
      const arrow = this.arrows[index];
      arrow.age += delta;
      arrow.velocity.y -= GRAVITY * delta;
      arrow.mesh.position.addScaledVector(arrow.velocity, delta);
      const direction = arrow.velocity.clone().normalize();
      arrow.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
      let remove = arrow.age > 3.5;
      const threat = targets.find((candidate) => {
        const range = candidate.airborne ? 1.7 : candidate.species.radius + 0.45;
        const height = candidate.airborne ? 0.8 : candidate.species.height * 0.55;
        return arrow.mesh.position.distanceTo(candidate.object.position.clone().setY(candidate.object.position.y + height)) < range;
      });
      if (threat) {
        remove = true;
        if (threat.hp !== undefined) threat.hp = Math.max(0, threat.hp - (threat.airborne ? 3.2 + Math.random() * 1.6 : 3 + Math.random() * 2));
        threat.hitFlash = 0.2;
        ctx.sparks.burst(arrow.mesh.position, 8, { spread: 3, life: 0.4, size: 0.14, color: 0xffb36a, gravity: 3 });
      } else if (arrow.mesh.position.y < ctx.worldHeight(arrow.mesh.position.x, arrow.mesh.position.z, 0)) {
        remove = true;
        ctx.smoke.emit({ position: arrow.mesh.position, velocity: new THREE.Vector3(0, 0.6, 0), life: 0.6, size: 0.3, color: 0xb9a37b });
      }
      if (remove) {
        arrow.mesh.removeFromParent();
        this.arrows.splice(index, 1);
      }
    }
  }

  private counterAttack(threat: Actor, now: number, delta: number) {
    const { ctx } = this;
    if (threat.airborne || threat.disposed) return;
    let counter = this.counters.get(threat.id);
    if (!counter) {
      counter = { at: 0, target: null, phase: "none", until: 0 };
      this.counters.set(threat.id, counter);
    }
    const kind = threat.wildlife;
    const grove = kind === "boar" || kind === "colossus";
    const reachFor = (guard: Actor) => threat.species.radius + guard.species.radius + (kind === "colossus" ? 2.1 : 1.4);
    const lean = kind === "bear" ? -0.55 : kind === "colossus" ? -0.3 : kind === "boar" ? 0.3 : 0;
    const windup = kind === "colossus" ? 0.7 : kind === "boar" ? 0.3 : 0.5;
    const leaning = kind === "bear" || grove;
    if (counter.phase === "none") {
      if (now < counter.at) return;
      const target = this.guards.find((guard) => guard.fight && guard.fight.phase !== "stunned" && guard.fight.phase !== "retreat" &&
        Math.hypot(guard.object.position.x - threat.object.position.x, guard.object.position.z - threat.object.position.z) < reachFor(guard));
      if (!target) return;
      counter.target = target;
      counter.phase = "rear";
      counter.until = now + windup;
      if (leaning) ctx.loco.stop(threat);
      threat.faceTarget = { x: target.object.position.x, z: target.object.position.z };
    } else if (counter.phase === "rear") {
      const t = 1 - Math.max(0, counter.until - now) / windup;
      if (leaning) threat.tilt.rotation.x = lean * Math.min(1, t);
      if (now >= counter.until) {
        counter.phase = "swipe";
        counter.until = now + 0.25;
        const sweep = kind === "dragon" ? 4.2 : kind === "colossus" ? 4.6 : 0;
        const swept = sweep
          ? this.guards.filter((guard) => Math.hypot(guard.object.position.x - threat.object.position.x, guard.object.position.z - threat.object.position.z) < sweep)
          : counter.target ? [counter.target] : [];
        swept.forEach((guard) => this.knock(guard, threat.object.position, kind === "boar" ? 9 : 7, kind === "colossus" ? 1.8 : 1.5));
        if (swept.length) ctx.shake(kind === "dragon" ? 0.4 : kind === "colossus" ? 0.45 : 0.22);
        if (kind === "wolf") ctx.sound("wolfGrowl", { x: threat.object.position.x, z: threat.object.position.z });
        if (grove) {
          ctx.sound(kind === "colossus" ? "colossus" : "boar", { x: threat.object.position.x, z: threat.object.position.z });
          if (kind === "colossus") {
            ctx.smoke.burst(threat.object.position.clone().setY(threat.object.position.y + 0.2), 12, { spread: 3.5, life: 1, size: 0.8, grow: 2, color: 0x6d6350, velocity: new THREE.Vector3(0, 0.6, 0) });
          }
        }
      }
    } else {
      if (leaning) threat.tilt.rotation.x *= Math.exp(-8 * delta);
      if (now >= counter.until) {
        counter.phase = "none";
        threat.tilt.rotation.x = 0;
        threat.faceTarget = null;
        counter.at = now + (kind === "wolf" ? 1.5 + Math.random() * 1.2 : kind === "boar" ? 1.4 + Math.random() : kind === "colossus" ? 3 + Math.random() * 1.4 : 2.4 + Math.random() * 1.6);
      }
    }
  }

  private poseGuard(guard: Actor, pose: PoseResult | null, delta: number) {
    const fight = guard.fight;
    const rig = guard.rig;
    if (!fight || !rig) return;
    fight.weight += ((pose ? 1 : 0) - fight.weight) * (1 - Math.exp(-14 * delta));
    if (pose && fight.weight > 0.01) {
      applyPose(rig, pose, guard.tilt.getWorldQuaternion(new THREE.Quaternion()), fight.weight);
    }
  }

  private attachProps(guard: Actor) {
    const fight = guard.fight;
    const rig = guard.rig;
    if (!fight || !rig) return;
    if (fight.role === "melee") {
      if (!fight.sword) {
        fight.sword = swordProp();
        guard.object.add(fight.sword);
      }
      if (!fight.shield) {
        fight.shield = shieldProp();
        guard.object.add(fight.shield);
      }
      holdAtHand(guard.object, fight.sword, rig, "right");
      holdAtHand(guard.object, fight.shield, rig, "left");
    } else if (fight.role === "mage") {
      if (!fight.staff) {
        fight.staff = staffProp(0x9a7fd0);
        guard.object.add(fight.staff);
      }
      holdAtHand(guard.object, fight.staff, rig, "left");
    } else {
      if (!fight.bow) {
        fight.bow = bowProp();
        guard.object.add(fight.bow);
      }
      holdAtHand(guard.object, fight.bow, rig, "left");
    }
  }

  dispose() {
    this.arrows.forEach((arrow) => arrow.mesh.removeFromParent());
    this.arrows.length = 0;
    this.spells.forEach((spell) => spell.mesh.removeFromParent());
    this.spells.length = 0;
    this.bolts.forEach((bolt) => {
      bolt.line.removeFromParent();
      bolt.line.geometry.dispose();
      (bolt.line.material as THREE.Material).dispose();
    });
    this.bolts.length = 0;
    this.orbGeometry.dispose();
    this.shardGeometry.dispose();
    Object.values(this.spellMaterials).forEach((material) => material.dispose());
    this.arrowGeometry.dispose();
    this.arrowMaterial.dispose();
    [...this.guards].forEach((guard) => {
      [guard.fight?.sword, guard.fight?.shield, guard.fight?.bow, guard.fight?.staff].forEach((group) => group && disposeObject(group));
    });
  }
}

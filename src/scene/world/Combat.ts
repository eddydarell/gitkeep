import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import { applyPose, disposeObject, holdAtHand, type PoseResult } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

export interface FightState {
  role: "melee" | "archer";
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
}

interface Arrow {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  shooterId: string;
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

/** Village guards: swordsmen who surround ground threats and archers who shoot at the dragon. */
export class Combat {
  threat: Actor | null = null;
  private guards: Actor[] = [];
  private readonly arrows: Arrow[] = [];
  private readonly arrowGeometry = new THREE.CylinderGeometry(0.012, 0.012, 0.7, 4);
  private readonly arrowMaterial = new THREE.MeshBasicMaterial({ color: 0xe8dcc0 });
  private guardSerial = 0;
  private counterAt = 0;
  private counterTarget: Actor | null = null;
  private counterPhase: "none" | "rear" | "swipe" = "none";
  private counterUntil = 0;
  private engagedAt = 0;

  constructor(private readonly ctx: WorldContext) {}

  get engaged() {
    return this.engagedAt > 0;
  }

  start(threat: Actor) {
    if (this.threat === threat) return;
    this.threat = threat;
    this.engagedAt = 0;
    const { ctx } = this;
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    ctx.sound("deploy", tower);
    const melee = 3;
    const archers = threat.wildlife === "dragon" ? 2 : 0;
    for (let index = 0; index < melee + archers; index += 1) {
      const id = `village-guard-${++this.guardSerial}`;
      const agent: Agent = {
        id, sessionId: id, name: `Guard ${this.guardSerial}`, role: index < melee ? "Village soldier" : "Village archer",
        state: "idle", kind: "villager", color: index < melee ? "#8192a4" : "#7f9b6a",
      };
      const free = ctx.nav.bestCellNear(tower.x, tower.z, 0.5, 6, (cell) =>
        Math.hypot(cell.x - tower.x, cell.z - tower.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? tower;
      const guard = ctx.spawn(agent, { soldier: true, position: free, fadeIn: true });
      guard.archer = index >= melee;
      guard.mode = "fighting";
      guard.fight = {
        role: index < melee ? "melee" : "archer",
        targetId: threat.id,
        slotAngle: (index / melee) * Math.PI * 2 + Math.random() * 0.6,
        phase: "march",
        phaseStartedAt: ctx.now(),
        nextAttackAt: ctx.now() + 1.2 + Math.random(),
        slotReplanAt: 0,
        fall: 0,
        stunnedUntil: 0,
        weight: 0,
      };
      if (index >= melee) guard.fight.post = this.archerPost(index - melee);
      this.guards.push(guard);
    }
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
    this.engagedAt = 0;
    this.counterPhase = "none";
    const { ctx } = this;
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    this.guards.forEach((guard) => {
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
    this.guards = [];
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
    const threat = this.threat;
    this.guards = this.guards.filter((guard) => !guard.disposed);
    if (threat && (threat.disposed || !ctx.actors.has(threat.id))) {
      this.stop();
      return;
    }
    if (threat) this.counterAttack(threat, now, delta);
    this.guards.forEach((guard) => this.updateGuard(guard, threat, delta, now));
    this.updateArrows(delta);
    if (threat && !this.engagedAt && this.guards.some((guard) => guard.fight?.role === "melee" && ["ready", "windup", "strike", "recover"].includes(guard.fight.phase))) {
      this.engagedAt = now;
      ctx.sound("scream", { x: threat.object.position.x, z: threat.object.position.z });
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
        fight.phase = fight.role === "archer" ? "ready" : "march";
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
      threat.hp = Math.max(0, threat.hp - (6 + Math.random() * 4));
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

  private shoot(guard: Actor, threat: Actor) {
    const { ctx } = this;
    const start = guard.object.position.clone();
    start.y += 1.5;
    const speedGuess = threat.dragon?.speed ?? 6;
    const flight = start.distanceTo(threat.object.position) / ARROW_SPEED;
    const forward = new THREE.Vector3(Math.sin(threat.dragon?.heading ?? 0), 0, Math.cos(threat.dragon?.heading ?? 0));
    const target = threat.object.position.clone().addScaledVector(forward, speedGuess * flight);
    target.y += 1.2;
    target.x += (Math.random() - 0.5) * 2.2;
    target.z += (Math.random() - 0.5) * 2.2;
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
    const threat = this.threat;
    for (let index = this.arrows.length - 1; index >= 0; index -= 1) {
      const arrow = this.arrows[index];
      arrow.age += delta;
      arrow.velocity.y -= GRAVITY * delta;
      arrow.mesh.position.addScaledVector(arrow.velocity, delta);
      const direction = arrow.velocity.clone().normalize();
      arrow.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
      let remove = arrow.age > 3.5;
      if (threat && threat.airborne && arrow.mesh.position.distanceTo(threat.object.position.clone().setY(threat.object.position.y + 0.8)) < 1.7) {
        remove = true;
        if (threat.hp !== undefined) threat.hp = Math.max(0, threat.hp - (3.2 + Math.random() * 1.6));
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
    void delta;
    if (threat.airborne || threat.disposed) return;
    const reachFor = (guard: Actor) => threat.species.radius + guard.species.radius + 1.4;
    if (this.counterPhase === "none") {
      if (now < this.counterAt) return;
      const target = this.guards.find((guard) => guard.fight && guard.fight.phase !== "stunned" && guard.fight.phase !== "retreat" &&
        Math.hypot(guard.object.position.x - threat.object.position.x, guard.object.position.z - threat.object.position.z) < reachFor(guard));
      if (!target) return;
      this.counterTarget = target;
      this.counterPhase = "rear";
      this.counterUntil = now + 0.5;
      if (threat.wildlife === "bear") ctx.loco.stop(threat);
      threat.faceTarget = { x: target.object.position.x, z: target.object.position.z };
    } else if (this.counterPhase === "rear") {
      const t = 1 - Math.max(0, this.counterUntil - now) / 0.5;
      if (threat.wildlife === "bear") threat.tilt.rotation.x = -0.55 * Math.min(1, t);
      if (now >= this.counterUntil) {
        this.counterPhase = "swipe";
        this.counterUntil = now + 0.25;
        const swept = threat.wildlife === "dragon"
          ? this.guards.filter((guard) => Math.hypot(guard.object.position.x - threat.object.position.x, guard.object.position.z - threat.object.position.z) < 4.2)
          : this.counterTarget ? [this.counterTarget] : [];
        swept.forEach((guard) => this.knock(guard, threat.object.position, 7, 1.5));
        if (swept.length) ctx.shake(threat.wildlife === "dragon" ? 0.4 : 0.22);
      }
    } else {
      if (threat.wildlife === "bear") threat.tilt.rotation.x *= Math.exp(-8 * delta);
      if (now >= this.counterUntil) {
        this.counterPhase = "none";
        threat.tilt.rotation.x = 0;
        threat.faceTarget = null;
        this.counterAt = now + 2.4 + Math.random() * 1.6;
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
    this.arrowGeometry.dispose();
    this.arrowMaterial.dispose();
    [...this.guards].forEach((guard) => {
      [guard.fight?.sword, guard.fight?.shield, guard.fight?.bow].forEach((group) => group && disposeObject(group));
    });
  }
}

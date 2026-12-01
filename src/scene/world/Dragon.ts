import * as THREE from "three";
import { angleDifference, approach, type Actor } from "../actors/Actor";
import { aimBone } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { emitSceneEvent } from "./progressState";

export type DragonPhase = "approach" | "circle" | "strafe" | "landing" | "grounded" | "takeoff" | "fly-out";

export interface DragonState {
  phase: DragonPhase;
  phaseEndsAt: number;
  phaseStartedAt: number;
  center: Vec2;
  radius: number;
  orbitAngle: number;
  orbitDir: 1 | -1;
  heading: number;
  pitch: number;
  roll: number;
  speed: number;
  vy: number;
  yawRate: number;
  flapPhase: number;
  flapStrength: number;
  strafesLeft: number;
  strafeTarget?: Vec2;
  landing?: Vec2;
  goArounds: number;
  breathUntil: number;
  breathStartedAt: number;
  /** True once the flame sound has played for the current ground breath. */
  flameSounded: boolean;
  nextBreathAt: number;
  nextHitAt: number;
  nextWanderAt: number;
  exitDirection?: Vec2;
  /** The snow dragon breathes ice instead of fire, and leaves the trees alone. */
  crystal: boolean;
}

const CRUISE = 6.2;

export class DragonController {
  constructor(
    private readonly ctx: WorldContext,
    private readonly onFireHit: (victim: Actor, dragon: Actor) => void,
  ) {}

  /** Creates the state for a freshly spawned airborne dragon. */
  begin(actor: Actor, from: Vec2, crystal = false) {
    const { ctx } = this;
    const center = ctx.center;
    const angle = Math.atan2(from.z - center.z, from.x - center.x);
    const orbitDir: 1 | -1 = ctx.random() < 0.5 ? 1 : -1;
    const heading = Math.atan2(center.x - from.x, center.z - from.z);
    const ground = ctx.worldHeight(from.x, from.z, 0);
    actor.object.position.set(from.x, ground + 14, from.z);
    actor.dragon = {
      phase: "approach",
      phaseEndsAt: 0,
      phaseStartedAt: ctx.now(),
      center: { ...center },
      radius: 11.5,
      orbitAngle: angle,
      orbitDir,
      heading,
      pitch: 0,
      roll: 0,
      speed: CRUISE,
      vy: 0,
      yawRate: 0,
      flapPhase: 0,
      flapStrength: 0.35,
      strafesLeft: 1 + Math.floor(ctx.random() * 2),
      goArounds: 0,
      breathUntil: 0,
      breathStartedAt: 0,
      flameSounded: false,
      nextBreathAt: 0,
      nextHitAt: 0,
      nextWanderAt: 0,
      crystal,
    };
    actor.airborne = true;
    actor.mode = "flying";
    actor.hp = actor.maxHp = 170;
    actor.yaw = heading;
    actor.rig?.play("Idle", { fade: 0.2 });
  }

  /** True while the dragon counts as a danger to the village. */
  isThreatening(actor: Actor): boolean {
    return Boolean(actor.dragon && actor.dragon.phase !== "fly-out");
  }

  update(actor: Actor, delta: number, now: number): void {
    const state = actor.dragon;
    if (!state) return;
    switch (state.phase) {
      case "approach": this.approach(actor, state, delta, now); break;
      case "circle": this.circle(actor, state, delta, now); break;
      case "strafe": this.strafe(actor, state, delta, now); break;
      case "landing": this.landing(actor, state, delta, now); break;
      case "grounded": this.grounded(actor, state, delta, now); break;
      case "takeoff": this.takeoff(actor, state, delta, now); break;
      case "fly-out": this.flyOut(actor, state, delta, now); break;
    }
    if (actor.airborne && actor.hp !== undefined && actor.hp <= (actor.maxHp ?? 1) * 0.2 &&
        state.phase !== "fly-out" && state.phase !== "takeoff") {
      emitSceneEvent("dragon-slain", 20_000);
      this.retreat(actor, state, now);
    }
  }

  /** Sends the dragon away without a fight (used when night falls). */
  dismiss(actor: Actor, now: number) {
    const state = actor.dragon;
    if (!state || state.phase === "fly-out" || state.phase === "takeoff") return;
    if (actor.airborne) this.retreat(actor, state, now);
    else this.beginTakeoff(actor, state, now);
  }

  /** Overrides wing, leg and tail bones after the mixer has run. */
  pose(actor: Actor, delta: number) {
    const state = actor.dragon;
    const rig = actor.rig;
    if (!state || !rig) return;
    state.flapPhase += delta * Math.PI * 2 * (0.9 + 2.1 * state.flapStrength);
    const airborne = actor.airborne;
    const flying = airborne || state.phase === "takeoff";
    const facing = actor.tilt.getWorldQuaternion(new THREE.Quaternion());
    const direction = new THREE.Vector3();
    const aim = (boneName: string, childName: string, x: number, y: number, z: number, weight: number) => {
      const bone = rig.bone(boneName);
      const child = rig.bone(childName);
      if (!bone || !child) return;
      aimBone(bone, child, direction.set(x, y, z).normalize().applyQuaternion(facing), weight);
    };
    const strength = state.flapStrength;
    const stroke = Math.sin(state.flapPhase);
    const lag = Math.sin(state.flapPhase - 0.8);
    const wingWeight = flying ? 1 : state.phase === "landing" ? 1 : 0;
    if (wingWeight > 0) {
      for (const side of [1, -1] as const) {
        const prefix = side === 1 ? "left" : "right";
        aim(`${prefix}wing`, `${prefix}wingfore`, 0.95 * side, 0.1 + 0.85 * strength * stroke, -0.2, wingWeight);
        aim(`${prefix}wingfore`, `${prefix}winghand`, 0.95 * side, 0.06 + 0.95 * strength * lag, -0.35, wingWeight);
      }
      aim("tail", "tailmid", -state.yawRate * 0.5, -0.1 + 0.15 * Math.sin(state.flapPhase * 0.5), -1, 0.8);
      aim("tailmid", "tailtip", -state.yawRate * 0.8, -0.05, -1, 0.7);
      aim("lefthindupleg", "lefthindleg", 0.2, -0.55, -0.8, 0.65);
      aim("righthindupleg", "righthindleg", -0.2, -0.55, -0.8, 0.65);
      aim("leftfrontupleg", "leftfrontelbow", 0.2, -0.65, 0.55, 0.55);
      aim("rightfrontupleg", "rightfrontelbow", -0.2, -0.65, 0.55, 0.55);
    }
  }

  private breathCue(actor: Actor) {
    return actor.dragon?.crystal ? "crystalBreath" : "flame";
  }

  private breathe(actor: Actor, now: number, aimDown = 0.18) {
    const { ctx } = this;
    const rig = actor.rig;
    const head = rig?.bone("head");
    const origin = head ? head.getWorldPosition(new THREE.Vector3()) : actor.object.position.clone().setY(actor.object.position.y + 1.8);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(actor.tilt.getWorldQuaternion(new THREE.Quaternion()));
    forward.y -= aimDown;
    forward.normalize();
    origin.addScaledVector(forward, 0.7);
    const crystal = Boolean(actor.dragon?.crystal);
    for (let index = 0; index < 5; index += 1) {
      ctx.flames.emit({
        position: origin,
        velocity: forward.clone().multiplyScalar(6.5 + Math.random() * 2),
        spread: 1.4,
        life: 0.55,
        size: 0.55,
        grow: 1.8,
        color: crystal ? (Math.random() < 0.5 ? 0x7fd8ff : 0xe6f9ff) : Math.random() < 0.5 ? 0xff7a1a : 0xffc23d,
        drag: 0.8,
      });
    }
    if (Math.random() < 0.35) {
      ctx.smoke.emit({ position: origin.clone().addScaledVector(forward, 3), velocity: new THREE.Vector3(0, 1, 0), spread: 0.8, life: 1.3, size: 0.5, grow: 2, color: crystal ? 0xcfe9f7 : 0x3b3834 });
    }
    // Everything caught in the cone is scorched.
    if (now >= actor.dragon!.nextHitAt) {
      actor.dragon!.nextHitAt = now + 0.35;
      if (!crystal) ctx.scorchTrees(origin, forward, 8);
      ctx.actors.forEach((other) => {
        if (other === actor || other.kind === "agent" || other.mode === "dying") return;
        const to = new THREE.Vector3(other.object.position.x - origin.x, 0, other.object.position.z - origin.z);
        const distance = to.length();
        if (distance > 7.5 || distance < 0.1) return;
        const flat = forward.clone().setY(0).normalize();
        if (flat.dot(to.normalize()) < 0.8) return;
        this.onFireHit(other, actor);
      });
    }
  }

  private flightStep(
    actor: Actor, state: DragonState, target: Vec2, altitude: number, speed: number, delta: number,
    turnRate = 0.95, climbGain = 1.1,
  ) {
    const { ctx } = this;
    const position = actor.object.position;
    const ground = ctx.worldHeight(position.x, position.z, 0);
    const current = position.y - ground;
    const desired = Math.atan2(target.x - position.x, target.z - position.z);
    const difference = angleDifference(desired, state.heading);
    const step = THREE.MathUtils.clamp(difference, -turnRate * delta, turnRate * delta);
    state.heading += step;
    state.yawRate += ((step / Math.max(delta, 1e-3)) - state.yawRate) * (1 - Math.exp(-4 * delta));
    state.speed = approach(state.speed, speed, 2.4 * delta);
    const climb = THREE.MathUtils.clamp((altitude - current) * climbGain, -4.8, 4.2);
    state.vy += (climb - state.vy) * (1 - Math.exp(-2.4 * delta));
    position.x += Math.sin(state.heading) * state.speed * delta;
    position.z += Math.cos(state.heading) * state.speed * delta;
    position.y += state.vy * delta;
    if (position.y < ground + 0.15 && state.phase !== "landing") position.y = ground + 0.15;
    const pitchTarget = -Math.atan2(state.vy, Math.max(state.speed, 2.5)) * 0.95;
    const rollTarget = THREE.MathUtils.clamp(-state.yawRate * 1.15, -0.72, 0.72);
    state.pitch += (pitchTarget - state.pitch) * (1 - Math.exp(-3 * delta));
    state.roll += (rollTarget - state.roll) * (1 - Math.exp(-2.6 * delta));
    actor.yaw = state.heading;
    actor.object.rotation.y = state.heading;
    actor.tilt.rotation.set(state.pitch, 0, state.roll);
    const climbing = state.vy > 0.8 || state.speed < 3.5;
    const target01 = climbing ? 1 : 0.28 + 0.1 * Math.sin(ctx.now() * 0.9);
    state.flapStrength += (target01 - state.flapStrength) * (1 - Math.exp(-2.2 * delta));
  }

  private setPhase(actor: Actor, state: DragonState, phase: DragonPhase, now: number, duration = 0) {
    state.phase = phase;
    state.phaseStartedAt = now;
    state.phaseEndsAt = duration ? now + duration : 0;
    void actor;
  }

  private approach(actor: Actor, state: DragonState, delta: number, now: number) {
    const entry: Vec2 = {
      x: state.center.x + Math.cos(state.orbitAngle) * state.radius,
      z: state.center.z + Math.sin(state.orbitAngle) * state.radius,
    };
    this.flightStep(actor, state, entry, 9, CRUISE, delta);
    const position = actor.object.position;
    const distance = Math.hypot(position.x - state.center.x, position.z - state.center.z);
    if (distance < state.radius + 2.5) {
      state.orbitAngle = Math.atan2(position.z - state.center.z, position.x - state.center.x);
      this.setPhase(actor, state, "circle", now, 11 + this.ctx.random() * 5);
    }
  }

  private circle(actor: Actor, state: DragonState, delta: number, now: number) {
    const position = actor.object.position;
    state.orbitAngle = Math.atan2(position.z - state.center.z, position.x - state.center.x);
    const ahead = state.orbitAngle + state.orbitDir * 0.55;
    const target: Vec2 = {
      x: state.center.x + Math.cos(ahead) * state.radius,
      z: state.center.z + Math.sin(ahead) * state.radius,
    };
    this.flightStep(actor, state, target, 8.5 + Math.sin(now * 0.45) * 1.3, CRUISE, delta, 1.1);
    if (state.phaseEndsAt && now >= state.phaseEndsAt) {
      if (state.strafesLeft > 0) {
        state.strafesLeft -= 1;
        const spot = this.ctx.nav.randomCell(() => this.ctx.random(), 0.5, (cell) =>
          Math.hypot(cell.x - state.center.x, cell.z - state.center.z) < 7) ?? state.center;
        state.strafeTarget = spot;
        this.setPhase(actor, state, "strafe", now, 14);
      } else {
        this.beginLanding(actor, state, now);
      }
    }
  }

  private strafe(actor: Actor, state: DragonState, delta: number, now: number) {
    const target = state.strafeTarget ?? state.center;
    const position = actor.object.position;
    const distance = Math.hypot(target.x - position.x, target.z - position.z);
    const passed = distance < 3;
    if (passed && !state.exitDirection) state.exitDirection = { x: Math.sin(state.heading), z: Math.cos(state.heading) };
    const aim: Vec2 = state.exitDirection
      ? { x: position.x + state.exitDirection.x * 20, z: position.z + state.exitDirection.z * 20 }
      : target;
    const diveAltitude = state.exitDirection ? 8.5 : Math.max(3.6, Math.min(8.5, distance * 0.55));
    this.flightStep(actor, state, aim, diveAltitude, CRUISE + 0.8, delta, 1.2);
    if (!state.exitDirection && distance < 14 && distance > 2.5) {
      if (now >= state.breathUntil) this.ctx.sound(this.breathCue(actor), { x: position.x, z: position.z });
      this.breathe(actor, now, 0.32);
      state.breathUntil = now + 0.1;
    }
    if (state.exitDirection && (now - state.phaseStartedAt > 13 || Math.hypot(position.x - state.center.x, position.z - state.center.z) > state.radius + 3 ||
        now > state.breathUntil + 3)) {
      state.exitDirection = undefined;
      this.setPhase(actor, state, "circle", now, 5 + this.ctx.random() * 3);
    }
    if (!state.exitDirection && now - state.phaseStartedAt > 13) this.setPhase(actor, state, "circle", now, 4);
  }

  private beginLanding(actor: Actor, state: DragonState, now: number) {
    const { ctx } = this;
    const spot = state.landing ?? ctx.nav.bestCellNear(ctx.center.x, ctx.center.z, 1.5, 14, (cell) => {
      const open = ctx.nav.clearanceAt(cell.x, cell.z);
      return Math.hypot(cell.x - ctx.center.x, cell.z - ctx.center.z) - open * 3;
    }) ?? ctx.center;
    state.landing = spot;
    this.setPhase(actor, state, "landing", now, 0);
  }

  private landing(actor: Actor, state: DragonState, delta: number, now: number) {
    const { ctx } = this;
    const spot = state.landing ?? state.center;
    const position = actor.object.position;
    const distance = Math.hypot(spot.x - position.x, spot.z - position.z);
    const ground = ctx.worldHeight(spot.x, spot.z, 0);
    const altitude = position.y - ground;
    if (distance < 6 && altitude > 3.2 && state.goArounds < 2) {
      state.goArounds += 1;
      this.setPhase(actor, state, "circle", now, 4.5);
      state.strafesLeft = 0;
      return;
    }
    const slope = Math.max(0, (distance - 1.2) * 0.4);
    const speed = THREE.MathUtils.lerp(1.5, CRUISE, THREE.MathUtils.clamp(distance / 12, 0, 1));
    this.flightStep(actor, state, spot, slope, speed, delta, 1.4, 1.6);
    const flare = THREE.MathUtils.clamp(1 - distance / 4, 0, 1);
    state.flapStrength = Math.max(state.flapStrength, 0.5 + flare * 0.5);
    state.pitch += (-0.35 * flare - state.pitch) * Math.min(1, delta * 3);
    actor.tilt.rotation.x = state.pitch;
    if (distance < 1.6 && altitude < 0.7) this.touchDown(actor, state, now);
  }

  private touchDown(actor: Actor, state: DragonState, now: number) {
    const { ctx } = this;
    const position = actor.object.position;
    actor.airborne = false;
    actor.mode = "incursion";
    actor.yaw = state.heading;
    actor.y = position.y;
    actor.tilt.rotation.set(0, 0, 0);
    actor.speed = 0.5;
    actor.moving = false;
    state.pitch = 0;
    state.roll = 0;
    state.flapStrength = 0;
    this.setPhase(actor, state, "grounded", now, 11 + ctx.random() * 6);
    state.nextBreathAt = now + 1.8;
    state.nextWanderAt = now + 2.5;
    actor.rig?.play("Idle", { fade: 0.3 });
    const dust = new THREE.Vector3(position.x, actor.y + 0.2, position.z);
    for (let index = 0; index < 28; index += 1) {
      const angle = (index / 28) * Math.PI * 2;
      ctx.smoke.emit({
        position: dust,
        velocity: new THREE.Vector3(Math.cos(angle) * 3.2, 0.7, Math.sin(angle) * 3.2),
        spread: 0.6, life: 1.4, size: 0.9, grow: 2.2, color: 0xb9a37b, drag: 1.6,
      });
    }
    ctx.shake(0.45);
    ctx.sound("roar", { x: position.x, z: position.z });
  }

  private grounded(actor: Actor, state: DragonState, delta: number, now: number) {
    const { ctx } = this;
    void delta;
    actor.flight = undefined;
    const done = actor.hp !== undefined && actor.hp <= 0;
    if (done || (state.phaseEndsAt && now >= state.phaseEndsAt)) {
      this.beginTakeoff(actor, state, now);
      return;
    }
    if (now < state.breathUntil) {
      if (now - state.breathStartedAt > 0.8) {
        if (!state.flameSounded) {
          state.flameSounded = true;
          ctx.sound(this.breathCue(actor), { x: actor.object.position.x, z: actor.object.position.z });
        }
        this.breathe(actor, now, 0.05);
      }
      return;
    }
    if (now >= state.nextBreathAt) {
      let nearest: Actor | null = null;
      let best = 9;
      ctx.actors.forEach((other) => {
        if (other === actor || other.airborne || other.mode === "dying" || other.wildlife === "bear") return;
        const distance = Math.hypot(other.object.position.x - actor.object.position.x, other.object.position.z - actor.object.position.z);
        if (distance < best) {
          best = distance;
          nearest = other;
        }
      });
      state.nextBreathAt = now + 4.5 + ctx.random() * 3;
      if (nearest) {
        const target = nearest as Actor;
        actor.faceTarget = { x: target.object.position.x, z: target.object.position.z };
        ctx.loco.stop(actor);
        ctx.oneShot(actor, "FireBreath");
        state.breathStartedAt = now;
        state.flameSounded = false;
        state.breathUntil = now + 3.2;
        return;
      }
    }
    if (!actor.moving && now >= state.nextWanderAt) {
      state.nextWanderAt = now + 3.5 + ctx.random() * 2.5;
      const spot = ctx.nav.randomCell(() => ctx.random(), actor.species.radius + 0.1, (cell) =>
        Math.hypot(cell.x - actor.object.position.x, cell.z - actor.object.position.z) < 7);
      if (spot) ctx.loco.route(actor, spot, { speed: "walk" });
    }
  }

  private beginTakeoff(actor: Actor, state: DragonState, now: number) {
    const { ctx } = this;
    ctx.loco.stop(actor);
    actor.faceTarget = null;
    actor.airborne = true;
    actor.mode = "flying";
    state.heading = actor.yaw;
    state.speed = 1;
    state.vy = 0;
    const away = this.awayDirection(actor, state);
    state.exitDirection = away;
    state.flapStrength = 1;
    actor.rig?.play("Idle", { fade: 0.2 });
    this.setPhase(actor, state, "takeoff", now, 0);
    ctx.shake(0.25);
  }

  private awayDirection(actor: Actor, state: DragonState): Vec2 {
    const dx = actor.object.position.x - state.center.x;
    const dz = actor.object.position.z - state.center.z;
    const length = Math.hypot(dx, dz) || 1;
    return { x: dx / length, z: dz / length };
  }

  private takeoff(actor: Actor, state: DragonState, delta: number, now: number) {
    const { ctx } = this;
    const position = actor.object.position;
    const exit = state.exitDirection ?? { x: 1, z: 0 };
    const aim: Vec2 = { x: position.x + exit.x * 25, z: position.z + exit.z * 25 };
    const progress = THREE.MathUtils.clamp((now - state.phaseStartedAt) / 3, 0, 1);
    this.flightStep(actor, state, aim, 2 + progress * 9, THREE.MathUtils.lerp(1.2, CRUISE, progress), delta, 1.2, 1.4);
    state.flapStrength = 1;
    if (Math.random() < delta * 25 && position.y - ctx.worldHeight(position.x, position.z, 0) < 3) {
      ctx.smoke.emit({
        position: new THREE.Vector3(position.x, ctx.worldHeight(position.x, position.z, 0) + 0.3, position.z),
        velocity: new THREE.Vector3((Math.random() - 0.5) * 4, 0.8, (Math.random() - 0.5) * 4),
        life: 1.1, size: 0.8, grow: 2, color: 0xb9a37b,
      });
    }
    if (position.y - ctx.worldHeight(position.x, position.z, 0) > 7) {
      state.exitDirection = exit;
      this.setPhase(actor, state, "fly-out", now, 0);
    }
  }

  private retreat(actor: Actor, state: DragonState, now: number) {
    state.exitDirection = this.awayDirection(actor, state);
    this.setPhase(actor, state, "fly-out", now, 0);
  }

  private flyOut(actor: Actor, state: DragonState, delta: number, now: number) {
    const { ctx } = this;
    void now;
    const position = actor.object.position;
    const exit = state.exitDirection ?? this.awayDirection(actor, state);
    const aim: Vec2 = { x: position.x + exit.x * 30, z: position.z + exit.z * 30 };
    this.flightStep(actor, state, aim, 11, CRUISE + 0.8, delta, 0.8);
    const b = ctx.bounds;
    if (position.x < b.minX - 9 || position.x > b.maxX + 9 || position.z < b.minZ - 9 || position.z > b.maxZ + 9) {
      ctx.remove(actor);
    }
  }
}

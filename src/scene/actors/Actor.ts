import * as THREE from "three";
import type { Agent } from "../../types";
import type { AgentVisual } from "../agents/AgentVisual";
import type { Species } from "../species";
import type { NavGrid, Vec2 } from "../nav/NavGrid";
import type { AnimRig } from "./AnimRig";
import type { DragonState } from "../world/Dragon";
import type { FightState } from "../world/Combat";
import type { GreetState } from "../world/Greetings";

export type WildlifeKind = "cat" | "rat" | "pigeon" | "chicken" | "fox" | "rabbit" | "bear" | "dragon" | "wolf" | "stag" | "crow" | "butterfly" | "dog" | "owl" | "santa"
  | "boar" | "colossus" | "frog" | "duck" | "cricket";
export type ActorMode = "roaming" | "fleeing" | "hunting" | "incursion" | "exiting" | "flying" | "fighting" | "dying" | "entering" | "leaving" | "puddle" | "tending";

export interface Actor extends Agent {
  object: THREE.Group;
  tilt: THREE.Group;
  body: THREE.Object3D | null;
  rig: AnimRig | null;
  visual: AgentVisual | null;
  species: Species;
  modelScale: number;
  loaded: boolean;
  disposed: boolean;

  path: Vec2[];
  pathIndex: number;
  goal: Vec2 | null;
  moving: boolean;
  speed: number;
  targetSpeed: number;
  yaw: number;
  /** Smoothed height of the feet above the world origin. */
  y: number;
  faceTarget: Vec2 | null;
  stuck: number;
  probeAt: number;
  probe: Vec2;
  sidestepAt: number;
  onArrive?: () => void;
  nextDecisionAt: number;

  mode: ActorMode;
  randomState: number;
  phase: number;
  bornAt: number;
  wildlife?: WildlifeKind;
  worldActor: boolean;
  permanent?: boolean;
  lifetimeEndsAt?: number;
  preyId?: string;
  threatId?: string;
  home?: Vec2;
  digestUntil?: number;
  apprentice?: boolean;
  parentActorId?: string;
  soldier?: boolean;
  archer?: boolean;
  /** A permanent villager who is not a quest villager: never sent to bed or removed by shelter logic (the priest). */
  resident?: boolean;
  /** A transient ambient visitor (the bard): not an agent, so agent sync and shelter logic leave it alone. */
  ambient?: boolean;
  /** Cannot be knocked down by raiders or fire (the frog prince while he ascends). */
  immune?: boolean;
  /** Extra height (m) added to where the nameplate and speech bubble float, for actors lifted off the ground. */
  labelLift?: number;

  fade: number;
  fadeTarget: number;
  fadeRate: number;
  onFaded?: () => void;
  dyingAt?: number;

  hp?: number;
  maxHp?: number;
  hitFlash?: number;
  airborne: boolean;
  flight?: { direction: THREE.Vector3; height: number; speed: number };
  dragon?: DragonState;
  fight?: FightState;
  /** Set while the character is waving back at a click (or Santa is celebrating). */
  greet?: GreetState;
  /** Set while this villager is in the bard's audience, leaving them free for the song. */
  listening?: boolean;
  /** Runs every frame after the animation mixer, to pose bones by hand (the priestess singing and dancing). */
  extraPose?: (now: number) => void;
  displayCost?: number;
  agentBehavior?: string;
  oneShotUntil?: number;
  activitySince: number;
  atStation: boolean;
  waitingForSubagents?: boolean;
  slot?: Vec2;
  leaveDeadline?: number;

  /** Dog behaviour: lying down for the night, guarding against a threat, following a villager. */
  sleeping?: boolean;
  alerted?: boolean;
  barkedAt?: number;
  nextBarkAt?: number;
  followId?: string;
  followUntil?: number;
  nextFollowAt?: number;
  followReplanAt?: number;
  sleepSpot?: Vec2;

  /** Rain-day behaviour: the puddle a frog, duck or cricket stays by, and the dog's puddle visit. */
  puddleId?: number;
  visit?: { stage: "approach" | "play" | "leave"; puddle: number; until: number; nextMoveAt: number };
  /** While set in the future, the actor moves at a reduced speed (frost spell). */
  slowUntil?: number;
}

export function actorPriority(actor: Actor): number {
  let value = actor.species.priority;
  if (actor.mode === "hunting" || actor.mode === "fleeing" || actor.mode === "fighting") value += 25;
  if (!actor.moving) value = Math.min(value, 8) + (actor.species.key === "agent" ? 4 : 0);
  return value;
}

export function isGrounded(actor: Actor): boolean {
  return !actor.airborne && actor.mode !== "dying";
}

interface RouteOptions {
  speed?: "walk" | "run" | number;
  avoid?: { x: number; z: number; radius: number };
  onArrive?: () => void;
}

const CELL = 2.2;

/** Steering, avoidance and collision for everything that walks. */
export class Locomotion {
  private readonly buckets = new Map<number, Actor[]>();
  private readonly list: Actor[] = [];
  private readonly scratch = new THREE.Vector2();
  readonly nav: NavGrid;
  /** Simulation time in seconds, set by the scene every frame. */
  time = 0;

  constructor(nav: NavGrid, private readonly actors: Map<string, Actor>, private readonly random: () => number) {
    this.nav = nav;
  }

  /** Rebuilds the neighbour lookup; call once per frame before updating actors. */
  index() {
    this.buckets.clear();
    this.list.length = 0;
    this.actors.forEach((actor) => {
      if (!isGrounded(actor)) return;
      this.list.push(actor);
      const key = this.key(actor.object.position.x, actor.object.position.z);
      const bucket = this.buckets.get(key);
      if (bucket) bucket.push(actor);
      else this.buckets.set(key, [actor]);
    });
  }

  private key(x: number, z: number) {
    return Math.floor(x / CELL) * 4096 + Math.floor(z / CELL);
  }

  private near(x: number, z: number, radius: number, visit: (other: Actor) => void) {
    const reach = Math.ceil(radius / CELL);
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let dx = -reach; dx <= reach; dx += 1) {
      for (let dz = -reach; dz <= reach; dz += 1) {
        const bucket = this.buckets.get((cx + dx) * 4096 + (cz + dz));
        if (bucket) bucket.forEach(visit);
      }
    }
  }

  place(actor: Actor, position: Vec2) {
    actor.object.position.set(position.x, 0, position.z);
    actor.y = this.nav.groundAt(position.x, position.z, 0);
    actor.object.position.y = actor.y;
    actor.path = [];
    actor.goal = null;
    actor.moving = false;
    actor.speed = 0;
  }

  stop(actor: Actor) {
    actor.moving = false;
    actor.path = [];
    actor.pathIndex = 0;
    actor.goal = null;
    actor.targetSpeed = 0;
    actor.onArrive = undefined;
  }

  occupied(point: Vec2, radius: number, exceptId?: string, gap = 0.45): boolean {
    for (const other of this.actors.values()) {
      if (other.id === exceptId || other.airborne || other.mode === "dying") continue;
      const margin = radius + other.species.radius + gap;
      if (Math.hypot(other.object.position.x - point.x, other.object.position.z - point.z) < margin) return true;
      if (other.goal && Math.hypot(other.goal.x - point.x, other.goal.z - point.z) < margin) return true;
    }
    return false;
  }

  /** A free, reachable spot close to `near`, so crowds spread out instead of stacking. */
  freeSpot(near: Vec2, actor: Actor, within = 3.2): Vec2 | null {
    const radius = actor.species.radius;
    const direct = this.nav.nearestWalkable(near.x, near.z, radius + 0.08, 6, true);
    if (direct && !this.occupied(direct, radius, actor.id)) return direct;
    return this.nav.bestCellNear(near.x, near.z, radius + 0.08, within + 3, (point) => {
      if (this.occupied(point, radius, actor.id)) return Infinity;
      return Math.hypot(point.x - near.x, point.z - near.z) + this.random() * 0.4;
    });
  }

  route(actor: Actor, destination: Vec2, options: RouteOptions = {}): boolean {
    const radius = actor.species.radius;
    const from = { x: actor.object.position.x, z: actor.object.position.z };
    const path = this.nav.findPath(from, destination, { radius, avoid: options.avoid, smooth: true });
    if (!path) return false;
    const goal = path.length ? path[path.length - 1] : from;
    actor.path = path;
    actor.pathIndex = 0;
    actor.faceTarget = null;
    actor.goal = goal;
    actor.moving = Math.hypot(goal.x - from.x, goal.z - from.z) > 0.2;
    actor.stuck = 0;
    actor.probe = { x: from.x, z: from.z };
    actor.onArrive = options.onArrive;
    const speed = options.speed ?? "walk";
    actor.targetSpeed = typeof speed === "number" ? speed : speed === "run" ? actor.species.run : actor.species.walk;
    if (!actor.moving) {
      actor.path = [];
      actor.goal = null;
      const done = actor.onArrive;
      actor.onArrive = undefined;
      done?.();
    }
    return true;
  }

  /** Moves one actor for a frame. Returns true if it finished its route this frame. */
  step(actor: Actor, delta: number, now: number): boolean {
    const position = actor.object.position;
    let arrived = false;
    let desiredSpeed = 0;

    if (actor.moving) {
      const waypoint = actor.path[Math.min(actor.pathIndex, actor.path.length - 1)];
      if (!waypoint) {
        actor.moving = false;
      } else {
        const toX = waypoint.x - position.x;
        const toZ = waypoint.z - position.z;
        const distance = Math.hypot(toX, toZ);
        const isLast = actor.pathIndex >= actor.path.length - 1;
        const arrive = isLast ? 0.14 : Math.max(0.3, actor.speed * 0.14);
        if (distance < arrive) {
          actor.pathIndex += 1;
          if (actor.pathIndex >= actor.path.length) {
            actor.moving = false;
            actor.goal = null;
            actor.path = [];
            arrived = true;
          }
        } else {
          const desiredX = toX / distance;
          const desiredZ = toZ / distance;
          const steer = this.avoidance(actor, desiredX, desiredZ);
          const targetYaw = Math.atan2(steer.x, steer.z);
          const turn = angleDifference(targetYaw, actor.yaw);
          let scale = 1 - Math.min(1, Math.abs(turn) / Math.PI) * 0.75;
          if (Math.abs(turn) > 1.1) scale = Math.min(scale, 0.2);
          if (isLast) scale = Math.min(scale, Math.max(0.3, distance / 1.1));
          scale = Math.min(scale, steer.slow);
          desiredSpeed = actor.targetSpeed * scale * (actor.slowUntil !== undefined && now < actor.slowUntil ? 0.45 : 1);
          actor.yaw = turnToward(actor.yaw, targetYaw, actor.species.turn * delta);
        }
      }
    }

    actor.speed = approach(actor.speed, desiredSpeed, (desiredSpeed > actor.speed ? actor.species.accel : actor.species.accel * 1.6) * delta);
    if (actor.speed > 0.01) {
      const next = {
        x: position.x + Math.sin(actor.yaw) * actor.speed * delta,
        z: position.z + Math.cos(actor.yaw) * actor.speed * delta,
      };
      const resolved = this.nav.slide(position.x, position.z, next.x, next.z, actor.species.radius);
      position.x = resolved.x;
      position.z = resolved.z;
    } else if (actor.faceTarget) {
      const aim = Math.atan2(actor.faceTarget.x - position.x, actor.faceTarget.z - position.z);
      actor.yaw = turnToward(actor.yaw, aim, actor.species.turn * delta);
    }

    if (actor.moving && now >= actor.probeAt) {
      const moved = Math.hypot(position.x - actor.probe.x, position.z - actor.probe.z);
      const expected = actor.targetSpeed * 0.5;
      actor.stuck = moved < expected * 0.2 ? actor.stuck + 0.5 : Math.max(0, actor.stuck - 0.5);
      actor.probe = { x: position.x, z: position.z };
      actor.probeAt = now + 0.5;
      if (actor.stuck >= 1 && actor.goal && Math.hypot(actor.goal.x - position.x, actor.goal.z - position.z) < 0.9) {
        // Crowded at the destination: close enough counts as arrived.
        const done = actor.onArrive;
        this.stop(actor);
        done?.();
      } else if (actor.stuck >= 1 && actor.goal) {
        const goal = actor.goal;
        const speed = actor.targetSpeed;
        const callback = actor.onArrive;
        actor.stuck = 0;
        if (!this.route(actor, goal, { speed, onArrive: callback })) this.stop(actor);
      }
    }

    actor.object.rotation.y = actor.yaw;
    if (!this.nav.isWalkable(position.x, position.z, actor.species.radius * 0.6)) {
      const safe = this.nav.nearestWalkable(position.x, position.z, actor.species.radius * 0.6, 3, false);
      if (safe) {
        position.x = safe.x;
        position.z = safe.z;
      }
    }
    const targetY = this.nav.groundAt(position.x, position.z, actor.y);
    actor.y += (targetY - actor.y) * (1 - Math.exp(-14 * delta));
    position.y = actor.y;
    if (arrived) {
      const done = actor.onArrive;
      actor.onArrive = undefined;
      done?.();
    }
    return arrived;
  }

  /** Predictive avoidance: steer around neighbours, yielding to higher priorities. */
  private avoidance(actor: Actor, desiredX: number, desiredZ: number) {
    const position = actor.object.position;
    const myPriority = actorPriority(actor);
    let steerX = desiredX;
    let steerZ = desiredZ;
    let slow = 1;
    const look = actor.species.radius + 1.6;
    this.near(position.x, position.z, look + 1, (other) => {
      if (other === actor || other.airborne) return;
      if (actor.preyId === other.id || other.preyId === actor.id || actor.fight?.targetId === other.id || other.fight?.targetId === actor.id) return;
      const dx = other.object.position.x - position.x;
      const dz = other.object.position.z - position.z;
      const distance = Math.hypot(dx, dz);
      const sum = actor.species.radius + other.species.radius;
      if (distance < 1e-4 || distance > sum + 1.5) return;
      const forward = (dx * desiredX + dz * desiredZ) / distance;
      if (forward < -0.25) return;
      const theirPriority = actorPriority(other);
      const weight = theirPriority > myPriority ? 1 : theirPriority === myPriority ? 0.7 : 0.35;
      const closeness = Math.min(1, (sum + 1.1 - distance) / 1.1);
      const sideX = -desiredZ;
      const sideZ = desiredX;
      const sign = (dx * sideX + dz * sideZ) > 0 ? -1 : 1;
      steerX += sideX * sign * closeness * weight * 1.7 - (dx / distance) * closeness * weight * 0.5;
      steerZ += sideZ * sign * closeness * weight * 1.7 - (dz / distance) * closeness * weight * 0.5;
      if (forward > 0.35 && distance < sum + 0.7 && theirPriority >= myPriority) {
        slow = Math.min(slow, 0.25 + 0.75 * Math.max(0, (distance - sum) / 0.7));
      }
      if (!other.moving && theirPriority < myPriority && distance < sum + 0.9 && forward > 0.4) this.sidestep(other, actor, this.time);
    });
    const length = Math.hypot(steerX, steerZ);
    if (length < 0.001) return { x: desiredX, z: desiredZ, slow };
    return { x: steerX / length, z: steerZ / length, slow };
  }

  /** An idle actor walks a pace to the side rather than being shoved. */
  private sidestep(idle: Actor, mover: Actor, time: number) {
    if (time < idle.sidestepAt || idle.mode === "dying" || idle.soldier || idle.fight) return;
    idle.sidestepAt = time + 2.5;
    const dx = idle.object.position.x - mover.object.position.x;
    const dz = idle.object.position.z - mover.object.position.z;
    const side = (dx * Math.cos(mover.yaw) - dz * Math.sin(mover.yaw)) > 0 ? 1 : -1;
    const spot = {
      x: idle.object.position.x + Math.cos(mover.yaw) * side * 1.5,
      z: idle.object.position.z - Math.sin(mover.yaw) * side * 1.5,
    };
    const free = this.freeSpot(spot, idle, 1.5);
    if (free) this.route(idle, free, { speed: "walk" });
  }

  /** Pushes overlapping actors apart without ever leaving walkable ground. */
  separate(delta: number) {
    const list = this.list;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      this.near(a.object.position.x, a.object.position.z, 2, (b) => {
        if (b.id <= a.id || b.airborne) return;
        if (a.preyId === b.id || b.preyId === a.id || a.fight?.targetId === b.id || b.fight?.targetId === a.id) return;
        if (a.mode === "dying" || b.mode === "dying") return;
        const dx = a.object.position.x - b.object.position.x;
        const dz = a.object.position.z - b.object.position.z;
        const minimum = a.species.radius + b.species.radius;
        const distance = Math.hypot(dx, dz);
        if (distance >= minimum) return;
        this.scratch.set(dx, dz);
        if (distance < 1e-4) {
          const angle = (hash(a.id) ^ hash(b.id)) % 628 / 100;
          this.scratch.set(Math.cos(angle), Math.sin(angle));
        } else {
          this.scratch.multiplyScalar(1 / distance);
        }
        const overlap = Math.min(minimum - distance, 4 * delta + 0.02);
        const pa = actorPriority(a);
        const pb = actorPriority(b);
        const shareA = pb / (pa + pb);
        this.shove(a, this.scratch.x * overlap * shareA, this.scratch.y * overlap * shareA);
        this.shove(b, -this.scratch.x * overlap * (1 - shareA), -this.scratch.y * overlap * (1 - shareA));
      });
    }
  }

  private shove(actor: Actor, dx: number, dz: number) {
    const position = actor.object.position;
    const resolved = this.nav.slide(position.x, position.z, position.x + dx, position.z + dz, actor.species.radius);
    position.x = resolved.x;
    position.z = resolved.z;
  }
}

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

export function angleDifference(target: number, current: number): number {
  let difference = (target - current) % (Math.PI * 2);
  if (difference > Math.PI) difference -= Math.PI * 2;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

export function turnToward(current: number, target: number, maxStep: number): number {
  const difference = angleDifference(target, current);
  return current + Math.max(-maxStep, Math.min(maxStep, difference));
}

export function approach(value: number, target: number, maxStep: number): number {
  return value < target ? Math.min(target, value + maxStep) : Math.max(target, value - maxStep);
}

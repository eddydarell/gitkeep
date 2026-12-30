import * as THREE from "three";
import type { Actor, Locomotion } from "../actors/Actor";
import type { AnimRig } from "../actors/AnimRig";
import { aimBone } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";

export type GreetKind = "wave" | "santa" | "chat" | "nod";

export interface GreetState {
  kind: GreetKind;
  startedAt: number;
  until: number;
  /** True while Santa is off the ground, to spot the moment he lands. */
  up: boolean;
}

export const GREET_SECONDS: Record<GreetKind, number> = { wave: 2.8, santa: 4.4, chat: 7, nod: 1.8 };

const EASE_IN = 0.3;
const EASE_OUT = 0.35;

/** Someone can be greeted when they are calmly walking about; not while fleeing, fighting, asleep or already greeting. */
export function canGreet(actor: Actor): boolean {
  return !actor.disposed && !actor.greet && !actor.airborne && !actor.soldier && actor.mode === "roaming" && !actor.sleeping;
}

/** Stops the actor, turns them toward the camera and starts the wave (or Santa's celebration). */
export function beginGreeting(actor: Actor, kind: GreetKind, now: number, look: Vec2, loco: Locomotion, duration = GREET_SECONDS[kind]) {
  loco.stop(actor);
  actor.faceTarget = { x: look.x, z: look.z };
  actor.greet = { kind, startedAt: now, until: now + duration, up: false };
  actor.nextDecisionAt = Math.max(actor.nextDecisionAt, actor.greet.until + 0.6);
}

export function endGreeting(actor: Actor) {
  actor.greet = undefined;
  actor.faceTarget = null;
  actor.tilt.position.y = 0;
  actor.tilt.rotation.y = 0;
}

export interface GreetUpdate {
  done: boolean;
  /** True on the frame Santa lands from a hop. */
  landed: boolean;
}

const smooth = (value: number) => value * value * (3 - 2 * value);

/** Hop height and twirl angle for Santa's celebration at a given time. */
export function santaMotion(age: number): { lift: number; twirl: number } {
  const hop = (from: number, to: number) => (age > from && age < to ? Math.sin(((age - from) / (to - from)) * Math.PI) : 0);
  const twirlProgress = THREE.MathUtils.clamp((age - 1.45) / 1.1, 0, 1);
  return { lift: 0.3 * hop(0.7, 1.3) + 0.38 * hop(1.45, 2.55), twirl: smooth(twirlProgress) * Math.PI * 2 };
}

/** Advances the greeting; call once per frame while `actor.greet` is set. */
export function updateGreeting(actor: Actor, now: number): GreetUpdate {
  const state = actor.greet;
  if (!state) return { done: true, landed: false };
  if (actor.disposed || actor.mode !== "roaming" || now >= state.until) {
    endGreeting(actor);
    return { done: true, landed: false };
  }
  actor.nextDecisionAt = Math.max(actor.nextDecisionAt, state.until + 0.6);
  let landed = false;
  if (state.kind === "santa") {
    const { lift, twirl } = santaMotion(now - state.startedAt);
    actor.tilt.position.y = lift;
    actor.tilt.rotation.y = twirl >= Math.PI * 2 ? 0 : twirl;
    const up = lift > 0.02;
    landed = state.up && !up;
    state.up = up;
  }
  return { done: false, landed };
}

const direction = new THREE.Vector3();
const facing = new THREE.Quaternion();

export function aimArm(rig: AnimRig, side: "left" | "right", upper: [number, number, number], fore: [number, number, number], weight: number) {
  const arm = rig.bone(`${side}arm`);
  const forearm = rig.bone(`${side}forearm`);
  const hand = rig.bone(`${side}hand`);
  if (!arm || !forearm || !hand) return;
  const sign = side === "left" ? 1 : -1;
  aimBone(arm, forearm, direction.set(upper[0] * sign, upper[1], upper[2]).normalize().applyQuaternion(facing), weight);
  aimBone(forearm, hand, direction.set(fore[0] * sign, fore[1], fore[2]).normalize().applyQuaternion(facing), weight);
}

/** Raises the arm(s) and waves, chats with gestures and head nods, or nods in greeting. */
export function applyGreetingPose(actor: Actor, now: number) {
  const state = actor.greet;
  const rig = actor.rig;
  if (!state || !rig) return;
  const age = now - state.startedAt;
  const weight = Math.min(1, age / EASE_IN, (state.until - now) / EASE_OUT);
  if (weight <= 0.001) return;
  actor.tilt.getWorldQuaternion(facing);
  const neck = rig.bone("neck");
  const head = rig.bone("head");
  if (state.kind === "chat") {
    if (neck && head) {
      const nod = Math.max(0, Math.sin(age * 3.1 + actor.phase));
      aimBone(neck, head, direction.set(0.06 * Math.sin(age * 1.8), 0.95, 0.24 + 0.12 * nod).normalize().applyQuaternion(facing), weight * 0.85);
    }
    const gesture = weight * (0.4 + 0.3 * Math.sin(age * 2.2 + actor.phase));
    aimArm(rig, "right", [0.38, 0.34, 0.42], [0.12 + 0.24 * Math.sin(age * 2.4), 0.78, 0.4], gesture);
    return;
  }
  if (state.kind === "nod") {
    if (neck && head) {
      const dip = 0.5 + 0.5 * Math.sin(age * Math.PI * 2 * 1.1);
      aimBone(neck, head, direction.set(0.05, 0.92, 0.28 + 0.26 * dip).normalize().applyQuaternion(facing), weight * 0.9);
    }
    return;
  }
  const swing = Math.sin(age * Math.PI * 2 * 2.6);
  aimArm(rig, "right", [0.75, 0.6, 0.1], [0.12 + 0.65 * swing, 1, 0.05], weight);
  if (state.kind === "santa") aimArm(rig, "left", [0.75, 0.6, 0.1], [0.12 - 0.65 * swing, 1, 0.05], weight);
  if (neck && head) aimBone(neck, head, direction.set(0.08 * swing, 0.95, 0.3).normalize().applyQuaternion(facing), weight * 0.8);
}

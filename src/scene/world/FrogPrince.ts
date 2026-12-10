import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import type { AnimRig } from "../actors/AnimRig";
import { aimBone } from "../agents/poses";
import { AscensionLight } from "../fx/AscensionLight";
import { emitSceneEvent } from "./progressState";
import type { WorldContext } from "./context";

export const PRINCE_ID = "frog-prince";

export const THANKS_LINES = [
  "You broke the curse! Thank you, kind stranger!",
  "Free at last! A thousand thanks for your kindness.",
  "The rain, the puddle, the curse… all undone by you. Thank you!",
  "I will never forget this. Bless you, gentle soul!",
  "Thank you! May the village stay safe and dry.",
];

/** Seconds he waves and speaks, then rises, in the order they happen. */
export const WAVE_SECONDS = 4.4;
export const ASCEND_SECONDS = 4.2;
export const ASCEND_HEIGHT = 6;
/** Where in the ascent his body starts to dissolve, and for how long. */
export const FADE_AT = 0.38;
export const FADE_SECONDS = 1.9;
const LIGHT_LEAD = 1;
const LIGHT_TAIL = 1.3;
const FLASH_SECONDS = 0.7;
/** How long after a prince has gone before another frog is enchanted. */
const COOLDOWN = 25;
const SPEECH_DELAY = 0.7;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

export type PrinceStage = "wave" | "ascend" | "done";

export interface PrinceTimeline {
  stage: PrinceStage;
  /** Metres he has risen off the ground. */
  lift: number;
  /** 0 to 1: how strongly the beam of light shines. */
  light: number;
  /** 0 to 1: how much his own body glows. */
  glow: number;
  /** 0 to 1: how far both arms have opened towards the sky. */
  arms: number;
  /** 0 to 1: how much the waving arm is raised. */
  wave: number;
}

/** Everything that changes during the transformation, as a function of the seconds since the frog changed. */
export function princeTimeline(age: number): PrinceTimeline {
  const total = WAVE_SECONDS + ASCEND_SECONDS;
  const ascent = clamp01((age - WAVE_SECONDS) / ASCEND_SECONDS);
  const rise = smooth((age - (WAVE_SECONDS - LIGHT_LEAD)) / (LIGHT_LEAD + 0.6));
  const fall = age > total ? clamp01(1 - (age - total) / LIGHT_TAIL) : 1;
  const flash = Math.max(0, 1 - age / FLASH_SECONDS) * 0.7;
  return {
    stage: age < WAVE_SECONDS ? "wave" : age < total ? "ascend" : "done",
    lift: ASCEND_HEIGHT * smooth(ascent),
    light: Math.max(rise * fall, flash),
    glow: smooth((age - (WAVE_SECONDS - 0.6)) / 1.3),
    arms: smooth((age - (WAVE_SECONDS - 0.2)) / 0.8),
    wave: clamp01(Math.min(age / 0.4, (WAVE_SECONDS + 0.3 - age) / 0.5)),
  };
}

/** When the sequence is over and the light has gone. */
export const PRINCE_TOTAL_SECONDS = WAVE_SECONDS + ASCEND_SECONDS + LIGHT_TAIL;

const forward = new THREE.Vector3();
const facing = new THREE.Quaternion();

function aimArm(rig: AnimRig, side: "left" | "right", upper: [number, number, number], fore: [number, number, number], weight: number) {
  const arm = rig.bone(`${side}arm`);
  const forearm = rig.bone(`${side}forearm`);
  const hand = rig.bone(`${side}hand`);
  if (!arm || !forearm || !hand || weight <= 0.001) return;
  const sign = side === "left" ? 1 : -1;
  aimBone(arm, forearm, forward.set(upper[0] * sign, upper[1], upper[2]).normalize().applyQuaternion(facing), weight);
  aimBone(forearm, hand, forward.set(fore[0] * sign, fore[1], fore[2]).normalize().applyQuaternion(facing), weight);
}

/** Makes a model glow from within by lighting its own materials. Does nothing for materials without an emissive colour. */
export function setBodyGlow(body: THREE.Object3D, glow: number) {
  body.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || (mesh.userData.outline as boolean | undefined)) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material) => {
      const lit = material as THREE.MeshStandardMaterial;
      if (!lit.emissive) return;
      lit.emissive.setRGB(1, 0.88, 0.55);
      lit.emissiveIntensity = glow * 1.15;
    });
  });
}

interface Sequence {
  actor: Actor;
  startedAt: number;
  light: AscensionLight;
  spoke: boolean;
  fading: boolean;
}

/**
 * While it rains, one frog in the puddles is enchanted and glints. Clicking it breaks the curse: it becomes the frog prince, who
 * waves and thanks you in a speech bubble, then rises into a beam of light and dissolves into it.
 */
export class FrogPrince {
  private chosen: Actor | null = null;
  private nextPickAt = 0;
  private nextGlintAt = 0;
  private sequence: Sequence | null = null;
  private lastLine = -1;
  private readonly proxyGeometry = new THREE.SphereGeometry(0.24, 10, 8);
  private readonly proxyMaterial = new THREE.MeshBasicMaterial({ visible: false });
  private proxy: THREE.Mesh | null = null;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext) {
    ctx.onClick((click) => this.handleClick(click.actor));
  }

  /** The enchanted frog, if there is one right now. */
  get enchanted(): Actor | null {
    return this.chosen;
  }

  get active(): boolean {
    return this.sequence !== null;
  }

  private handleClick(actor: Actor | null): boolean {
    if (!actor || actor.disposed) return false;
    if (actor.id === PRINCE_ID) return true;
    if (actor.wildlife !== "frog") return false;
    if (actor === this.chosen && this.ctx.raining && !this.sequence) {
      this.transform(actor);
      return true;
    }
    this.ctx.sound("ribbit", { x: actor.object.position.x, z: actor.object.position.z });
    return true;
  }

  private valid(frog: Actor | null): frog is Actor {
    return Boolean(frog && !frog.disposed && frog.wildlife === "frog" && frog.fadeTarget !== 0 && frog.mode !== "dying");
  }

  private enchant(frog: Actor) {
    this.chosen = frog;
    this.proxy = new THREE.Mesh(this.proxyGeometry, this.proxyMaterial);
    this.proxy.position.y = 0.1;
    frog.object.add(this.proxy);
    this.nextGlintAt = 0;
  }

  private clearChosen() {
    this.proxy?.removeFromParent();
    this.proxy = null;
    this.chosen = null;
  }

  private line(): string {
    let index = Math.floor(this.ctx.random() * THANKS_LINES.length) % THANKS_LINES.length;
    if (index === this.lastLine) index = (index + 1) % THANKS_LINES.length;
    this.lastLine = index;
    return THANKS_LINES[index];
  }

  private transform(frog: Actor) {
    const { ctx } = this;
    const now = ctx.now();
    const spot = { x: frog.object.position.x, z: frog.object.position.z };
    this.clearChosen();
    ctx.remove(frog);
    const agent: Agent = { id: PRINCE_ID, sessionId: PRINCE_ID, name: "Frog Prince", role: "Frog prince", state: "idle", kind: "villager", color: "#e8c36a" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.immune = true;
    actor.mode = "tending";
    actor.faceTarget = ctx.cameraPosition;
    actor.extraPose = (time) => this.pose(actor, time);
    const ground = actor.object.position;
    const light = new AscensionLight(ctx.scene, new THREE.Vector3(ground.x, ground.y, ground.z), actor.species.height);
    this.sequence = { actor, startedAt: now, light, spoke: false, fading: false };
    ctx.sound("jingle", spot);
    emitSceneEvent("frog-prince");
    this.at.set(ground.x, ground.y + 0.3, ground.z);
    ctx.sparks.burst(this.at, 26, { velocity: new THREE.Vector3(0, 2.2, 0), spread: 3.4, life: 1.1, size: 0.16, color: 0x9be37a, gravity: -0.2 });
    ctx.sparks.burst(this.at, 26, { velocity: new THREE.Vector3(0, 2.8, 0), spread: 3, life: 1.3, size: 0.18, color: 0xfff1b0, gravity: -0.4 });
  }

  private pose(actor: Actor, now: number) {
    const rig = actor.rig;
    const sequence = this.sequence;
    if (!rig || actor.disposed || !sequence || sequence.actor !== actor) return;
    const age = now - sequence.startedAt;
    const line = princeTimeline(age);
    actor.tilt.getWorldQuaternion(facing);
    const swing = Math.sin(age * Math.PI * 2 * 2.6);
    aimArm(rig, "right", [0.75, 0.6, 0.1], [0.12 + 0.65 * swing, 1, 0.05], line.wave);
    aimArm(rig, "left", [0.8, 0.5, 0.1], [0.6, 0.85, 0.1], line.arms);
    aimArm(rig, "right", [0.8, 0.5, 0.1], [0.6, 0.85, 0.1], line.arms);
    const neck = rig.bone("neck");
    const head = rig.bone("head");
    if (neck && head) {
      aimBone(neck, head, forward.set(0.08 * swing * line.wave, 0.95, 0.3 - 0.45 * line.arms).normalize().applyQuaternion(facing), Math.max(line.wave, line.arms) * 0.8);
    }
  }

  private sparkle(position: THREE.Vector3, lift: number, strength: number) {
    const { ctx } = this;
    const gold = ctx.random() < 0.7 ? 0xffe9a8 : 0xffffff;
    this.at.set(position.x + (ctx.random() - 0.5) * 0.9, position.y + lift + ctx.random() * 1.6, position.z + (ctx.random() - 0.5) * 0.9);
    ctx.sparks.emit({
      position: this.at, velocity: new THREE.Vector3(0, 1.6 + strength * 1.6, 0), spread: 0.5, life: 1.2, size: 0.12 + ctx.random() * 0.08, color: gold, gravity: -0.3,
    });
  }

  private runSequence(delta: number, now: number) {
    const { ctx } = this;
    const sequence = this.sequence!;
    const { actor, light } = sequence;
    const age = now - sequence.startedAt;
    const line = princeTimeline(age);
    const alive = !actor.disposed;
    const ground = alive ? actor.object.position : null;
    if (alive && ground) {
      actor.tilt.position.y = line.lift;
      actor.labelLift = line.lift;
      actor.faceTarget = ctx.cameraPosition;
      actor.nextDecisionAt = now + 5;
      if (!sequence.spoke && age >= SPEECH_DELAY) {
        sequence.spoke = true;
        ctx.say(actor, this.line(), (WAVE_SECONDS - SPEECH_DELAY) * 1000);
      }
      if (actor.body) setBodyGlow(actor.body, line.glow);
      if (!sequence.fading && age >= WAVE_SECONDS + ASCEND_SECONDS * FADE_AT) {
        sequence.fading = true;
        ctx.remove(actor, { fade: FADE_SECONDS });
        ctx.sound("bell", { x: ground.x, z: ground.z });
      }
      if (line.light > 0.25 && ctx.random() < delta * (10 + line.lift * 4)) this.sparkle(ground, line.lift * 0.8, line.light);
    }
    light.update(line.light, alive ? line.lift : ASCEND_HEIGHT, now);
    if (age >= PRINCE_TOTAL_SECONDS || (!alive && line.stage === "done")) {
      if (alive) ctx.remove(actor);
      light.dispose();
      this.sequence = null;
      this.nextPickAt = now + COOLDOWN;
    }
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.sequence) {
      this.runSequence(delta, now);
      return;
    }
    if (!ctx.raining) {
      if (this.chosen) this.clearChosen();
      return;
    }
    if (this.chosen && !this.valid(this.chosen)) this.clearChosen();
    if (!this.chosen) {
      if (now < this.nextPickAt) return;
      const frogs = [...ctx.actors.values()].filter((actor) => this.valid(actor) && actor.fade > 0.6);
      if (!frogs.length) return;
      this.enchant(frogs[Math.floor(ctx.random() * frogs.length) % frogs.length]);
    }
    const frog = this.chosen;
    if (frog && now >= this.nextGlintAt) {
      this.nextGlintAt = now + 0.28;
      this.at.set(frog.object.position.x + (ctx.random() - 0.5) * 0.18, frog.object.position.y + 0.12 + ctx.random() * 0.22, frog.object.position.z + (ctx.random() - 0.5) * 0.18);
      ctx.sparks.emit({
        position: this.at, velocity: new THREE.Vector3(0, 0.55, 0), spread: 0.12, life: 0.9, size: 0.1, color: ctx.random() < 0.6 ? 0xffe9a8 : 0xc8ffb0, gravity: -0.1,
      });
    }
  }

  dispose() {
    this.clearChosen();
    if (this.sequence) {
      this.sequence.light.dispose();
      if (!this.sequence.actor.disposed) this.ctx.remove(this.sequence.actor);
      this.sequence = null;
    }
    this.proxyGeometry.dispose();
    this.proxyMaterial.dispose();
  }
}

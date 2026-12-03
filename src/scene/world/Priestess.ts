import * as THREE from "three";
import type { Agent } from "../../types";
import { paragraphIndexAt, type LyricParagraph } from "../../lyrics";
import type { Actor } from "../actors/Actor";
import { aimBone } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import { aimArm } from "./Greetings";
import type { WorldContext } from "./context";

export const PRIESTESS_ID = "oracle-priestess";
const CAMERA_SIDE = { x: 17, z: 25 };
const NOTE_COLORS = [0xffe27a, 0xffffff, 0xcfe8ff, 0xffc86b];
const LEAVE_AFTER = 6;
const BUBBLE_MIN_MS = 3500;
const BUBBLE_MAX_MS = 16_000;
const LYRIC_CHARS = 360;

const ALARM_LINES = [
  "The omens are dark! To the chapel!",
  "I foresaw this… take cover!",
  "Danger! The oracle runs, and so should you!",
];
const RELIEF_LINES = ["The danger has passed. Let the music go on.", "The omens clear. Where was I?"];

/** What the scene is told about Spotify: the current song, where it is and its lyrics. */
export interface MusicSceneState {
  uri: string;
  playing: boolean;
  positionMs: number;
  /** `Date.now()` when `positionMs` was true. */
  stamp: number;
  lines: LyricParagraph[] | null;
}

/** How long the bubble for stanza `index` should stay up, given where the song is. */
export function bubbleMs(paragraphs: readonly LyricParagraph[], index: number, positionMs: number): number {
  const paragraph = paragraphs[index];
  if (!paragraph) return BUBBLE_MIN_MS;
  return Math.min(BUBBLE_MAX_MS, Math.max(BUBBLE_MIN_MS, paragraph.endMs - positionMs));
}

/** Where the song is now, carrying on from the last known position while it plays. */
export function livePosition(state: Pick<MusicSceneState, "playing" | "positionMs" | "stamp">, nowMs: number): number {
  return state.positionMs + (state.playing ? Math.max(0, nowMs - state.stamp) : 0);
}

type Stage = "stand" | "sing" | "dance" | "alarm" | "away";

const ease = (value: number) => value * value * (3 - 2 * value);
const forward = new THREE.Vector3();
const facing = new THREE.Quaternion();

/**
 * The oracle priestess: appears beside the lyre while Spotify plays, sings (with the lyrics, a stanza at a time, when the song has
 * them) and dances now and then, runs for the chapel when the village is attacked, and opens the album when clicked.
 */
export class Priestess {
  private actor: Actor | null = null;
  private music: MusicSceneState | null = null;
  private stage: Stage = "stand";
  private stageSince = 0;
  private stageUntil = 0;
  private nextPerformance = 0;
  private nextDance = 0;
  private nextNote = 0;
  private nextSpawnAt = 0;
  private silentSince: number | null = null;
  private lastUri = "";
  private lastParagraph = -2;
  private singingUntil = 0;
  private alarmed = false;
  private nextRoute = 0;
  private weight = 0;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext, private readonly home: () => Vec2 | null, private readonly onOpen: () => void, private readonly shelter: () => Vec2 | null) {
    ctx.onClick((click) => {
      if (click.actor?.id !== PRIESTESS_ID || !this.actor || this.actor.disposed) return false;
      this.onOpen();
      return true;
    });
  }

  /** Writes a point above her head into `out`; false when she is not in the village. */
  headAt(out: THREE.Vector3): boolean {
    if (!this.actor || this.actor.disposed) return false;
    out.copy(this.actor.object.position);
    out.y += 2.35;
    return true;
  }

  get visible(): boolean {
    return Boolean(this.actor && !this.actor.disposed);
  }

  setMusic(state: MusicSceneState | null) {
    if (state && state.uri !== this.lastUri) {
      this.lastUri = state.uri;
      this.lastParagraph = -2;
      if (this.actor && this.stage === "sing") this.enter("stand", this.ctx.now(), 0);
    }
    this.music = state;
  }

  private get playing(): boolean {
    return Boolean(this.music?.playing);
  }

  private spot(): Vec2 {
    const { ctx } = this;
    const lyre = this.home() ?? ctx.landmark("house-two-story") ?? ctx.center;
    const toward = Math.atan2(ctx.center.z - lyre.z, ctx.center.x - lyre.x);
    const wanted = { x: lyre.x + Math.cos(toward + Math.PI / 2) * 1.7, z: lyre.z + Math.sin(toward + Math.PI / 2) * 1.7 };
    return ctx.nav.bestCellNear(wanted.x, wanted.z, 0.4, 4, (cell) =>
      Math.hypot(cell.x - wanted.x, cell.z - wanted.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? wanted;
  }

  private spawn(now: number) {
    const { ctx } = this;
    const spot = this.spot();
    const agent: Agent = { id: PRIESTESS_ID, sessionId: PRIESTESS_ID, name: "Pythia", role: "Oracle priestess", state: "idle", kind: "villager", color: "#e8c98c" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.mode = "tending";
    actor.faceTarget = CAMERA_SIDE;
    actor.extraPose = (time) => this.pose(actor, time);
    this.actor = actor;
    this.alarmed = false;
    this.enter("stand", now, 1.5);
    this.nextPerformance = now + 3 + ctx.random() * 4;
    this.nextDance = now + 18 + ctx.random() * 20;
    ctx.sparks.burst(new THREE.Vector3(spot.x, ctx.nav.groundAt(spot.x, spot.z, 0) + 1, spot.z), 14, {
      velocity: new THREE.Vector3(0, 1.6, 0), spread: 1.4, life: 1.1, size: 0.14, color: 0xffe27a, gravity: -0.3,
    });
  }

  private enter(stage: Stage, now: number, seconds: number) {
    this.stage = stage;
    this.stageSince = now;
    this.stageUntil = now + seconds;
  }

  private distance(actor: Actor, spot: Vec2) {
    return Math.hypot(actor.object.position.x - spot.x, actor.object.position.z - spot.z);
  }

  /** Hand-posed arms and head, blended in and out; runs after the idle animation each frame. */
  private pose(actor: Actor, now: number) {
    const rig = actor.rig;
    if (!rig || actor.disposed) return;
    const target = this.stage === "sing" || this.stage === "dance" ? 1 : 0;
    this.weight += (target - this.weight) * 0.12;
    if (this.weight < 0.01) return;
    const age = now - this.stageSince;
    const weight = this.weight * ease(Math.min(1, age / 0.5));
    actor.tilt.getWorldQuaternion(facing);
    if (this.stage === "dance") {
      const swing = Math.sin(age * 5.2);
      aimArm(rig, "left", [0.55 + 0.25 * swing, 0.7 + 0.25 * swing, 0.15], [0.3, 1, 0.1], weight);
      aimArm(rig, "right", [0.55 - 0.25 * swing, 0.7 - 0.25 * swing, 0.15], [0.3, 1, 0.1], weight);
    } else {
      const breath = Math.sin(age * 1.8) * 0.08;
      aimArm(rig, "left", [0.55, 0.45 + breath, 0.6], [0.35, 0.7 + breath, 0.55], weight);
      aimArm(rig, "right", [0.55, 0.45 - breath, 0.6], [0.35, 0.7 - breath, 0.55], weight);
    }
    const neck = rig.bone("neck");
    const head = rig.bone("head");
    if (neck && head) aimBone(neck, head, forward.set(Math.sin(age * 1.3) * 0.12, 0.95, 0.3).normalize().applyQuaternion(facing), weight * 0.8);
  }

  private notes(actor: Actor, now: number, busy: boolean) {
    if (now < this.nextNote) return;
    const { ctx } = this;
    this.nextNote = now + (busy ? 0.22 + ctx.random() * 0.2 : 0.8 + ctx.random() * 0.8);
    actor.object.getWorldPosition(this.at);
    this.at.set(this.at.x + (ctx.random() - 0.5) * 0.6, this.at.y + 1.7, this.at.z + (ctx.random() - 0.5) * 0.6);
    ctx.sparks.emit({
      position: this.at, velocity: new THREE.Vector3((ctx.random() - 0.5) * 0.5, 0.7, (ctx.random() - 0.5) * 0.5),
      spread: 0.1, life: 1.3, size: 0.13, color: NOTE_COLORS[Math.floor(ctx.random() * NOTE_COLORS.length)], gravity: -0.15,
    });
  }

  private lyrics(actor: Actor, now: number) {
    const music = this.music;
    const lines = music?.lines;
    if (!music || !lines?.length || !music.playing) return;
    const position = livePosition(music, Date.now());
    const index = paragraphIndexAt(lines, position);
    if (index === this.lastParagraph) return;
    this.lastParagraph = index;
    if (index < 0 || position > lines[index].endMs + 1500) return;
    const ms = bubbleMs(lines, index, position);
    this.ctx.say(actor, lines[index].text, ms, LYRIC_CHARS);
    this.singingUntil = now + ms / 1000;
  }

  /** Back at the lyre after a scare: sing again soon, and re-show the stanza that is being sung. */
  private resume(now: number) {
    this.lastParagraph = -2;
    this.singingUntil = 0;
    this.nextPerformance = now + 1;
    this.nextDance = Math.max(this.nextDance, now + 15);
  }

  private threatened(actor: Actor, now: number) {
    const { ctx } = this;
    if (ctx.underAttack) {
      if (!this.alarmed) {
        this.alarmed = true;
        ctx.say(actor, ALARM_LINES[Math.floor(ctx.random() * ALARM_LINES.length)], 4200);
        ctx.loco.stop(actor);
        this.enter("alarm", now, 0);
        this.nextRoute = 0;
      }
      if (!actor.moving && now >= this.nextRoute) {
        const door = this.shelter();
        const spot = door ? ctx.loco.freeSpot(door, actor, 3) ?? door : null;
        if (spot && this.distance(actor, spot) > 1.2) {
          this.nextRoute = now + 2.5;
          ctx.loco.route(actor, spot, { speed: "run" });
        } else if (door) {
          actor.faceTarget = { x: door.x, z: door.z };
        }
      }
      return true;
    }
    if (this.alarmed) {
      this.alarmed = false;
      ctx.say(actor, RELIEF_LINES[Math.floor(ctx.random() * RELIEF_LINES.length)], 4200);
      this.enter("away", now, 0);
      this.nextRoute = 0;
    }
    return false;
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.actor && (this.actor.disposed || ctx.actors.get(PRIESTESS_ID) !== this.actor)) {
      this.actor = null;
      this.nextSpawnAt = now + 3;
    }
    if (!this.actor) {
      if (this.playing && now >= this.nextSpawnAt) this.spawn(now);
      return;
    }
    const actor = this.actor;
    if (actor.mode === "roaming") actor.mode = "tending";
    if (actor.mode !== "tending" || actor.fadeTarget === 0) return;

    if (this.playing) this.silentSince = null;
    else {
      this.silentSince ??= now;
      if (now - this.silentSince > LEAVE_AFTER) {
        ctx.remove(actor, { fade: 1.2 });
        this.silentSince = null;
        this.alarmed = false;
        return;
      }
    }

    if (this.threatened(actor, now)) return;

    if (this.stage === "away") {
      const home = this.spot();
      if (this.distance(actor, home) > 0.9) {
        if (!actor.moving && now >= this.nextRoute) {
          this.nextRoute = now + 2.5;
          ctx.loco.route(actor, home, { speed: "walk" });
        }
        return;
      }
      this.enter("stand", now, 0);
      this.resume(now);
    }

    actor.faceTarget = CAMERA_SIDE;
    this.lyrics(actor, now);

    if (this.playing && this.stage === "stand" && now < this.singingUntil) this.enter("sing", now, this.singingUntil - now);
    if (this.stage === "stand" && this.playing) {
      if (now >= this.nextDance) {
        this.enter("dance", now, 7 + ctx.random() * 4);
        this.nextDance = now + 40 + ctx.random() * 30;
        this.nextPerformance = now + 14 + ctx.random() * 10;
      } else if (now >= this.nextPerformance) {
        this.enter("sing", now, 6 + ctx.random() * 5);
        this.nextPerformance = now + 16 + ctx.random() * 16;
      }
    }
    if ((this.stage === "sing" || this.stage === "dance") && (now >= this.stageUntil && now >= this.singingUntil || !this.playing)) this.enter("stand", now, 0);

    const dancing = this.stage === "dance";
    const age = now - this.stageSince;
    const k = 1 - Math.exp(-10 * delta);
    const bob = dancing ? Math.abs(Math.sin(age * 5.2)) * 0.1 : this.stage === "sing" ? Math.sin(age * 1.8) * 0.015 : 0;
    actor.tilt.position.y += (bob - actor.tilt.position.y) * k;
    const twirl = dancing ? Math.sin(age * 1.4) * 1.1 : 0;
    actor.tilt.rotation.y += (twirl - actor.tilt.rotation.y) * k;
    const sway = dancing ? Math.sin(age * 2.6) * 0.12 : this.stage === "sing" ? Math.sin(age * 1.8) * 0.04 : 0;
    actor.tilt.rotation.z += (sway - actor.tilt.rotation.z) * k;
    this.notes(actor, now, dancing || this.stage === "sing");
  }

  dispose() {
    if (this.actor) this.actor.extraPose = undefined;
  }
}

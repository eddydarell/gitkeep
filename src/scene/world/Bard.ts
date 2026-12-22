import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { Ballad } from "../../ballad";
import { balladOrFallback, bubbleSchedule, fallbackBallad, LINE_SECONDS, type BubbleSlot } from "../../balladLogic";
import type { WorldContext } from "./context";

/** How the bard talks to the rest of the app about his ballad. */
export interface BardHooks {
  getRealmId?: () => string;
  getBallad?: (realmId: string) => Promise<Ballad>;
  onBalladPerformed?: (realmId: string) => void;
  onBardClick?: (realmId: string) => void;
}

/** Seconds before a visit when the ballad is requested. */
const PREFETCH_LEAD = 30;
const MAX_LISTENERS = 14;
const NOTE_COLORS = [0xffe27a, 0xffffff, 0xfff1b0];
export const BARD_CHEER_LINES = ["Bravo!", "Encore!", "A lovely tune!", "Sing it again!", "What a ballad!", "Beautifully sung!"];

/** Seconds of sim time until the next bard visit (3 to 5 minutes). */
export function nextBardDelay(random: () => number): number {
  return 180 + random() * 120;
}

/** Seconds until the very first visit (60 to 90). */
export function firstBardDelay(random: () => number): number {
  return 60 + random() * 30;
}

/** Seconds the bard performs (50 to 80). */
export function performanceLength(random: () => number): number {
  return 50 + random() * 30;
}

/** A spot on a half-circle 2.5 to 4 m from the bard, facing the village centre side. */
export function listenerSpot(bard: Vec2, centre: Vec2, index: number, count: number, radius: number): Vec2 {
  const base = Math.atan2(centre.z - bard.z, centre.x - bard.x);
  const t = count <= 1 ? 0.5 : index / (count - 1);
  const angle = base - Math.PI * 0.45 + t * Math.PI * 0.9;
  return { x: bard.x + Math.cos(angle) * radius, z: bard.z + Math.sin(angle) * radius };
}

interface Listener {
  actor: Actor;
  until: number;
}

type Stage = "idle" | "arriving" | "performing" | "leaving";

/** A travelling bard who plays the lute outside the tavern now and then, drawing a small audience. */
export class Bard {
  private stage: Stage = "idle";
  private nextVisit: number;
  private bard: Actor | null = null;
  private endsAt = 0;
  private nextNote = 0;
  private nextSparkle = 0;
  private nextRecruit = 0;
  private nextCheer = 0;
  private ducking = false;
  private serial = 0;
  private listeners: Listener[] = [];
  private readonly at = new THREE.Vector3();

  private ballad: { realmId: string; data: Ballad } | null = null;
  private requesting = false;
  private slots: BubbleSlot[] = [];
  private lines: string[] = [];
  private slot = 0;
  private startedAt = 0;
  private sungRealm = "";

  constructor(private readonly ctx: WorldContext, private readonly hooks: BardHooks = {}) {
    this.nextVisit = ctx.now() + firstBardDelay(() => ctx.random());
    ctx.onClick((click) => this.handleClick(click));
  }

  private realmId() {
    return this.hooks.getRealmId?.() ?? "";
  }

  private prefetch() {
    if (this.requesting || !this.hooks.getBallad) return;
    const realmId = this.realmId();
    if (this.ballad?.realmId === realmId) return;
    this.requesting = true;
    balladOrFallback(Promise.resolve().then(() => this.hooks.getBallad!(realmId))).then((data) => {
      this.ballad = { realmId, data };
    }).finally(() => { this.requesting = false; });
  }

  private handleClick(click: { actor: Actor | null; ground: Vec2 | null }): boolean {
    const bard = this.bard;
    if (!bard || bard.disposed || click.actor !== bard || this.stage === "leaving") return false;
    if (this.stage !== "performing") this.ctx.say(bard, "Care for a song, traveller?", 3000);
    this.hooks.onBardClick?.(this.realmId());
    return true;
  }

  private duck(on: boolean) {
    if (this.ducking === on) return;
    this.ducking = on;
    this.ctx.duckMusic(on);
  }

  private releaseListener(entry: Listener) {
    const { actor } = entry;
    actor.listening = false;
    if (actor.disposed) return;
    actor.faceTarget = null;
    actor.nextDecisionAt = this.ctx.now() + 0.5;
  }

  private releaseAll() {
    this.listeners.forEach((entry) => this.releaseListener(entry));
    this.listeners = [];
  }

  private finish() {
    this.releaseAll();
    this.duck(false);
    const { ctx } = this;
    const bard = this.bard;
    if (!bard || bard.disposed) {
      this.bard = null;
      this.stage = "idle";
      this.nextVisit = ctx.now() + nextBardDelay(() => ctx.random());
      return;
    }
    this.stage = "leaving";
    bard.mode = "leaving";
    bard.leaveDeadline = ctx.now() + 60;
    bard.tilt.rotation.z = 0;
    this.standUp(bard);
    const from = { x: bard.object.position.x, z: bard.object.position.z };
    const exit = ctx.rimExit(from, 0.32) ?? ctx.rimEntry(0.32);
    const leave = () => ctx.remove(bard, { fade: 0.9 });
    if (!exit || !ctx.loco.route(bard, exit, { speed: "walk", onArrive: leave })) leave();
  }

  private begin(now: number) {
    const { ctx } = this;
    const entry = ctx.rimEntry(0.32);
    const tavern = ctx.landmark("tavern");
    if (!entry || !tavern) {
      this.nextVisit = now + 30;
      return;
    }
    const id = `bard-${++this.serial}`;
    const agent: Agent = { id, sessionId: id, name: "Pip the Bard", role: "Bard", state: "idle", kind: "villager", color: "#c9a14a" };
    const bard = ctx.spawn(agent, { position: entry, fadeIn: true, soldier: false });
    bard.ambient = true;
    bard.nextDecisionAt = now + 999;
    this.bard = bard;
    this.stage = "arriving";
    this.endsAt = 0;
    const spot = ctx.loco.freeSpot(tavern, bard, 4) ?? tavern;
    const arrive = () => this.startPerformance();
    if (!ctx.loco.route(bard, spot, { speed: "walk", onArrive: arrive })) {
      ctx.remove(bard, { fade: 0.5 });
      this.bard = null;
      this.stage = "idle";
      this.nextVisit = now + 30;
    }
  }

  private stool: THREE.Mesh | null = null;

  /** The bard perches on a little stool while he plays. */
  private sitDown(bard: Actor, seconds: number) {
    if (!bard.rig?.has("Sitting")) return;
    bard.rig.play("Sitting", { fade: 0.3, hold: seconds + 1 });
    if (!this.stool) {
      this.stool = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.42, 10), new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 }));
      this.stool.position.set(0, 0.21, -0.1);
      this.stool.castShadow = true;
    }
    bard.object.add(this.stool);
  }

  private standUp(bard: Actor) {
    bard.rig?.play("Idle", { fade: 0.3, hold: 0.01 });
    this.stool?.removeFromParent();
  }

  private startPerformance() {
    const { ctx } = this;
    const bard = this.bard;
    if (!bard || bard.disposed || this.stage !== "arriving") return;
    this.stage = "performing";
    const now = ctx.now();
    const realmId = this.realmId();
    const ballad = this.ballad?.realmId === realmId ? this.ballad.data : fallbackBallad();
    this.ballad = null;
    this.lines = ballad.lines;
    this.sungRealm = realmId;
    const schedule = bubbleSchedule(this.lines.length, performanceLength(() => ctx.random()), LINE_SECONDS);
    this.slots = schedule.slots;
    this.slot = 0;
    this.startedAt = now;
    this.endsAt = now + schedule.duration;
    this.nextNote = now + 0.3;
    this.nextSparkle = now + 0.5;
    this.nextRecruit = now;
    this.nextCheer = now + 7 + ctx.random() * 5;
    bard.faceTarget = { x: ctx.center.x, z: ctx.center.z };
    bard.nextDecisionAt = this.endsAt + 999;
    this.sitDown(bard, this.endsAt - now);
    this.duck(true);
  }

  private recruit(bard: Actor, now: number) {
    const { ctx } = this;
    if (this.listeners.length >= MAX_LISTENERS) return;
    const pos = bard.object.position;
    const here = { x: pos.x, z: pos.z };
    const taken = new Set(this.listeners.map((entry) => entry.actor.id));
    const candidates = [...ctx.actors.values()].filter((actor) =>
      actor.kind === "villager" && !actor.soldier && !actor.worldActor && !actor.ambient && !actor.resident && !actor.disposed && !actor.sleeping
      && actor.mode === "roaming" && !actor.greet && !actor.listening && !actor.parentActorId && !taken.has(actor.id)
      && Math.hypot(actor.object.position.x - pos.x, actor.object.position.z - pos.z) <= 22);
    if (!candidates.length) return;
    const actor = candidates[Math.floor(ctx.random() * candidates.length)];
    const index = this.listeners.length;
    const radius = 2.8 + (index % 3) * 1.1 + ctx.random() * 0.35;
    const spot = listenerSpot(here, ctx.center, index, MAX_LISTENERS, radius);
    const target = ctx.loco.freeSpot(spot, actor, 1.5) ?? spot;
    actor.nextDecisionAt = now + 8;
    actor.listening = true;
    const entry: Listener = { actor, until: this.endsAt };
    const ok = ctx.loco.route(actor, target, {
      speed: "walk",
      onArrive: () => {
        if (actor.disposed || actor.listening === false) return;
        actor.faceTarget = { x: here.x, z: here.z };
        actor.nextDecisionAt = ctx.now() + 8;
      },
    });
    if (ok) this.listeners.push(entry);
    else actor.listening = false;
  }

  update(_delta: number, now: number) {
    const { ctx } = this;
    if (this.stage === "idle") {
      if (now >= this.nextVisit - PREFETCH_LEAD) this.prefetch();
      if (now >= this.nextVisit) {
        if (ctx.phase === "day" && !ctx.raining && !ctx.underAttack) this.begin(now);
        else this.nextVisit = now + 10;
      }
      return;
    }
    const bard = this.bard;
    if (!bard || bard.disposed) {
      this.releaseAll();
      this.duck(false);
      this.bard = null;
      this.stage = "idle";
      this.nextVisit = now + nextBardDelay(() => ctx.random());
      return;
    }
    if (this.stage === "leaving") return;
    const interrupted = ctx.phase !== "day" || ctx.raining || ctx.underAttack;
    if (interrupted) {
      this.finish();
      return;
    }
    if (this.stage !== "performing") return;
    if (now >= this.endsAt) {
      this.hooks.onBalladPerformed?.(this.sungRealm);
      this.finish();
      return;
    }
    while (this.slot < this.slots.length && now >= this.startedAt + this.slots[this.slot].at) {
      const line = this.lines[this.slots[this.slot].index];
      this.slot += 1;
      if (line) ctx.say(bard, line, LINE_SECONDS * 1000 - 200);
    }

    bard.tilt.rotation.z = Math.sin(now * 3.2) * 0.06;
    bard.nextDecisionAt = this.endsAt + 999;
    if (!bard.faceTarget && !bard.moving) bard.faceTarget = { x: ctx.center.x, z: ctx.center.z };
    const pos = bard.object.position;
    const here = { x: pos.x, z: pos.z };

    if (now >= this.nextNote) {
      this.nextNote = now + 0.6 + ctx.random() * 0.8;
      ctx.sound("lute", here);
    }
    if (now >= this.nextSparkle) {
      this.nextSparkle = now + 0.5;
      this.at.set(pos.x + (ctx.random() - 0.5) * 0.6, pos.y + 1.7, pos.z + (ctx.random() - 0.5) * 0.6);
      ctx.sparks.emit({
        position: this.at, velocity: new THREE.Vector3((ctx.random() - 0.5) * 0.3, 0.7, (ctx.random() - 0.5) * 0.3),
        spread: 0.2, life: 1.3, size: 0.16, color: NOTE_COLORS[Math.floor(ctx.random() * NOTE_COLORS.length)], gravity: -0.1,
      });
    }
    if (now >= this.nextRecruit) {
      this.nextRecruit = now + 1.6;
      this.recruit(bard, now);
    }
    if (now >= this.nextCheer) {
      this.nextCheer = now + 6 + ctx.random() * 6;
      const arrived = this.listeners.filter((entry) => !entry.actor.disposed && !entry.actor.moving && entry.actor.mode === "roaming");
      if (arrived.length) {
        const listener = arrived[Math.floor(ctx.random() * arrived.length)].actor;
        ctx.say(listener, BARD_CHEER_LINES[Math.floor(ctx.random() * BARD_CHEER_LINES.length)], 2600);
        listener.nextDecisionAt = now + 8;
      }
    }
    this.listeners = this.listeners.filter((entry) => {
      if (entry.actor.disposed || entry.actor.mode !== "roaming") {
        entry.actor.listening = false;
        return false;
      }
      if (now >= entry.until) {
        this.releaseListener(entry);
        return false;
      }
      entry.actor.faceTarget = { x: pos.x, z: pos.z };
      entry.actor.nextDecisionAt = Math.max(entry.actor.nextDecisionAt, now + 8);
      return true;
    });
  }

  dispose() {
    this.releaseAll();
    this.duck(false);
    if (this.bard && !this.bard.disposed) this.ctx.remove(this.bard);
    this.bard = null;
    this.stage = "idle";
    if (this.stool) {
      this.stool.removeFromParent();
      this.stool.geometry.dispose();
      (this.stool.material as THREE.Material).dispose();
      this.stool = null;
    }
  }
}

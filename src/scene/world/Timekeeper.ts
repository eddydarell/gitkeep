import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import type { WorldContext } from "./context";

export const TIMEKEEPER_ID = "village-timekeeper";
const BUBBLE_MS = 6500;
const LINGER = 12;
const TONE_COLORS: Record<string, number[]> = {
  focus: [0xff8a5c, 0xffc27a, 0xffffff],
  break: [0x7ed99a, 0xb8f0c6, 0xffffff],
  done: [0xffe27a, 0xffffff, 0xff9fd0, 0x9fd0ff],
  info: [0xffffff, 0xcfe8ff],
};

/**
 * Chronos, the timekeeper elder. He stands in the square while a Pomodoro session runs, rings the bell at every phase
 * change and says what comes next, then wanders off once the session is over.
 */
export class Timekeeper {
  private actor: Actor | null = null;
  private active = false;
  private lingerUntil = 0;
  private nextSpawnAt = 0;
  private cheerFrom = 0;
  private cheerUntil = 0;
  private lastSpark = 0;
  private nextBubbleAt = 0;
  private pending: Array<{ text: string; tone: string }> = [];
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext) {
    ctx.onClick((click) => {
      if (click.actor?.id !== TIMEKEEPER_ID || !this.actor || this.actor.disposed) return false;
      this.cheer(ctx.now(), 1);
      return true;
    });
  }

  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    if (!active) this.lingerUntil = Math.max(this.lingerUntil, this.ctx.now() + LINGER);
  }

  announce(text: string, tone: string) {
    this.lingerUntil = Math.max(this.lingerUntil, this.ctx.now() + LINGER);
    this.pending.push({ text, tone });
    if (this.pending.length > 3) this.pending.splice(0, this.pending.length - 3);
  }

  private cheer(now: number, seconds: number) {
    this.cheerFrom = now;
    this.cheerUntil = now + seconds;
  }

  private spawn() {
    const { ctx } = this;
    const anchor = ctx.landmark("well") ?? ctx.center;
    const spot = ctx.nav.bestCellNear(anchor.x - 2.8, anchor.z + 3, 0.45, 8, (cell) =>
      Math.hypot(cell.x - anchor.x + 2.8, cell.z - anchor.z - 3) + (ctx.loco.occupied(cell, 0.45) ? 99 : 0)) ?? anchor;
    const agent: Agent = { id: TIMEKEEPER_ID, sessionId: TIMEKEEPER_ID, name: "Chronos", role: "Timekeeper elder", state: "idle", kind: "villager", color: "#ffb86b" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.mode = "tending";
    actor.faceTarget = { x: ctx.center.x + 17, z: ctx.center.z + 25 };
    this.actor = actor;
  }

  private burst(actor: Actor, tone: string) {
    const colors = TONE_COLORS[tone] ?? TONE_COLORS.info;
    actor.object.getWorldPosition(this.at);
    for (let index = 0; index < 14; index += 1) {
      const angle = (index / 14) * Math.PI * 2;
      this.ctx.sparks.emit({
        position: new THREE.Vector3(this.at.x, this.at.y + 1.5, this.at.z),
        velocity: new THREE.Vector3(Math.cos(angle) * 1.1, 0.9 + this.ctx.random() * 0.8, Math.sin(angle) * 1.1),
        spread: 0.1, life: 1.4, size: 0.14, color: colors[index % colors.length], gravity: 0.6,
      });
    }
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.actor && (this.actor.disposed || ctx.actors.get(TIMEKEEPER_ID) !== this.actor)) {
      this.actor = null;
      this.nextSpawnAt = now + 3;
    }
    const wanted = this.active || now < this.lingerUntil || this.pending.length > 0;
    if (!this.actor) {
      if (wanted && now >= this.nextSpawnAt) this.spawn();
      return;
    }
    const actor = this.actor;
    if (!wanted) {
      ctx.remove(actor, { fade: 1.6 });
      this.actor = null;
      this.nextSpawnAt = now + 2;
      return;
    }
    if (actor.mode === "roaming") actor.mode = "tending";
    if (actor.mode !== "tending" || actor.fadeTarget === 0) return;

    const cheering = now < this.cheerUntil;
    const t = now * 1.8;
    const lift = cheering ? Math.abs(Math.sin((now - this.cheerFrom) * 6)) * 0.14 : 0;
    actor.tilt.position.y += (lift - actor.tilt.position.y) * (1 - Math.exp(-14 * delta));
    const sway = Math.sin(t) * (cheering ? 0.09 : 0.03);
    actor.tilt.rotation.z += (sway - actor.tilt.rotation.z) * (1 - Math.exp(-8 * delta));

    if (cheering && now - this.lastSpark > 0.25) {
      this.lastSpark = now;
      actor.object.getWorldPosition(this.at);
      ctx.sparks.emit({
        position: new THREE.Vector3(this.at.x + (ctx.random() - 0.5) * 0.6, this.at.y + 1.7, this.at.z + (ctx.random() - 0.5) * 0.6),
        velocity: new THREE.Vector3(0, 0.6, 0), spread: 0.15, life: 1.1, size: 0.13, color: 0xffd479, gravity: -0.1,
      });
    }

    const next = now >= this.nextBubbleAt ? this.pending.shift() : undefined;
    if (next) {
      ctx.say(actor, next.text, BUBBLE_MS);
      actor.object.getWorldPosition(this.at);
      ctx.sound("bell", { x: this.at.x, z: this.at.z });
      this.cheer(now, 2.2);
      this.burst(actor, next.tone);
      this.nextBubbleAt = now + BUBBLE_MS / 1000;
    }
  }

  dispose() {
    this.pending = [];
  }
}

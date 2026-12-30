import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import { BUBBLE_GAP, cleanLine } from "../../starGirlLogic";
import type { WorldContext } from "./context";

export const HERALD_ID = "village-herald";
const BUBBLE_MS = (BUBBLE_GAP - 0.6) * 1000;
const MAX_QUEUE = 20;
const PAPER_COLORS = [0xf5e6c8, 0xc9a7ff, 0xffffff];
/** Roughly where the default camera sits; she turns a little towards it. */
const CAMERA_SIDE = { x: 17, z: 25 };

/**
 * Wren, the village herald. A permanent resident who keeps the notice post by the market and announces connected
 * mail and calendar news. Clicking her opens the read-only notices panel.
 */
export class Herald {
  private actor: Actor | null = null;
  private readonly queue: string[] = [];
  private nextSlot = 0;
  private nextSpawnAt = 0;
  private cheerUntil = 0;
  private cheerFrom = 0;
  private nextSpark = 0;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext, private readonly onClick: () => void, private readonly onNews?: () => void) {
    ctx.onClick((click) => {
      if (click.actor?.id !== HERALD_ID || !this.actor || this.actor.disposed) return false;
      this.cheer(ctx.now(), 1);
      this.onClick();
      return true;
    });
  }

  announce(text: string) {
    const line = cleanLine(text);
    if (!line) return;
    this.queue.push(line);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
  }

  /** Visible only so tests and diagnostics can inspect the pending announcements. */
  get pending(): readonly string[] {
    return this.queue;
  }

  private cheer(now: number, seconds: number) {
    this.cheerFrom = now;
    this.cheerUntil = now + seconds;
  }

  private spawn() {
    const { ctx } = this;
    const anchor = ctx.landmark("market-stall") ?? ctx.landmark("well") ?? ctx.center;
    const spot = ctx.nav.bestCellNear(anchor.x - 1.6, anchor.z + 2.4, 0.4, 8, (cell) =>
      Math.hypot(cell.x - anchor.x + 1.6, cell.z - anchor.z - 2.4) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? anchor;
    const agent: Agent = { id: HERALD_ID, sessionId: HERALD_ID, name: "Wren", role: "Village herald", state: "idle", kind: "villager", color: "#c9a7ff" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.mode = "tending";
    actor.faceTarget = CAMERA_SIDE;
    this.actor = actor;
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.actor && (this.actor.disposed || ctx.actors.get(HERALD_ID) !== this.actor)) {
      this.actor = null;
      this.nextSpawnAt = now + 4;
    }
    if (!this.actor) {
      if (now >= this.nextSpawnAt) this.spawn();
      return;
    }
    const actor = this.actor;
    if (actor.mode === "roaming") actor.mode = "tending";
    if (actor.mode !== "tending" || actor.fadeTarget === 0) return;
    actor.faceTarget = CAMERA_SIDE;

    const cheering = now < this.cheerUntil;
    const t = now * 2;
    const lift = cheering ? Math.abs(Math.sin((now - this.cheerFrom) * 6.5)) * 0.12 : Math.max(0, Math.sin(t)) * 0.015;
    actor.tilt.position.y += (lift - actor.tilt.position.y) * (1 - Math.exp(-14 * delta));
    const sway = Math.sin(t) * (cheering ? 0.09 : 0.03);
    actor.tilt.rotation.z += (sway - actor.tilt.rotation.z) * (1 - Math.exp(-8 * delta));

    if (now >= this.nextSpark) {
      this.nextSpark = now + (cheering ? 0.25 : 1.4 + ctx.random() * 0.8);
      actor.object.getWorldPosition(this.at);
      this.at.set(this.at.x + (ctx.random() - 0.5) * 0.5, this.at.y + 1.5, this.at.z + (ctx.random() - 0.5) * 0.5);
      ctx.sparks.emit({
        position: this.at, velocity: new THREE.Vector3((ctx.random() - 0.5) * 0.4, 0.45, (ctx.random() - 0.5) * 0.4),
        spread: 0.1, life: 1.2, size: 0.1, color: PAPER_COLORS[Math.floor(ctx.random() * PAPER_COLORS.length)], gravity: -0.12,
      });
    }

    if (ctx.underAttack) return;
    if (this.queue.length && now >= this.nextSlot) {
      const line = this.queue.shift()!;
      ctx.say(actor, line, BUBBLE_MS);
      this.cheer(now, 1.4);
      this.nextSlot = now + BUBBLE_GAP;
      actor.object.getWorldPosition(this.at);
      ctx.sound("bell", { x: this.at.x, z: this.at.z });
      this.onNews?.();
    }
  }
}

import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import type { Announcement, PrDashboard } from "../../prTypes";
import { AnnouncementQueue, cleanLine, nextAmbientDelay, pickAmbient, BUBBLE_GAP } from "../../starGirlLogic";
import type { WorldContext } from "./context";

export const STAR_GIRL_ID = "star-girl";
const BUBBLE_MS = (BUBBLE_GAP - 0.6) * 1000;
const NOTE_COLORS = [0xffe27a, 0xffffff, 0xcfe8ff];
/** Roughly where the default camera sits; she turns a little towards it. */
const CAMERA_SIDE = { x: 17, z: 25 };

/** The choral star girl: stands by the notice area, sings, and reports GitHub PR news in speech bubbles. */
export class StarGirl {
  private actor: Actor | null = null;
  private dashboard: PrDashboard | null = null;
  private readonly queue = new AnnouncementQueue();
  private readonly statusNews: string[] = [];
  private connectionFailed = false;
  private nextAmbient = 0;
  private nextNote = 0;
  private nextSpawnAt = 0;
  private lastLine: string | undefined;
  private cheerUntil = 0;
  private cheerFrom = 0;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext, private readonly onClick: () => void, private readonly onNews?: () => void) {
    ctx.onClick((click) => {
      if (click.actor?.id !== STAR_GIRL_ID || !this.actor || this.actor.disposed) return false;
      this.cheer(ctx.now(), 1.2);
      this.onClick();
      return true;
    });
    this.nextAmbient = ctx.now() + 25;
  }

  setDashboard(dashboard: PrDashboard | null) {
    this.dashboard = dashboard;
    if (!dashboard) return;
    if (dashboard.error && !this.connectionFailed) {
      this.connectionFailed = true;
      this.statusNews.push("GitHub connection needs attention");
    } else if (!dashboard.error && this.connectionFailed) {
      this.connectionFailed = false;
      this.statusNews.push("GitHub connection restored");
    }
    if (this.statusNews.length > 8) this.statusNews.splice(0, this.statusNews.length - 8);
  }

  announce(list: Announcement[]) {
    this.queue.push(list);
  }

  private spawn() {
    const { ctx } = this;
    const anchor = ctx.landmark("well") ?? ctx.center;
    const spot = ctx.nav.bestCellNear(anchor.x + 2.5, anchor.z + 3.2, 0.45, 8, (cell) =>
      Math.hypot(cell.x - anchor.x - 2.5, cell.z - anchor.z - 3.2) + (ctx.loco.occupied(cell, 0.45) ? 99 : 0)) ?? anchor;
    const agent: Agent = { id: STAR_GIRL_ID, sessionId: STAR_GIRL_ID, name: "Stella", role: "Choral star girl", state: "idle", kind: "villager", color: "#ffe27a" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.mode = "tending";
    actor.faceTarget = CAMERA_SIDE;
    this.actor = actor;
  }

  private cheer(now: number, seconds: number) {
    this.cheerFrom = now;
    this.cheerUntil = now + seconds;
  }

  private speak(actor: Actor, line: string, now: number) {
    this.ctx.say(actor, cleanLine(line), BUBBLE_MS);
    this.cheer(now, 1.4);
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.actor && (this.actor.disposed || ctx.actors.get(STAR_GIRL_ID) !== this.actor)) {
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
    const t = now * 2.2;
    const lift = cheering ? Math.abs(Math.sin((now - this.cheerFrom) * 7)) * 0.12 : Math.max(0, Math.sin(t)) * 0.015;
    actor.tilt.position.y += (lift - actor.tilt.position.y) * (1 - Math.exp(-14 * delta));
    const sway = Math.sin(t) * (cheering ? 0.1 : 0.045);
    actor.tilt.rotation.z += (sway - actor.tilt.rotation.z) * (1 - Math.exp(-8 * delta));

    if (now >= this.nextNote) {
      this.nextNote = now + (cheering ? 0.25 : 0.9 + ctx.random() * 0.9);
      actor.object.getWorldPosition(this.at);
      this.at.set(this.at.x + (ctx.random() - 0.5) * 0.5, this.at.y + 1.6, this.at.z + (ctx.random() - 0.5) * 0.5);
      ctx.sparks.emit({
        position: this.at, velocity: new THREE.Vector3((ctx.random() - 0.5) * 0.4, 0.55, (ctx.random() - 0.5) * 0.4),
        spread: 0.1, life: 1.2, size: 0.12, color: NOTE_COLORS[Math.floor(ctx.random() * NOTE_COLORS.length)], gravity: -0.15,
      });
    }

    if (ctx.underAttack) return;
    if (this.statusNews.length && now >= this.queue.nextSlot) {
      this.speak(actor, this.statusNews.shift()!, now);
      this.onNews?.();
      this.queue.hold(now + BUBBLE_GAP);
      this.nextAmbient = Math.max(this.nextAmbient, now + 30);
      return;
    }
    const news = this.queue.take(now);
    if (news) {
      this.speak(actor, news.text, now);
      this.onNews?.();
      actor.object.getWorldPosition(this.at);
      ctx.sound("girlChuckle", { x: this.at.x, z: this.at.z });
      this.nextAmbient = Math.max(this.nextAmbient, now + 30);
      return;
    }
    if (now >= this.nextAmbient && this.queue.length === 0 && now >= this.queue.nextSlot) {
      this.lastLine = pickAmbient(this.dashboard, () => ctx.random(), this.lastLine);
      this.speak(actor, this.lastLine, now);
      this.queue.hold(now + BUBBLE_GAP);
      this.nextAmbient = now + nextAmbientDelay(() => ctx.random());
    }
  }
}

import * as THREE from "three";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

export interface BellPlan {
  strikes: number;
  gap: number;
}

/** How the bell rings: slow tolls at dawn and dusk, a fast alarm when a raid begins. */
export function bellPlan(reason: "dawn" | "dusk" | "raid"): BellPlan {
  return reason === "raid" ? { strikes: 6, gap: 0.9 } : { strikes: 3, gap: 1.8 };
}

/** The chapel bell: it tolls at dawn and dusk and rings the alarm when a raid starts, startling the birds nearby. */
export class ChapelBell {
  private phase: "day" | "night";
  private attacked = false;
  private remaining = 0;
  private gap = 0;
  private timer = 0;
  private started = false;

  constructor(private readonly ctx: WorldContext, private readonly scatter: (at: Vec2) => void) {
    this.phase = ctx.phase;
  }

  private ring(reason: "dawn" | "dusk" | "raid") {
    const plan = bellPlan(reason);
    this.remaining = plan.strikes;
    this.gap = plan.gap;
    this.timer = 0;
  }

  update(delta: number) {
    const { ctx } = this;
    const chapel = ctx.landmark("chapel");
    if (!chapel) return;
    if (!this.started) {
      this.started = true;
      this.phase = ctx.phase;
      this.attacked = ctx.underAttack;
    }
    if (ctx.phase !== this.phase) {
      this.phase = ctx.phase;
      this.ring(this.phase === "day" ? "dawn" : "dusk");
    }
    if (ctx.underAttack !== this.attacked) {
      this.attacked = ctx.underAttack;
      if (this.attacked) this.ring("raid");
    }
    if (this.remaining <= 0) return;
    this.timer -= delta;
    if (this.timer > 0) return;
    this.timer = this.gap;
    this.remaining -= 1;
    ctx.sound("bell");
    const top = new THREE.Vector3(chapel.x, ctx.worldHeight(chapel.x, chapel.z, 0) + 6.5, chapel.z);
    ctx.sparks.burst(top, 10, { spread: 2.4, life: 0.9, size: 0.2, color: 0xfff0c0, gravity: -0.3 });
    this.scatter(chapel);
  }

  dispose() {
    this.remaining = 0;
  }
}

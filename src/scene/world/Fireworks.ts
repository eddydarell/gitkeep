import * as THREE from "three";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

const MAX_ACTIVE = 3;
const RISE_TIME = 0.8;
const RISE_HEIGHT = 9;
const BURST_COLORS = [0xffd24a, 0xff4a4a, 0x4a8aff, 0x4aff7a, 0xffffff];

interface Launch {
  x: number;
  z: number;
  baseY: number;
  age: number;
  burst: boolean;
}

/** Height of the rising rocket `age` seconds after launch (eased out, reaches the top at RISE_TIME). */
export function fireworkHeight(age: number): number {
  const t = Math.min(1, Math.max(0, age / RISE_TIME));
  return RISE_HEIGHT * (1 - (1 - t) * (1 - t));
}

/** Whether another firework may start given how many are active. */
export function canLaunch(active: number): boolean {
  return active < MAX_ACTIVE;
}

export class Fireworks {
  private readonly launches: Launch[] = [];
  private readonly point = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext) {
    ctx.onOutcome((outcome, at) => {
      if (outcome === "success") this.launch(at);
    });
  }

  private launch(at: Vec2) {
    if (!canLaunch(this.launches.length)) return;
    this.launches.push({ x: at.x, z: at.z, baseY: this.ctx.worldHeight(at.x, at.z, 0), age: 0, burst: false });
    this.ctx.sound("firework", at);
  }

  update(delta: number) {
    const { ctx, point } = this;
    for (let index = this.launches.length - 1; index >= 0; index -= 1) {
      const launch = this.launches[index];
      launch.age += delta;
      if (launch.age < RISE_TIME) {
        point.set(launch.x, launch.baseY + fireworkHeight(launch.age), launch.z);
        ctx.sparks.emit({
          position: point, velocity: new THREE.Vector3(0, -1, 0), spread: 0.6, life: 0.45, size: 0.22, color: 0xffd9a0, gravity: 1,
        });
        continue;
      }
      if (!launch.burst) {
        launch.burst = true;
        point.set(launch.x, launch.baseY + RISE_HEIGHT, launch.z);
        const color = BURST_COLORS[Math.floor(ctx.random() * BURST_COLORS.length)];
        const second = BURST_COLORS[Math.floor(ctx.random() * BURST_COLORS.length)];
        ctx.sparks.burst(point, 50, { spread: 14, life: 1.3, size: 0.3, color, gravity: 2, drag: 1.2 });
        ctx.sparks.burst(point, 24, { spread: 7, life: 1.1, size: 0.25, color: second, gravity: 2, drag: 1.2 });
        ctx.sound("firework", { x: launch.x, z: launch.z });
      }
      if (launch.age > RISE_TIME + 0.1) this.launches.splice(index, 1);
    }
  }

  dispose() {
    this.launches.length = 0;
  }
}

import * as THREE from "three";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

/** A little handful of seed thrown from `from` towards `to`; purely visual. */
export function scatterSeed(ctx: WorldContext, from: Vec2, to: Vec2, count = 10) {
  const start = new THREE.Vector3(from.x, ctx.worldHeight(from.x, from.z, 0) + 1.1, from.z);
  const direction = new THREE.Vector3(to.x - from.x, 0, to.z - from.z);
  const length = direction.length();
  if (length > 0.01) direction.multiplyScalar(1 / length);
  ctx.sparks.burst(start, count, {
    velocity: direction.multiplyScalar(Math.min(3.2, 1 + length * 0.9)).setY(1.6),
    spread: 1.1, life: 0.7, size: 0.07, color: 0xe3c98a, gravity: 7,
  });
}

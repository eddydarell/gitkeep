import * as THREE from "three";
import { disposeObject } from "../agents/poses";
import type { Particles } from "./Particles";

/** A short-lived, cyan time gate. Cancelling a departure closes it without removing the actor. */
export function timePortal(layer: THREE.Object3D, position: THREE.Vector3, yaw: number, height: number, sparks: Pick<Particles, "emit">, cancelled: () => boolean) {
  const group = new THREE.Group();
  const glow = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
  const outer = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.045, 8, 48), glow(0x49eaff, 0.95));
  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.025, 8, 48), glow(0xb792ff, 0.9));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.72, 48), glow(0x38bfff, 0.16));
  const ticks = new THREE.Group();
  for (let i = 0; i < 12; i += 1) {
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.16, 0.035), glow(i % 3 ? 0x80f6ff : 0xe9d2ff, 0.9));
    const angle = i * Math.PI / 6;
    tick.position.set(Math.sin(angle) * 0.81, Math.cos(angle) * 0.81, 0.02);
    tick.rotation.z = -angle;
    ticks.add(tick);
  }
  group.add(disc, outer, inner, ticks);
  group.position.copy(position);
  group.position.y += height * 0.5;
  group.rotation.y = yaw;
  group.scale.setScalar(0.001);
  layer.add(group);
  let age = 0;
  let closingAt: number | undefined;
  return {
    update(delta: number) {
      age += delta;
      if (closingAt === undefined && cancelled()) closingAt = age;
      const open = Math.min(1, age / 0.35);
      const close = closingAt !== undefined ? Math.max(0, 1 - (age - closingAt) / 0.3) : age > 1.65 ? Math.max(0, 1 - (age - 1.65) / 0.55) : 1;
      const scale = Math.max(0.001, open * close);
      group.scale.set(scale, scale * (height / 1.8), scale);
      outer.rotation.z += delta * 1.2;
      inner.rotation.z -= delta * 2.2;
      ticks.rotation.z += delta * 0.65;
      (disc.material as THREE.MeshBasicMaterial).opacity = (0.13 + 0.09 * Math.sin(age * 13)) * close;
      if (close > 0 && Math.random() < delta * 24) {
        const angle = Math.random() * Math.PI * 2;
        const point = group.localToWorld(new THREE.Vector3(Math.cos(angle) * 0.84, Math.sin(angle) * 0.84, 0));
        sparks.emit({ position: point, velocity: new THREE.Vector3(0, 1.1, 0), spread: 0.45, life: 0.55, size: 0.1, color: 0x66eaff });
      }
      return close > 0 && age < 2.2;
    },
    dispose() {
      group.removeFromParent();
      disposeObject(group);
    },
  };
}

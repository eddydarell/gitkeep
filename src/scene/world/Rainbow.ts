import * as THREE from "three";
import type { WorldContext } from "./context";

const FADE_IN = 6;
const HOLD = 60;
const FADE_OUT = 8;
const MAX_OPACITY = 0.42;
const COLORS = [0xe03a3a, 0xf08a30, 0xf2d83a, 0x4cb84c, 0x3a8ae0, 0x4a4ad0, 0x8a4ac8];

/** Rainbow visibility (0..1) `age` seconds after it appeared. */
export function rainbowOpacity(age: number): number {
  if (age <= 0) return 0;
  if (age < FADE_IN) return age / FADE_IN;
  if (age < FADE_IN + HOLD) return 1;
  const out = age - FADE_IN - HOLD;
  if (out < FADE_OUT) return 1 - out / FADE_OUT;
  return 0;
}

export class Rainbow {
  private readonly group = new THREE.Group();
  private readonly materials: THREE.MeshBasicMaterial[] = [];
  private readonly geometries: THREE.RingGeometry[] = [];
  private wasRaining: boolean;
  private age = -1;
  private level = 0;

  constructor(private readonly ctx: WorldContext) {
    this.wasRaining = ctx.raining;
    const outer = 25;
    const band = 0.95;
    COLORS.forEach((color, index) => {
      const outerRadius = outer - index * band;
      const geometry = new THREE.RingGeometry(outerRadius - band, outerRadius, 64, 1, 0, Math.PI);
      const material = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.geometries.push(geometry);
      this.materials.push(material);
    });
    const { center } = ctx;
    const x = center.x - 30;
    const z = center.z - 40;
    this.group.position.set(x, ctx.worldHeight(x, z, 0), z);
    this.group.rotation.y = Math.atan2(17, 25);
    this.group.visible = false;
    ctx.scene.add(this.group);
  }

  update(delta: number) {
    const raining = this.ctx.raining;
    if (this.wasRaining && !raining && this.ctx.phase === "day") this.age = 0;
    this.wasRaining = raining;

    if (this.age >= 0) {
      if (raining || this.ctx.phase !== "day") {
        const faded = this.level - delta / FADE_OUT;
        this.level = Math.max(0, faded);
        if (this.level === 0) this.age = -1;
      } else {
        this.age += delta;
        this.level = rainbowOpacity(this.age);
        if (this.age >= FADE_IN + HOLD + FADE_OUT) this.age = -1;
      }
    } else if (this.level > 0) {
      this.level = Math.max(0, this.level - delta / FADE_OUT);
    }
    this.group.visible = this.level > 0.001;
    this.materials.forEach((material) => { material.opacity = this.level * MAX_OPACITY; });
  }

  dispose() {
    this.group.removeFromParent();
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
  }
}

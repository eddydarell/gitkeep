import * as THREE from "three";
import type { WorldContext } from "./context";

/** Eases the fire level (0..1) towards lit (night, dry, calm) or out. */
export function fireLevel(night: boolean, raining: boolean, underAttack: boolean, current: number, delta: number): number {
  const target = night && !raining && !underAttack ? 1 : 0;
  const step = delta * (target > current ? 0.5 : 0.8);
  return current + Math.sign(target - current) * Math.min(Math.abs(target - current), step);
}

function glowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.4, "rgba(255,255,255,0.6)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(canvas);
}

const FIREFLIES = 25;
const FIREFLY_RADIUS = 12;

/** A night-time campfire beside the well, plus fireflies drifting around the village. */
export class Campfire {
  private readonly group = new THREE.Group();
  private readonly light = new THREE.PointLight(0xff8a3a, 0, 16, 2);
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly texture = glowTexture();
  private readonly flies: THREE.Points;
  private readonly flyMaterial: THREE.PointsMaterial;
  private readonly flyBase = new Float32Array(FIREFLIES * 3);
  private readonly flyPhase = new Float32Array(FIREFLIES);
  private readonly flyPositions = new Float32Array(FIREFLIES * 3);
  private readonly spot: { x: number; z: number; y: number } | null;
  private level = 0;
  private flyLevel = 0;
  private time = 0;
  private readonly point = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1.4, 0);
  private readonly drift = new THREE.Vector3(0, 0.8, 0);

  constructor(private readonly ctx: WorldContext) {
    const { nav, center } = ctx;
    const anchor = ctx.landmark("well") ?? center;
    const found = nav.bestCellNear(anchor.x, anchor.z, 0.8, 7, (p) => {
      const cell = nav.index(p.x, p.z);
      if (cell >= 0 && nav.pathMask[cell]) return Infinity;
      return Math.abs(Math.hypot(p.x - anchor.x, p.z - anchor.z) - 4.5) + ctx.random() * 0.6;
    });
    this.spot = found ? { x: found.x, z: found.z, y: nav.groundAt(found.x, found.z, 0) } : null;

    if (this.spot) {
      const stoneGeometry = new THREE.DodecahedronGeometry(0.17, 0);
      const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 1, flatShading: true });
      const logGeometry = new THREE.CylinderGeometry(0.07, 0.08, 0.85, 6);
      const logMaterial = new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 1, flatShading: true });
      this.geometries.push(stoneGeometry, logGeometry);
      this.materials.push(stoneMaterial, logMaterial);
      for (let index = 0; index < 9; index += 1) {
        const angle = (index / 9) * Math.PI * 2;
        const stone = new THREE.Mesh(stoneGeometry, stoneMaterial);
        stone.position.set(Math.cos(angle) * 0.55, 0.08, Math.sin(angle) * 0.55);
        stone.rotation.set(angle, angle * 2, 0);
        stone.scale.set(1, 0.7 + (index % 3) * 0.15, 1);
        stone.castShadow = true;
        this.group.add(stone);
      }
      for (let index = 0; index < 3; index += 1) {
        const log = new THREE.Mesh(logGeometry, logMaterial);
        log.position.y = 0.14;
        log.rotation.set(Math.PI / 2 - 0.15, (index / 3) * Math.PI, 0, "YXZ");
        this.group.add(log);
      }
      this.group.position.set(this.spot.x, this.spot.y, this.spot.z);
      ctx.scene.add(this.group);
      this.light.position.set(this.spot.x, this.spot.y + 1, this.spot.z);
    }
    ctx.scene.add(this.light);

    for (let index = 0; index < FIREFLIES; index += 1) {
      const angle = ctx.random() * Math.PI * 2;
      const radius = Math.sqrt(ctx.random()) * FIREFLY_RADIUS;
      this.flyBase[index * 3] = center.x + Math.cos(angle) * radius;
      this.flyBase[index * 3 + 1] = 0.6 + ctx.random() * 2;
      this.flyBase[index * 3 + 2] = center.z + Math.sin(angle) * radius;
      this.flyPhase[index] = ctx.random() * Math.PI * 2;
    }
    this.flyPositions.set(this.flyBase);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.flyPositions, 3));
    this.flyMaterial = new THREE.PointsMaterial({
      map: this.texture, size: 0.35, color: 0xd8f060, transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    this.flies = new THREE.Points(geometry, this.flyMaterial);
    this.flies.frustumCulled = false;
    this.flies.visible = false;
    this.flies.renderOrder = 7;
    ctx.scene.add(this.flies);
  }

  update(delta: number) {
    const { ctx } = this;
    const night = ctx.phase === "night";
    this.time += delta;
    const wasLit = this.level > 0.02;
    this.level = fireLevel(night, ctx.raining, ctx.underAttack, this.level, delta);
    if (!wasLit && this.level > 0.02 && this.spot) ctx.sound("fire", { x: this.spot.x, z: this.spot.z });
    const flyTarget = night && !ctx.raining ? 1 : 0;
    this.flyLevel += Math.sign(flyTarget - this.flyLevel) * Math.min(Math.abs(flyTarget - this.flyLevel), delta * 0.4);

    const flicker = 1 + Math.sin(this.time * 9) * 0.08 + Math.sin(this.time * 17.3) * 0.06;
    this.light.intensity = this.level * 22 * flicker;

    if (this.spot && this.level > 0.02) {
      const { point, spot } = this;
      const flameCount = Math.random() < this.level ? 2 : 1;
      for (let index = 0; index < flameCount; index += 1) {
        point.set(spot.x + (Math.random() - 0.5) * 0.3, spot.y + 0.25, spot.z + (Math.random() - 0.5) * 0.3);
        ctx.flames.emit({ position: point, velocity: this.up, spread: 0.5, life: 0.55, size: 0.35 * (0.5 + this.level * 0.5), color: 0xff8a2a, grow: -0.6 });
      }
      point.set(spot.x, spot.y + 0.9, spot.z);
      if (Math.random() < 0.35 * this.level) {
        ctx.smoke.emit({ position: point, velocity: this.drift, spread: 0.4, life: 2.4, size: 0.4, color: 0x8a8a8a, grow: 2 });
      }
    }

    this.flies.visible = this.flyLevel > 0.01;
    if (!this.flies.visible) return;
    this.flyMaterial.opacity = this.flyLevel * (0.55 + 0.35 * Math.sin(this.time * 2.2));
    for (let index = 0; index < FIREFLIES; index += 1) {
      const base = index * 3;
      const phase = this.flyPhase[index];
      this.flyPositions[base] = this.flyBase[base] + Math.sin(this.time * 0.3 + phase) * 1.8;
      this.flyPositions[base + 1] = this.flyBase[base + 1] + Math.sin(this.time * 0.5 + phase * 2) * 0.5;
      this.flyPositions[base + 2] = this.flyBase[base + 2] + Math.cos(this.time * 0.27 + phase) * 1.8;
    }
    this.flies.geometry.getAttribute("position").needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.light.removeFromParent();
    this.light.dispose();
    this.flies.removeFromParent();
    this.flies.geometry.dispose();
    this.flyMaterial.dispose();
    this.texture.dispose();
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
  }
}

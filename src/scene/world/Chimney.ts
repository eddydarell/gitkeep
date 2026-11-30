import * as THREE from "three";
import type { Particles } from "../fx/Particles";

/** Where the chimney stands on the guildhall roof, in the hall model's own coordinates. */
const BASE = new THREE.Vector3(1.45, 6.1, -1.2);
const HEIGHT = 1.95;
const WIDTH = 0.62;

interface ChimneyDeps {
  /** The guildhall's model; the chimney is attached to it so it follows its position and scale. */
  hall: THREE.Object3D;
  smoke: Particles;
  sparks: Particles;
  /** Lets the scene's snow cover reach the chimney too. */
  prepare?: (material: THREE.Material) => void;
}

/** A stone chimney on the townhall with a steady, drifting column of smoke. */
export class Chimney {
  private readonly group = new THREE.Group();
  private readonly mouth = new THREE.Object3D();
  private readonly world = new THREE.Vector3();
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly tint = new THREE.Color();
  private clock = 0;
  private puffs = 0;
  private embers = 0;

  constructor(private readonly deps: ChimneyDeps) {
    const stone = new THREE.MeshStandardMaterial({ color: 0x7b6f64, roughness: 1, flatShading: true });
    const cap = new THREE.MeshStandardMaterial({ color: 0x544b44, roughness: 1, flatShading: true });
    const soot = new THREE.MeshBasicMaterial({ color: 0x15110e });
    this.materials.push(stone, cap, soot);
    const shaft = this.box(WIDTH, HEIGHT, WIDTH, stone);
    shaft.position.set(0, HEIGHT / 2, 0);
    const rim = this.box(WIDTH + 0.16, 0.16, WIDTH + 0.16, cap);
    rim.position.set(0, HEIGHT + 0.04, 0);
    const opening = this.box(WIDTH - 0.2, 0.02, WIDTH - 0.2, soot);
    opening.position.set(0, HEIGHT + 0.13, 0);
    this.group.add(shaft, rim, opening);
    this.group.position.copy(BASE);
    this.mouth.position.set(0, HEIGHT + 0.2, 0);
    this.group.add(this.mouth);
    deps.hall.add(this.group);
    this.materials.forEach((material) => deps.prepare?.(material));
  }

  /** `daylight` (0-1) dims the smoke at night, since particles are not lit by the scene. */
  update(delta: number, daylight = 1) {
    this.clock += delta;
    this.group.updateWorldMatrix(true, false);
    this.mouth.getWorldPosition(this.world);
    const wind = Math.sin(this.clock * 0.35) * 0.18 + 0.28;
    const dim = 0.3 + 0.7 * daylight;

    this.puffs += delta * 8;
    while (this.puffs >= 1) {
      this.puffs -= 1;
      this.tint.set(Math.random() < 0.5 ? 0xcfcac3 : 0xaea9a2).multiplyScalar(dim);
      this.deps.smoke.emit({
        position: this.world.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.15, 0, (Math.random() - 0.5) * 0.15)),
        velocity: new THREE.Vector3(wind * (0.9 + Math.random() * 0.8), 1.1 + Math.random() * 0.45, wind * 0.4),
        spread: 0.25,
        life: 4.2 + Math.random() * 1.3,
        size: 1.1 + Math.random() * 0.45,
        grow: 3.2,
        color: this.tint.clone(),
        drag: 0.1,
      });
    }

    this.embers += delta * 0.9;
    while (this.embers >= 1) {
      this.embers -= 1;
      this.deps.sparks.emit({
        position: this.world.clone(),
        velocity: new THREE.Vector3(wind * 0.6, 1.6, 0),
        spread: 0.7,
        life: 1.4,
        size: 0.22,
        color: 0xffa24a,
        gravity: -0.3,
      });
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.geometries.forEach((geometry) => geometry.dispose());
    this.materials.forEach((material) => material.dispose());
  }

  private box(width: number, height: number, depth: number, material: THREE.Material) {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

import * as THREE from "three";
import type { WorldContext } from "./context";

/** How long a scorched tree stays black before it greens again, in seconds. Rain brings it back sooner. */
export const SCORCH_LIFE = 90;

interface Point {
  x: number;
  z: number;
}

/** Indices of the points lying in a flat cone: within `reach` of `origin` and no more than ~45 degrees off `forward`. */
export function pointsInCone(points: ReadonlyArray<Point>, origin: Point, forward: Point, reach: number, minDot = 0.7): number[] {
  const length = Math.hypot(forward.x, forward.z);
  if (length < 1e-6) return [];
  const fx = forward.x / length;
  const fz = forward.z / length;
  const hits: number[] = [];
  points.forEach((point, index) => {
    const dx = point.x - origin.x;
    const dz = point.z - origin.z;
    const distance = Math.hypot(dx, dz);
    if (distance > reach) return;
    if (distance < 0.5 || (dx / distance) * fx + (dz / distance) * fz >= minDot) hits.push(index);
  });
  return hits;
}

/** A scorched tree is restored once its timer is up, or as soon as it rains. */
export function shouldRestore(restoreAt: number, now: number, raining: boolean): boolean {
  return raining || now >= restoreAt;
}

/** Shows or hides the oak through its children, so the Christmas decor (which toggles the oak itself) cannot undo it. */
function showTree(tree: THREE.Object3D, on: boolean) {
  tree.children.forEach((child) => { child.visible = on; });
}

interface Spot {
  tree: THREE.Object3D;
  x: number;
  z: number;
  baseY: number;
  height: number;
}

interface Burnt {
  spot: Spot;
  stand: THREE.Object3D;
  restoreAt: number;
}

type Context = Pick<WorldContext, "now" | "random" | "raining" | "smoke" | "sparks">;

/** Swaps the village's oaks for scorched ones where the red dragon breathes fire, and swaps them back later. */
export class Scorch {
  private template: THREE.Object3D | null = null;
  private templateCentre = new THREE.Vector3();
  private templateBase = 0;
  private templateHeight = 1;
  private readonly spots: Spot[];
  private readonly burnt = new Map<THREE.Object3D, Burnt>();
  private disposed = false;

  constructor(
    private readonly ctx: Context,
    private readonly scene: THREE.Object3D,
    trees: THREE.Object3D[],
    load: () => Promise<{ scene: THREE.Object3D }>,
  ) {
    this.spots = trees.map((tree) => {
      tree.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(tree);
      const centre = box.getCenter(new THREE.Vector3());
      return { tree, x: centre.x, z: centre.z, baseY: box.min.y, height: Math.max(0.5, box.max.y - box.min.y) };
    });
    void load().then((gltf) => {
      if (this.disposed) return;
      this.template = gltf.scene;
      const box = new THREE.Box3().setFromObject(gltf.scene);
      box.getCenter(this.templateCentre);
      this.templateBase = box.min.y;
      this.templateHeight = Math.max(0.01, box.max.y - box.min.y);
    }).catch(() => {
      // Without the model the trees simply never scorch.
    });
  }

  get scorchedCount() {
    return this.burnt.size;
  }

  /** Called by the dragon each time its breath lands; chars every oak inside the flame cone. */
  burn(origin: THREE.Vector3, forward: THREE.Vector3, reach: number) {
    if (!this.template) return;
    const candidates = this.spots.filter((spot) => !this.burnt.has(spot.tree));
    pointsInCone(candidates, origin, forward, reach).forEach((index) => this.char(candidates[index]));
  }

  private char(spot: Spot) {
    const { ctx } = this;
    const template = this.template;
    if (!template) return;
    const stand = template.clone(true);
    const scale = spot.height / this.templateHeight;
    stand.scale.setScalar(scale);
    stand.rotation.y = ctx.random() * Math.PI * 2;
    stand.position.set(
      spot.x - this.templateCentre.x * scale,
      spot.baseY - this.templateBase * scale,
      spot.z - this.templateCentre.z * scale,
    );
    stand.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    this.scene.add(stand);
    showTree(spot.tree, false);
    this.burnt.set(spot.tree, { spot, stand, restoreAt: ctx.now() + SCORCH_LIFE + ctx.random() * 20 });
    const crown = new THREE.Vector3(spot.x, spot.baseY + spot.height * 0.5, spot.z);
    ctx.smoke.burst(crown, 10, { velocity: new THREE.Vector3(0, 1.4, 0), spread: 1.6, life: 1.6, size: 0.9, grow: 2, color: 0x2f2c29 });
    ctx.sparks.burst(crown, 14, { velocity: new THREE.Vector3(0, 2.4, 0), spread: 2.2, life: 0.9, size: 0.12, color: 0xff9a3a, gravity: 3 });
  }

  private restore(entry: Burnt, steam: boolean) {
    const { spot, stand } = entry;
    stand.removeFromParent();
    showTree(spot.tree, true);
    this.burnt.delete(spot.tree);
    if (steam) {
      this.ctx.smoke.burst(new THREE.Vector3(spot.x, spot.baseY + spot.height * 0.4, spot.z), 6, {
        velocity: new THREE.Vector3(0, 1, 0), spread: 1.2, life: 1.4, size: 0.8, grow: 1.8, color: 0xdfe6ea,
      });
    }
  }

  update(_delta: number, now: number) {
    if (!this.burnt.size) return;
    const raining = this.ctx.raining;
    [...this.burnt.values()].forEach((entry) => {
      if (shouldRestore(entry.restoreAt, now, raining)) this.restore(entry, raining);
    });
  }

  dispose() {
    this.disposed = true;
    [...this.burnt.values()].forEach((entry) => this.restore(entry, false));
  }
}

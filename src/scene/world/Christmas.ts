import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import { CHRISTMAS_MODELS } from "../AssetRegistry";
import { disposeObject } from "../agents/poses";
import type { NavGrid, Vec2 } from "../nav/NavGrid";
import { solidBoxTriangles } from "../nav/extract";
import { setExtraBlockers } from "../nav/extraBlockers";

interface DecorDeps {
  scene: THREE.Scene;
  /** The normalized village model, used to find the oak trees. */
  root: THREE.Object3D;
  nav: NavGrid;
  center: Vec2;
  landmark: (name: string) => Vec2 | null;
  load: (path: string) => Promise<GLTF>;
  random: () => number;
}

interface Prop {
  group: THREE.Group;
  x: number;
  z: number;
  radius: number;
  height: number;
}

const PROPS: Array<{ key: keyof typeof CHRISTMAS_MODELS; near: string; height: number; radius: number; distance: number }> = [
  { key: "snowman", near: "well", height: 1.5, radius: 0.4, distance: 4.6 },
  { key: "mailbox", near: "gate", height: 1.3, radius: 0.32, distance: 3.2 },
  { key: "cutTree", near: "tavern", height: 1.7, radius: 0.7, distance: 5 },
];

const baseName = (name: string) => name.toLowerCase().replace(/[._]\d+$/, "");

/** Seasonal decoration: swaps a central oak for the Christmas tree and sets out a few winter props. */
export class ChristmasDecor {
  private enabled = false;
  private appear = 0;
  private oak: THREE.Object3D | null = null;
  private tree: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private props: Prop[] = [];
  private loading: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly deps: DecorDeps) {}

  get active() {
    return this.enabled;
  }

  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) void this.ensureLoaded().then(() => this.applyNavigation());
    else this.applyNavigation();
  }

  update(delta: number) {
    const target = this.enabled ? 1 : 0;
    if (this.appear !== target) {
      this.appear += Math.sign(target - this.appear) * Math.min(Math.abs(target - this.appear), delta * 0.9);
    }
    this.mixer?.update(delta);
    const eased = this.appear * this.appear * (3 - 2 * this.appear);
    const pop = eased < 1 ? eased * (1 + Math.sin(eased * Math.PI) * 0.12) : 1;
    if (this.tree) {
      this.tree.visible = this.appear > 0.001;
      this.tree.scale.setScalar(Math.max(0.001, pop) * this.treeScale);
    }
    this.props.forEach((prop) => {
      prop.group.visible = this.appear > 0.001;
      prop.group.scale.setScalar(Math.max(0.001, pop));
    });
    if (this.oak) this.oak.visible = !(this.enabled && this.appear > 0.35);
  }

  private treeScale = 1;

  private ensureLoaded(): Promise<void> {
    if (!this.loading) this.loading = this.build().catch(() => undefined);
    return this.loading;
  }

  private async build() {
    const { deps } = this;
    const oaks: Array<{ object: THREE.Object3D; box: THREE.Box3 }> = [];
    deps.root.traverse((object) => {
      if (baseName(object.name) !== "tree-oak") return;
      oaks.push({ object, box: new THREE.Box3().setFromObject(object) });
    });
    const central = oaks
      .map((oak) => ({ ...oak, centre: oak.box.getCenter(new THREE.Vector3()) }))
      .sort((a, b) => Math.hypot(a.centre.x - deps.center.x, a.centre.z - deps.center.z) - Math.hypot(b.centre.x - deps.center.x, b.centre.z - deps.center.z))[0];

    const [treeModel, ...propModels] = await Promise.all([
      deps.load(CHRISTMAS_MODELS.tree),
      ...PROPS.map((prop) => deps.load(CHRISTMAS_MODELS[prop.key])),
    ]);
    if (this.disposed) return;

    if (central) {
      this.oak = central.object;
      const holder = new THREE.Group();
      const model = cloneSkeleton(treeModel.scene);
      model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) mesh.castShadow = true;
      });
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const wanted = THREE.MathUtils.clamp(central.box.getSize(new THREE.Vector3()).y, 4.2, 7);
      const scale = wanted / Math.max(size.y, 0.01);
      model.scale.setScalar(scale);
      const middle = bounds.getCenter(new THREE.Vector3());
      model.position.set(-middle.x * scale, -bounds.min.y * scale, -middle.z * scale);
      holder.add(model);
      const ground = deps.nav.groundAt(central.centre.x, central.centre.z, central.box.min.y);
      holder.position.set(central.centre.x, ground, central.centre.z);
      holder.visible = false;
      deps.scene.add(holder);
      this.tree = holder;
      this.treeScale = 1;
      if (treeModel.animations.length) {
        this.mixer = new THREE.AnimationMixer(model);
        treeModel.animations.forEach((clip) => this.mixer!.clipAction(clip).play());
      }
    }

    const taken: Vec2[] = central ? [{ x: central.centre.x, z: central.centre.z }] : [];
    propModels.forEach((gltf, index) => {
      const spec = PROPS[index];
      const anchor = deps.landmark(spec.near) ?? deps.center;
      const spot = deps.nav.bestCellNear(anchor.x, anchor.z, spec.radius + 0.5, spec.distance + 4, (point) => {
        const cell = deps.nav.index(point.x, point.z);
        if (cell >= 0 && deps.nav.pathMask[cell]) return Infinity;
        if (taken.some((other) => Math.hypot(other.x - point.x, other.z - point.z) < 3.2)) return Infinity;
        if (Math.hypot(point.x - deps.center.x, point.z - deps.center.z) < 2.5) return Infinity;
        return Math.abs(Math.hypot(point.x - anchor.x, point.z - anchor.z) - spec.distance) + deps.random() * 0.8;
      });
      if (!spot) return;
      taken.push(spot);
      const model = cloneSkeleton(gltf.scene);
      model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) mesh.castShadow = true;
      });
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const scale = spec.height / Math.max(size.y, 0.01);
      model.scale.setScalar(scale);
      const middle = bounds.getCenter(new THREE.Vector3());
      model.position.set(-middle.x * scale, -bounds.min.y * scale, -middle.z * scale);
      const group = new THREE.Group();
      group.add(model);
      const ground = deps.nav.groundAt(spot.x, spot.z, 0);
      group.position.set(spot.x, ground, spot.z);
      group.rotation.y = Math.atan2(deps.center.x - spot.x, deps.center.z - spot.z);
      group.visible = false;
      deps.scene.add(group);
      this.props.push({ group, x: spot.x, z: spot.z, radius: spec.radius, height: spec.height });
    });
  }

  /** Makes the props solid while they are out, so nobody walks through them. */
  private applyNavigation() {
    if (this.disposed) return;
    if (!this.enabled || !this.props.length) {
      setExtraBlockers(this.deps.nav, "christmas", null);
      return;
    }
    const parts = this.props.map((prop) => {
      const ground = this.deps.nav.groundAt(prop.x, prop.z, 0);
      return solidBoxTriangles(prop.x, prop.z, prop.radius * 2, prop.radius * 2, ground, ground + prop.height);
    });
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Float32Array(total);
    let offset = 0;
    parts.forEach((part) => {
      merged.set(part, offset);
      offset += part.length;
    });
    setExtraBlockers(this.deps.nav, "christmas", merged);
  }

  dispose() {
    this.disposed = true;
    if (this.oak) this.oak.visible = true;
    [this.tree, ...this.props.map((prop) => prop.group)].forEach((group) => {
      if (!group) return;
      group.removeFromParent();
      disposeObject(group);
    });
    this.mixer?.stopAllAction();
  }
}

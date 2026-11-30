import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import { CHRISTMAS_MODELS } from "../AssetRegistry";
import { AnimRig, prepareModel } from "../actors/AnimRig";
import type { Particles } from "../fx/Particles";
import type { Vec2 } from "../nav/NavGrid";
import { SPECIES } from "../species";
import type { SoundCue } from "./context";

interface SleighDeps {
  scene: THREE.Object3D;
  load: (path: string) => Promise<GLTF>;
  random: () => number;
  center: () => Vec2;
  bounds: () => { minX: number; maxX: number; minZ: number; maxZ: number };
  worldHeight: (x: number, z: number) => number;
  sparks: Particles;
  sound: (cue: SoundCue) => void;
}

const SPEED = 8;
const ALTITUDE = 15;
const SLEIGH_LENGTH = 3.4;

/** Santa's sleigh and four reindeer crossing the sky once. */
export class SleighFlight {
  private group: THREE.Group | null = null;
  private rigs: AnimRig[] = [];
  private pending = false;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private duration = 1;
  private elapsed = 0;
  private cues = { bells: false, first: false, second: false };
  private readonly tail = new THREE.Vector3();

  constructor(private readonly deps: SleighDeps) {}

  get active() {
    return this.pending || this.group !== null;
  }

  async launch(): Promise<boolean> {
    if (this.active) return false;
    this.pending = true;
    try {
      const [sleigh, reindeer] = await Promise.all([this.deps.load(CHRISTMAS_MODELS.sleigh), this.deps.load(CHRISTMAS_MODELS.reindeer)]);
      this.build(sleigh, reindeer);
      return true;
    } catch {
      return false;
    } finally {
      this.pending = false;
    }
  }

  private build(sleighModel: GLTF, reindeerModel: GLTF) {
    const { deps } = this;
    const group = new THREE.Group();
    const sleigh = cloneSkeleton(sleighModel.scene);
    const bounds = new THREE.Box3().setFromObject(sleigh);
    const size = bounds.getSize(new THREE.Vector3());
    const alongX = size.x > size.z * 1.1;
    const scale = SLEIGH_LENGTH / Math.max(size.x, size.z, 0.01);
    const holder = new THREE.Group();
    sleigh.scale.setScalar(scale);
    const middle = bounds.getCenter(new THREE.Vector3());
    sleigh.position.set(-middle.x * scale, -bounds.min.y * scale, -middle.z * scale);
    holder.add(sleigh);
    if (alongX) holder.rotation.y = Math.PI / 2;
    group.add(holder);

    this.rigs = [];
    [3.1, 5.0].forEach((z) => {
      [-0.75, 0.75].forEach((x) => {
        const prepared = prepareModel(reindeerModel, SPECIES.reindeer, SPECIES.reindeer.height, deps.random);
        prepared.model.position.x += x;
        prepared.model.position.z += z;
        prepared.model.position.y += 0.15;
        group.add(prepared.model);
        prepared.rig?.play("Run", { speed: 1.25 });
        if (prepared.rig) this.rigs.push(prepared.rig);
      });
    });

    const b = deps.bounds();
    const centre = deps.center();
    const reach = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5 + 34;
    const angle = deps.random() * Math.PI * 2;
    const drift = (deps.random() - 0.5) * 16;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const ground = deps.worldHeight(centre.x, centre.z);
    this.from.copy(dir).multiplyScalar(-reach).addScaledVector(side, drift).add(new THREE.Vector3(centre.x, ground + ALTITUDE, centre.z));
    this.to.copy(dir).multiplyScalar(reach).addScaledVector(side, -drift).add(new THREE.Vector3(centre.x, ground + ALTITUDE + 3, centre.z));
    this.duration = this.from.distanceTo(this.to) / SPEED;
    this.elapsed = 0;
    this.cues = { bells: false, first: false, second: false };
    group.position.copy(this.from);
    group.rotation.y = Math.atan2(dir.x, dir.z);
    deps.scene.add(group);
    this.group = group;
  }

  update(delta: number) {
    const group = this.group;
    if (!group) return;
    const { deps } = this;
    this.elapsed += delta;
    const t = Math.min(1, this.elapsed / this.duration);
    group.position.lerpVectors(this.from, this.to, t);
    group.position.y += Math.sin(this.elapsed * 1.6) * 0.5;
    group.rotation.z = Math.sin(this.elapsed * 1.1) * 0.05;
    this.rigs.forEach((rig) => rig.update(delta));

    if (!this.cues.bells && t > 0.18) {
      this.cues.bells = true;
      deps.sound("jingle");
    }
    if (!this.cues.first && t > 0.32) {
      this.cues.first = true;
      deps.sound("hohoho");
    }
    if (!this.cues.second && t > 0.58) {
      this.cues.second = true;
      deps.sound("hohoho");
    }

    const forward = new THREE.Vector3(Math.sin(group.rotation.y), 0, Math.cos(group.rotation.y));
    this.tail.copy(group.position).addScaledVector(forward, -2.4).setY(group.position.y + 0.5);
    for (let count = 0; count < 3; count += 1) {
      deps.sparks.emit({
        position: this.tail,
        velocity: new THREE.Vector3(-forward.x * 0.6, -0.2, -forward.z * 0.6),
        spread: 1.4, life: 1.5, size: 0.2, gravity: 0.7, color: deps.random() < 0.5 ? 0xffe9a0 : 0xffb3d9,
      });
    }
    if (t >= 1) this.finish();
  }

  private finish() {
    this.rigs.forEach((rig) => rig.dispose());
    this.rigs = [];
    if (this.group) {
      this.group.removeFromParent();
      this.group = null;
    }
  }

  dispose() {
    this.finish();
  }
}

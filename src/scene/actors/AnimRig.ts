import * as THREE from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { Species } from "../species";

export interface PreparedModel {
  model: THREE.Object3D;
  rig: AnimRig | null;
  scale: number;
  /** Height of the model's visual center above its feet, in meters. */
  centerY: number;
}

type LocomotionState = "idle" | "walk" | "run";

export class AnimRig {
  readonly mixer: THREE.AnimationMixer;
  readonly bones = new Map<string, THREE.Bone>();
  current = "";
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private locomotion: LocomotionState | "other" = "other";
  private busy = false;
  private dead = false;
  private clock = 0;
  private holdUntil = 0;
  private readonly walkReference: number;
  private readonly runReference: number;

  constructor(
    readonly model: THREE.Object3D,
    readonly clips: THREE.AnimationClip[],
    species: Species,
    private readonly random: () => number,
  ) {
    this.mixer = new THREE.AnimationMixer(model);
    this.walkReference = species.walk;
    this.runReference = species.run;
    model.traverse((object) => {
      if ((object as THREE.Bone).isBone) {
        this.bones.set(object.name.toLowerCase().replace(/^mixamorig[:_]?/, ""), object as THREE.Bone);
      }
    });
  }

  bone(name: string): THREE.Bone | undefined {
    return this.bones.get(name.toLowerCase());
  }

  clip(name: string): THREE.AnimationClip | undefined {
    const wanted = name.toLowerCase();
    return this.clips.find((clip) => clip.name.toLowerCase() === wanted)
      ?? this.clips.find((clip) => clip.name.toLowerCase().includes(wanted));
  }

  has(name: string): boolean {
    return Boolean(this.clip(name));
  }

  play(name: string, options: { fade?: number; speed?: number; randomPhase?: boolean; once?: boolean; hold?: number; onDone?: () => void } = {}) {
    if (this.dead) return;
    const clip = this.clip(name) ?? this.clip("idle") ?? this.clips[0];
    if (!clip) return;
    const fade = options.fade ?? 0.25;
    if (options.hold) this.holdUntil = this.clock + options.hold;
    let action = this.actions.get(clip.name);
    if (!action) {
      action = this.mixer.clipAction(clip);
      this.actions.set(clip.name, action);
    }
    if (this.current === clip.name && !options.once) {
      action.setEffectiveTimeScale(options.speed ?? 1);
      return;
    }
    const previous = this.actions.get(this.current);
    action.enabled = true;
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(options.speed ?? 1);
    action.reset();
    if (options.once) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.busy = true;
      const listener = (event: { action: THREE.AnimationAction }) => {
        if (event.action !== action) return;
        this.mixer.removeEventListener("finished", listener);
        this.busy = false;
        this.locomotion = "other";
        options.onDone?.();
      };
      this.mixer.addEventListener("finished", listener);
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      if (options.randomPhase !== false) action.time = this.random() * clip.duration;
    }
    if (previous && previous !== action) {
      action.crossFadeFrom(previous, fade, false);
    } else {
      action.fadeIn(fade);
    }
    action.play();
    this.current = clip.name;
    this.locomotion = "other";
  }

  /** Chooses idle, walk or run from the real ground speed and matches stride to it. */
  locomote(speed: number) {
    if (this.dead || this.busy || this.clock < this.holdUntil) return;
    const midpoint = (this.walkReference + this.runReference) / 2;
    const wasMoving = this.locomotion === "walk" || this.locomotion === "run";
    const target: LocomotionState = speed < (wasMoving ? 0.1 : 0.2) ? "idle" : speed < midpoint ? "walk" : "run";
    if (target !== this.locomotion) {
      this.locomotion = target;
      const name = target === "idle" ? "Idle" : target === "walk" ? "Walk" : "Run";
      const clip = this.clip(name) ?? this.clip("walk") ?? this.clips[0];
      if (clip && clip.name !== this.current) {
        this.play(clip.name, { fade: 0.22 });
        this.locomotion = target;
      }
    }
    if (target !== "idle" && this.current) {
      const reference = target === "walk" ? this.walkReference : this.runReference;
      this.actions.get(this.current)?.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / reference, 0.55, 1.7));
    }
  }

  update(delta: number) {
    if (this.dead) return;
    this.clock += delta;
    this.mixer.update(delta);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
  }
}

function poseBounds(model: THREE.Object3D): THREE.Box3 {
  model.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const local = new THREE.Box3();
  model.traverse((object) => {
    const skinned = object as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      skinned.skeleton.update();
      skinned.boundingBox = null as unknown as THREE.Box3;
      skinned.computeBoundingBox();
      local.copy(skinned.boundingBox).applyMatrix4(skinned.matrixWorld);
      box.union(local);
    } else if ((object as THREE.Mesh).isMesh) {
      const mesh = object as THREE.Mesh;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      local.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      box.union(local);
    }
  });
  return box;
}

/**
 * Clones a loaded model, measures it in its idle pose and scales it to the species height
 * so its feet rest exactly on y = 0 (rather than being measured from the bind pose).
 */
export function prepareModel(gltf: GLTF, species: Species, targetHeight: number, random: () => number): PreparedModel {
  const model = cloneSkeleton(gltf.scene);
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
    }
  });
  const holder = new THREE.Group();
  holder.add(model);
  const rig = gltf.animations.length ? new AnimRig(model, gltf.animations, species, random) : null;
  if (rig) {
    const idle = rig.clip("idle") ?? gltf.animations[0];
    const action = rig.mixer.clipAction(idle);
    action.play();
    rig.mixer.setTime(0);
    rig.mixer.update(0);
    action.stop();
    rig.mixer.uncacheAction(idle);
  }
  const bounds = poseBounds(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = targetHeight / Math.max(size.y, 0.01);
  model.scale.setScalar(scale);
  model.position.y = -bounds.min.y * scale;
  model.updateMatrixWorld(true);
  return { model, rig, scale, centerY: (size.y * scale) / 2 };
}

/** Gives a model its own materials so opacity can change without affecting other clones. */
export function ownMaterials(model: THREE.Object3D) {
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((item) => item.clone()) : mesh.material.clone();
  });
}

export function setModelOpacity(model: THREE.Object3D, opacity: number) {
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || (mesh.userData.outline as boolean | undefined)) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material) => {
      material.transparent = opacity < 0.999;
      material.opacity = opacity;
      material.depthWrite = opacity > 0.5;
    });
  });
}

import * as THREE from "three";
import type { AgentActivity } from "../../types";
import type { AnimRig } from "../actors/AnimRig";

export const ACTIVITY_TONE: Record<AgentActivity, number> = {
  idle: 0xcdbf93,
  thinking: 0xe3c46d,
  writing: 0x86b7e8,
  reading: 0x86b7e8,
  editing: 0xf0a05a,
  shell: 0x7be0a1,
  web: 0x6fd0e6,
  todo: 0xd6a8f0,
  skill: 0xc69aff,
  subagent: 0xff9fd0,
  compacting: 0x9ab0c8,
  working: 0x8eaa77,
  permission: 0xff7b5c,
  sleeping: 0x9aa9bd,
};

export const ACTIVITY_LABEL: Record<AgentActivity, string> = {
  idle: "Idle",
  thinking: "Thinking",
  writing: "Writing",
  reading: "Reading",
  editing: "Editing",
  shell: "Shell",
  web: "Browsing",
  todo: "Planning",
  skill: "Casting skill",
  subagent: "Summoning",
  compacting: "Tidying memory",
  working: "Working",
  permission: "Needs approval",
  sleeping: "Sleeping",
};

type Dir = [number, number, number];
interface Aim {
  bone: string;
  child: string;
  dir: Dir;
}

export interface PoseResult {
  aims: Aim[];
  /** Head direction as a vector relative to the character (up is y, forward is z). */
  head?: Dir;
  /** Which hand holds a prop and the prop kind. */
  prop?: { hand: "left" | "right"; kind: PropKind };
  /** Second prop in the other hand. */
  offhand?: { hand: "left" | "right"; kind: PropKind };
}

export type PropKind = "quill" | "scroll" | "hammer" | "tablet" | "raven" | "board" | "book" | "wand";

const arm = (side: "left" | "right", upper: Dir, fore: Dir): Aim[] => {
  const sign = side === "left" ? 1 : -1;
  const prefix = side === "left" ? "left" : "right";
  return [
    { bone: `${prefix}arm`, child: `${prefix}forearm`, dir: [upper[0] * sign, upper[1], upper[2]] },
    { bone: `${prefix}forearm`, child: `${prefix}hand`, dir: [fore[0] * sign, fore[1], fore[2]] },
  ];
};

const wave = (t: number, speed: number) => Math.sin(t * speed);

/** Character-space arm and head poses per activity. +z is forward, +y up, "out" is away from the body. */
export function poseFor(activity: AgentActivity, t: number): PoseResult | null {
  switch (activity) {
    case "thinking":
      return {
        aims: [
          ...arm("right", [0.1, -0.55, 0.65], [-0.45, 0.8, 0.45]),
          ...arm("left", [0.1, -0.8, 0.35], [-0.6, 0.1, 0.8]),
        ],
        head: [0.12 * wave(t, 0.8), 0.9, 0.35],
      };
    case "writing":
      return {
        aims: [
          ...arm("right", [0.2, -0.65, 0.65], [-0.15 + 0.12 * wave(t, 9), -0.25 + 0.05 * wave(t, 13), 0.95]),
          ...arm("left", [0.2, -0.7, 0.5], [-0.5, 0.15, 0.8]),
        ],
        head: [0, 0.8, 0.5],
        prop: { hand: "right", kind: "quill" },
        offhand: { hand: "left", kind: "scroll" },
      };
    case "reading":
      return {
        aims: [
          ...arm("right", [0.25, -0.75, 0.5], [-0.45, 0.3 + 0.04 * wave(t, 2), 0.85]),
          ...arm("left", [0.25, -0.75, 0.5], [-0.45, 0.3 + 0.04 * wave(t, 2.3), 0.85]),
        ],
        head: [0.12 * wave(t, 0.6), 0.82, 0.45],
        prop: { hand: "right", kind: "book" },
      };
    case "editing": {
      const phase = (t * 1.15) % 1;
      const strike = phase < 0.62 ? phase / 0.62 : phase < 0.78 ? 1 - (phase - 0.62) / 0.16 * 1.9 : -0.9;
      const lift = THREE.MathUtils.clamp(strike, -0.9, 1);
      return {
        aims: [
          ...arm("right", [0.12, 0.15 + 0.8 * lift, 0.6 - 0.35 * lift], [0.05, 0.2 + 0.8 * lift, 0.7 - 0.5 * lift]),
          ...arm("left", [0.2, -0.7, 0.5], [-0.3, -0.1, 0.9]),
        ],
        head: [0, 0.85, 0.45],
        prop: { hand: "right", kind: "hammer" },
      };
    }
    case "shell":
      return {
        aims: [
          ...arm("right", [0.25, -0.7, 0.55], [-0.25, -0.05 + 0.1 * wave(t, 13), 0.95]),
          ...arm("left", [0.25, -0.7, 0.55], [-0.25, -0.05 + 0.1 * wave(t, 11 + 1.3), 0.95]),
        ],
        head: [0, 0.88, 0.4],
        prop: { hand: "left", kind: "tablet" },
      };
    case "web":
      return {
        aims: [
          ...arm("right", [0.95, 0.3, 0.05], [0.85, 0.55, 0.05]),
          ...arm("left", [0.2, -0.95, 0.1], [0.1, -1, 0.15]),
        ],
        head: [0.4, 0.8, 0.4],
        prop: { hand: "right", kind: "raven" },
      };
    case "todo":
      return {
        aims: [
          ...arm("right", [0.15, 0.15, 0.95], [0.1 * wave(t, 7), 0.2 + 0.1 * wave(t, 9), 1]),
          ...arm("left", [0.6, -0.55, 0.2], [0.2, -0.7, 0.5]),
        ],
        head: [0, 0.9, 0.35],
        prop: { hand: "right", kind: "quill" },
        offhand: { hand: "left", kind: "board" },
      };
    case "skill": {
      const pulse = 0.12 * wave(t, 3);
      return {
        aims: [
          ...arm("right", [0.75, 0.55 + pulse, 0.1], [0.35, 0.9, 0.15]),
          ...arm("left", [0.75, 0.55 + pulse, 0.1], [0.35, 0.9, 0.15]),
        ],
        head: [0, 0.9, -0.3],
      };
    }
    case "subagent":
      return {
        aims: [
          ...arm("right", [0.1, 0.1, 0.95], [0.05, 0.12, 1]),
          ...arm("left", [0.8, -0.1, 0.2], [0.6, 0.35, 0.3]),
        ],
        head: [0, 0.95, 0.25],
        prop: { hand: "right", kind: "wand" },
      };
    case "compacting":
      return {
        aims: [
          ...arm("right", [0.2 + 0.5 * wave(t, 3), -0.55, 0.7], [-0.1 + 0.5 * wave(t, 3), -0.55, 0.8]),
          ...arm("left", [0.2 + 0.5 * wave(t, 3), -0.55, 0.7], [-0.1 + 0.5 * wave(t, 3), -0.55, 0.8]),
        ],
        head: [0, 0.9, 0.35],
      };
    case "permission":
      return {
        aims: [
          ...arm("right", [0.1 + 0.18 * wave(t, 6), 1, 0.05], [0.12 * wave(t, 6), 1, 0.05]),
          ...arm("left", [0.2, -0.95, 0.1], [0.1, -1, 0.15]),
        ],
        head: [0, 0.95, 0.2],
      };
    case "sleeping":
      return {
        aims: [
          ...arm("right", [0.8, 0.25, 0.05], [-0.25, 0.9, 0.1]),
          ...arm("left", [0.1, -0.7, 0.2], [-0.1, -0.9, 0]),
        ],
        head: [0.2 + 0.04 * wave(t, 1.4), 0.65, -0.7],
      };
    case "working":
      return {
        aims: [
          ...arm("right", [0.3, -0.7, 0.45], [-0.15, -0.2, 0.95]),
          ...arm("left", [0.3, -0.7, 0.45], [-0.15, -0.2, 0.95]),
        ],
        head: [0, 0.9, 0.4],
      };
    default:
      return null;
  }
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpQuatA = new THREE.Quaternion();
const tmpQuatB = new THREE.Quaternion();
const tmpQuatParent = new THREE.Quaternion();

/** Rotates a bone so the line to its child points along a world direction, blending with the animated pose. */
export function aimBone(bone: THREE.Object3D, child: THREE.Object3D, worldDirection: THREE.Vector3, weight: number) {
  if (weight <= 0.001 || !bone.parent) return;
  bone.updateWorldMatrix(true, false);
  child.updateWorldMatrix(true, false);
  bone.getWorldPosition(tmpA);
  child.getWorldPosition(tmpB);
  tmpB.sub(tmpA);
  if (tmpB.lengthSq() < 1e-10) return;
  tmpB.normalize();
  tmpQuatA.setFromUnitVectors(tmpB, worldDirection);
  bone.getWorldQuaternion(tmpQuatB);
  tmpQuatB.premultiply(tmpQuatA);
  bone.parent.getWorldQuaternion(tmpQuatParent).invert();
  tmpQuatParent.multiply(tmpQuatB);
  bone.quaternion.slerp(tmpQuatParent, Math.min(1, weight));
  bone.updateMatrixWorld(true);
}

const direction = new THREE.Vector3();

/** Applies an activity pose. `facing` rotates character space into world space. */
export function applyPose(rig: AnimRig, pose: PoseResult, facing: THREE.Quaternion, weight: number) {
  if (weight <= 0.001) return;
  for (const aim of pose.aims) {
    const bone = rig.bone(aim.bone);
    const child = rig.bone(aim.child);
    if (!bone || !child) continue;
    direction.set(aim.dir[0], aim.dir[1], aim.dir[2]).normalize().applyQuaternion(facing);
    aimBone(bone, child, direction, weight);
  }
  if (pose.head) {
    const neck = rig.bone("neck");
    const head = rig.bone("head");
    if (neck && head) {
      direction.set(pose.head[0], pose.head[1], pose.head[2]).normalize().applyQuaternion(facing);
      aimBone(neck, head, direction, weight * 0.8);
    }
  }
}

function canvasTexture(draw: (ctx: CanvasRenderingContext2D) => void, size = 128) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const basic = (color: number, extra: Partial<THREE.MeshBasicMaterialParameters> = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
const lit = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true });

/** Builds a small prop. The group's +Y axis lies along the forearm, its origin at the hand. */
export function buildProp(kind: PropKind): THREE.Group {
  const group = new THREE.Group();
  const add = (mesh: THREE.Object3D) => { group.add(mesh); return mesh; };
  switch (kind) {
    case "quill": {
      const shaft = add(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.34, 5), lit(0xf5ecd0))) as THREE.Mesh;
      shaft.position.y = 0.12;
      const feather = add(new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 4), lit(0xd9d2bd))) as THREE.Mesh;
      feather.position.set(0.03, 0.26, 0);
      feather.rotation.z = -0.4;
      break;
    }
    case "scroll": {
      const roll = add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 8), lit(0xe6d6a6))) as THREE.Mesh;
      roll.rotation.z = Math.PI / 2;
      roll.position.set(0.04, 0.05, 0.06);
      break;
    }
    case "book": {
      const cover = add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.04, 0.22), lit(0x6b3b32))) as THREE.Mesh;
      cover.position.set(0, 0.08, 0.1);
      cover.rotation.x = -0.5;
      const pages = add(new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.03, 0.2), lit(0xf0e6c8))) as THREE.Mesh;
      pages.position.set(0, 0.1, 0.1);
      pages.rotation.x = -0.5;
      break;
    }
    case "hammer": {
      const handle = add(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.5, 6), lit(0x6a4a32))) as THREE.Mesh;
      handle.position.y = 0.16;
      const head = add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.12), lit(0x9aa3a8))) as THREE.Mesh;
      head.position.y = 0.42;
      break;
    }
    case "tablet": {
      const texture = canvasTexture((ctx) => {
        ctx.fillStyle = "#0e1f18";
        ctx.fillRect(0, 0, 128, 128);
        ctx.strokeStyle = "#7be0a1";
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, 120, 120);
        ctx.fillStyle = "#7be0a1";
        ctx.font = "bold 44px monospace";
        ctx.fillText(">_", 22, 76);
      });
      const panel = add(new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), basic(0xffffff, { map: texture, side: THREE.DoubleSide }))) as THREE.Mesh;
      panel.position.set(0.1, 0.35, 0.4);
      panel.name = "float";
      break;
    }
    case "board": {
      const texture = canvasTexture((ctx) => {
        ctx.fillStyle = "#3a2c1f";
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = "#e8d9ac";
        ctx.fillRect(8, 8, 112, 112);
        ctx.fillStyle = "#4a3a28";
        ctx.font = "bold 20px sans-serif";
        for (let row = 0; row < 4; row += 1) {
          ctx.fillRect(18, 24 + row * 26, 14, 14);
          ctx.fillRect(40, 28 + row * 26, 62 - row * 8, 6);
        }
        ctx.fillStyle = "#4b8f3d";
        ctx.fillRect(21, 27, 8, 8);
        ctx.fillRect(21, 53, 8, 8);
      });
      const panel = add(new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), basic(0xffffff, { map: texture, side: THREE.DoubleSide }))) as THREE.Mesh;
      panel.position.set(0.05, 0.3, 0.3);
      panel.name = "float";
      break;
    }
    case "raven": {
      const body = add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), lit(0x2b2f36))) as THREE.Mesh;
      body.scale.set(1, 0.8, 1.5);
      const head = add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), lit(0x2b2f36))) as THREE.Mesh;
      head.position.set(0, 0.05, 0.13);
      const beak = add(new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.07, 4), lit(0xd9a441))) as THREE.Mesh;
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.04, 0.2);
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.12), basic(0x1b1e24, { side: THREE.DoubleSide }));
        wing.position.set(side * 0.13, 0.02, 0);
        wing.name = side < 0 ? "wingR" : "wingL";
        add(wing);
      }
      group.position.y = 0.1;
      group.name = "raven";
      break;
    }
    case "wand": {
      const stick = add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.5, 6), lit(0x5a3e2b))) as THREE.Mesh;
      stick.position.y = 0.18;
      const gem = add(new THREE.Mesh(new THREE.OctahedronGeometry(0.05), basic(0xff9fd0))) as THREE.Mesh;
      gem.position.y = 0.46;
      break;
    }
  }
  group.traverse((object) => { object.castShadow = false; });
  return group;
}

export function disposeObject(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material) => {
      (material as THREE.MeshBasicMaterial).map?.dispose();
      material.dispose();
    });
  });
}

const holdUp = new THREE.Vector3(0, 1, 0);
const holdHand = new THREE.Vector3();
const holdElbow = new THREE.Vector3();
const holdDirection = new THREE.Vector3();
const holdQuaternion = new THREE.Quaternion();
const holdRoot = new THREE.Quaternion();

/** Places a held object at a hand with its +Y axis along the forearm, in the root's local space. */
export function holdAtHand(root: THREE.Object3D, group: THREE.Object3D, rig: AnimRig, side: "left" | "right") {
  const hand = rig.bone(`${side}hand`);
  const forearm = rig.bone(`${side}forearm`);
  if (!hand || !forearm) return false;
  hand.getWorldPosition(holdHand);
  forearm.getWorldPosition(holdElbow);
  holdDirection.copy(holdHand).sub(holdElbow).normalize();
  holdQuaternion.setFromUnitVectors(holdUp, holdDirection);
  root.getWorldQuaternion(holdRoot).invert();
  group.position.copy(root.worldToLocal(holdHand.clone()));
  group.quaternion.copy(holdRoot.multiply(holdQuaternion));
  return true;
}

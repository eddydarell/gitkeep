import * as THREE from "three";
import type { AgentActivity } from "../../types";
import type { AnimRig } from "../actors/AnimRig";
import type { Particles } from "../fx/Particles";
import { ACTIVITY_TONE, applyPose, buildProp, disposeObject, poseFor, type PoseResult, type PropKind } from "./poses";

const BEAM_VERTEX = /* glsl */ `
  varying float vHeight;
  void main() {
    vHeight = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vHeight;
  void main() {
    float fade = pow(1.0 - vHeight, 2.0);
    gl_FragColor = vec4(uColor, fade * uOpacity);
  }
`;

let circleTexture: THREE.CanvasTexture | null = null;
function magicCircleTexture() {
  if (circleTexture) return circleTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(128, 128);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(0, 0, 120, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(0, 0, 100, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let index = 0; index <= 5; index += 1) {
    const angle = (index * 2 * Math.PI * 2) / 5 - Math.PI / 2;
    const x = Math.cos(angle) * 98;
    const y = Math.sin(angle) * 98;
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  for (let index = 0; index < 24; index += 1) {
    const angle = (index / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 108, Math.sin(angle) * 108);
    ctx.lineTo(Math.cos(angle) * (index % 2 ? 114 : 119), Math.sin(angle) * (index % 2 ? 114 : 119));
    ctx.stroke();
  }
  circleTexture = new THREE.CanvasTexture(canvas);
  circleTexture.colorSpace = THREE.SRGBColorSpace;
  return circleTexture;
}

export interface AgentVisualUpdate {
  delta: number;
  time: number;
  activity: AgentActivity;
  selected: boolean;
  fade: number;
  rig: AnimRig | null;
  moving: boolean;
  sparks: Particles;
  smoke: Particles;
  apprentice: boolean;
}

/** Everything that makes an agent stand out from the villagers: ring, beam, crest, outline, props and poses. */
export class AgentVisual {
  private readonly group = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly pulse: THREE.Mesh;
  private readonly beam: THREE.Mesh;
  private readonly crest: THREE.Mesh;
  private readonly circle: THREE.Mesh;
  private readonly beamMaterial: THREE.ShaderMaterial;
  private readonly outlines: THREE.MeshBasicMaterial[] = [];
  private props: Array<{ group: THREE.Group; kind: PropKind; hand: "left" | "right" }> = [];
  private poseKey = "";
  private poseWeight = 0;
  private color = new THREE.Color(ACTIVITY_TONE.idle);
  private lastStrikePhase = 0;
  private height: number;

  constructor(private readonly root: THREE.Object3D, height: number, apprentice: boolean) {
    this.height = height;
    const scale = apprentice ? 0.72 : 1;
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62 * scale, 0.82 * scale, 56),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.06;
    this.pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.82 * scale, 0.9 * scale, 56),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.pulse.rotation.x = -Math.PI / 2;
    this.pulse.position.y = 0.06;
    this.beamMaterial = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      uniforms: { uColor: { value: new THREE.Color(0xffffff) }, uOpacity: { value: 0.32 } },
      transparent: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * scale, 0.48 * scale, 5, 24, 1, true), this.beamMaterial);
    this.beam.position.y = 2.5;
    this.beam.renderOrder = 4;
    this.crest = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.17 * scale),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.circle = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4 * scale, 2.4 * scale),
      new THREE.MeshBasicMaterial({ map: magicCircleTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.circle.rotation.x = -Math.PI / 2;
    this.circle.position.y = 0.07;
    this.group.add(this.ring, this.pulse, this.beam, this.crest, this.circle);
    root.add(this.group);
  }

  /** Adds a glowing silhouette to every skinned mesh of a model. */
  attachOutline(model: THREE.Object3D, modelScale: number) {
    const thickness = 0.026 / Math.max(modelScale, 0.0001);
    const skinned: THREE.SkinnedMesh[] = [];
    model.traverse((object) => {
      if ((object as THREE.SkinnedMesh).isSkinnedMesh && !object.userData.outline) skinned.push(object as THREE.SkinnedMesh);
    });
    skinned.forEach((mesh) => {
      const material = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.85, depthWrite: false });
      material.onBeforeCompile = (shader) => {
        shader.uniforms.outlineThickness = { value: thickness };
        shader.vertexShader = shader.vertexShader
          .replace("void main() {", "uniform float outlineThickness;\nvoid main() {")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\n  transformed += normalize(objectNormal) * outlineThickness;");
      };
      const hull = new THREE.SkinnedMesh(mesh.geometry, material);
      hull.bind(mesh.skeleton, mesh.bindMatrix);
      hull.position.copy(mesh.position);
      hull.quaternion.copy(mesh.quaternion);
      hull.scale.copy(mesh.scale);
      hull.frustumCulled = false;
      hull.userData.outline = true;
      hull.renderOrder = 1;
      mesh.parent?.add(hull);
      this.outlines.push(material);
    });
  }

  update(input: AgentVisualUpdate) {
    const { delta, time, activity, selected, fade, rig } = input;
    const targetColor = new THREE.Color(ACTIVITY_TONE[activity]);
    this.color.lerp(targetColor, 1 - Math.exp(-delta * 6));
    const pulseValue = 0.5 + 0.5 * Math.sin(time * 2.4);
    const boost = selected ? 1.35 : 1;
    (this.ring.material as THREE.MeshBasicMaterial).color.copy(this.color);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = (0.65 + 0.25 * pulseValue) * fade * Math.min(1, boost);
    (this.pulse.material as THREE.MeshBasicMaterial).color.copy(this.color);
    this.pulse.scale.setScalar(1 + ((time * 0.7) % 1) * 0.9);
    (this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - ((time * 0.7) % 1)) * fade;
    this.beamMaterial.uniforms.uColor.value.copy(this.color);
    this.beamMaterial.uniforms.uOpacity.value = (selected ? 0.5 : 0.3) * fade;
    (this.crest.material as THREE.MeshBasicMaterial).color.copy(this.color);
    this.crest.position.y = this.height + 0.55 + Math.sin(time * 2.2) * 0.07;
    this.crest.rotation.y += delta * 1.8;
    this.crest.scale.setScalar(fade * (selected ? 1.25 : 1));
    this.outlines.forEach((material) => {
      material.color.copy(this.color).multiplyScalar(1.25);
      material.opacity = (selected ? 0.95 : 0.7 + 0.15 * pulseValue) * fade;
    });

    const casting = activity === "skill" || activity === "subagent";
    const circleMaterial = this.circle.material as THREE.MeshBasicMaterial;
    circleMaterial.color.copy(this.color);
    circleMaterial.opacity = THREE.MathUtils.lerp(circleMaterial.opacity, casting ? 0.85 * fade : 0, 1 - Math.exp(-delta * 7));
    this.circle.rotation.z += delta * (casting ? 1.2 : 0.2);
    this.circle.visible = circleMaterial.opacity > 0.02;

    this.updatePose(input, rig);
    if (casting && rig && Math.random() < delta * 14) {
      const angle = Math.random() * Math.PI * 2;
      const spawn = this.root.localToWorld(new THREE.Vector3(Math.cos(angle) * 0.9, 0.1, Math.sin(angle) * 0.9));
      input.sparks.emit({ position: spawn, velocity: new THREE.Vector3(0, 1.3, 0), spread: 0.25, life: 1.1, size: 0.14, color: this.color, drag: 0.3 });
    }
  }

  private updatePose(input: AgentVisualUpdate, rig: AnimRig | null) {
    const { activity, time, delta } = input;
    const pose = rig && !input.moving ? poseFor(activity, time) : null;
    const key = pose ? `${activity}` : "";
    const wantWeight = pose ? 1 : 0;
    this.poseWeight = THREE.MathUtils.lerp(this.poseWeight, wantWeight, 1 - Math.exp(-delta * (pose ? 8 : 10)));
    if (key !== this.poseKey) {
      this.poseKey = key;
      this.rebuildProps(pose);
    }
    if (!rig || !pose) {
      this.props.forEach(({ group }) => { group.visible = false; });
      return;
    }
    const facing = this.root.getWorldQuaternion(new THREE.Quaternion());
    applyPose(rig, pose, facing, this.poseWeight);
    this.positionProps(rig, input, facing);
    if (activity === "editing") {
      const phase = (time * 1.15) % 1;
      if (this.lastStrikePhase < 0.62 && phase >= 0.62) {
        const hand = rig.bone("righthand");
        if (hand) {
          const at = hand.getWorldPosition(new THREE.Vector3());
          at.y = Math.max(at.y - 0.25, this.root.position.y + 0.8);
          input.sparks.burst(at, 8, { velocity: new THREE.Vector3(0, 1.4, 0), spread: 2.2, life: 0.45, size: 0.09, color: 0xffc16a, gravity: 6 });
        }
      }
      this.lastStrikePhase = phase;
    }
  }

  private rebuildProps(pose: PoseResult | null) {
    this.props.forEach(({ group }) => {
      group.removeFromParent();
      disposeObject(group);
    });
    this.props = [];
    if (!pose) return;
    for (const item of [pose.prop, pose.offhand]) {
      if (!item) continue;
      const group = buildProp(item.kind);
      this.root.add(group);
      this.props.push({ group, kind: item.kind, hand: item.hand });
    }
  }

  private positionProps(rig: AnimRig, input: AgentVisualUpdate, facing: THREE.Quaternion) {
    const inverseFacing = facing.clone().invert();
    const handWorld = new THREE.Vector3();
    const elbowWorld = new THREE.Vector3();
    const worldDirection = new THREE.Vector3();
    const worldQuaternion = new THREE.Quaternion();
    for (const prop of this.props) {
      prop.group.visible = this.poseWeight > 0.3;
      if (prop.kind === "tablet" || prop.kind === "board") {
        prop.group.position.set(0, 1 + Math.sin(input.time * 1.8) * 0.04, 0.45);
        prop.group.rotation.set(0, Math.sin(input.time * 0.7) * 0.25, 0);
        continue;
      }
      if (prop.kind === "raven") {
        const angle = input.time * 1.7;
        prop.group.position.set(Math.cos(angle) * 0.95, this.height + 0.3 + Math.sin(angle * 2) * 0.12, Math.sin(angle) * 0.95);
        prop.group.rotation.y = -angle + Math.PI;
        const flap = Math.sin(input.time * 18) * 0.7;
        prop.group.getObjectByName("wingL")?.rotation.set(0, 0, flap);
        prop.group.getObjectByName("wingR")?.rotation.set(0, 0, -flap);
        continue;
      }
      const hand = rig.bone(`${prop.hand}hand`);
      const forearm = rig.bone(`${prop.hand}forearm`);
      if (!hand || !forearm) {
        prop.group.visible = false;
        continue;
      }
      hand.getWorldPosition(handWorld);
      forearm.getWorldPosition(elbowWorld);
      worldDirection.copy(handWorld).sub(elbowWorld).normalize();
      worldQuaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), worldDirection);
      prop.group.position.copy(this.root.worldToLocal(handWorld.clone()));
      prop.group.quaternion.copy(inverseFacing.clone().multiply(worldQuaternion));
    }
  }

  setHeight(height: number) {
    this.height = height;
    this.beam.position.y = 2.5;
  }

  dispose() {
    this.props.forEach(({ group }) => { group.removeFromParent(); disposeObject(group); });
    this.props = [];
    this.group.removeFromParent();
    disposeObject(this.group);
    this.outlines.forEach((material) => material.dispose());
  }
}

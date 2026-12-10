import * as THREE from "three";
import { disposeObject } from "../agents/poses";

const PILLAR_HEIGHT = 11;
const WARM = new THREE.Color(1, 0.9, 0.6);
const WHITE = new THREE.Color(1, 1, 0.95);

/** A column whose vertices fade to black (invisible when added) towards the top and the base. */
function pillarGeometry(radiusTop: number, radiusBottom: number, tint: THREE.Color): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, PILLAR_HEIGHT, 28, 16, true);
  geometry.translate(0, PILLAR_HEIGHT / 2, 0);
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index += 1) {
    const h = position.getY(index) / PILLAR_HEIGHT;
    const base = Math.min(1, h * 7);
    const top = Math.pow(Math.max(0, 1 - h), 1.4);
    const strength = base * top;
    colors[index * 3] = tint.r * strength;
    colors[index * 3 + 1] = tint.g * strength;
    colors[index * 3 + 2] = tint.b * strength;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const additive = (opacity = 1) => new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, opacity, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
});

/**
 * A beam of golden light that wraps around a character: a wide soft column, a bright core, a halo hugging the body and a
 * glowing ring on the ground. `update(level)` takes 0 (gone) to 1 (fully enveloped).
 */
export class AscensionLight {
  private readonly group = new THREE.Group();
  private readonly outer = new THREE.Mesh(pillarGeometry(0.9, 0.75, WARM), additive());
  private readonly core = new THREE.Mesh(pillarGeometry(0.34, 0.3, WHITE), additive());
  private readonly halo: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly haloMaterial = new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly ringMaterial = new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
  private disposed = false;

  /** `ground` is where the column stands. */
  constructor(parent: THREE.Object3D, ground: THREE.Vector3, private readonly bodyHeight: number) {
    this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.8, 24, 16), this.haloMaterial);
    this.halo.scale.set(1, (bodyHeight * 0.62) / 0.8, 1);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 1.45, 48), this.ringMaterial);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.04;
    [this.outer, this.core, this.halo, this.ring].forEach((mesh) => { mesh.frustumCulled = false; mesh.renderOrder = 7; });
    this.group.add(this.outer, this.core, this.halo, this.ring);
    this.group.position.copy(ground);
    this.group.visible = false;
    parent.add(this.group);
  }

  /** `bodyLift` is how far the character's feet are above the column's base. */
  update(level: number, bodyLift: number, time: number) {
    if (this.disposed) return;
    const strength = THREE.MathUtils.clamp(level, 0, 1);
    this.group.visible = strength > 0.002;
    if (!this.group.visible) return;
    const shimmer = 0.88 + 0.12 * Math.sin(time * 9) + 0.05 * Math.sin(time * 23);
    const widen = 0.55 + 0.45 * strength;
    this.outer.scale.set(widen, 1, widen);
    this.core.scale.set(widen * 0.9, 1, widen * 0.9);
    (this.outer.material as THREE.MeshBasicMaterial).opacity = 0.85 * strength * shimmer;
    (this.core.material as THREE.MeshBasicMaterial).opacity = 1.0 * strength * shimmer;
    this.halo.position.y = bodyLift + this.bodyHeight * 0.52;
    this.haloMaterial.opacity = 0.34 * strength * shimmer;
    this.ring.scale.setScalar(0.5 + 0.5 * strength + 0.06 * Math.sin(time * 6));
    this.ring.rotation.z = time * 0.8;
    this.ringMaterial.opacity = 0.55 * strength * shimmer;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    disposeObject(this.group);
  }
}

import * as THREE from "three";

export interface EmitOptions {
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  spread?: number;
  life?: number;
  size?: number;
  color?: THREE.ColorRepresentation;
  gravity?: number;
  drag?: number;
  grow?: number;
}

const VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (320.0 / max(0.1, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor, vAlpha * soft);
  }
`;

/** A pooled set of billboard particles drawn as one draw call. */
export class Particles {
  readonly points: THREE.Points;
  private readonly capacity: number;
  private readonly positions: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly colors: Float32Array;
  private readonly velocity: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private readonly grow: Float32Array;
  private cursor = 0;
  private readonly tint = new THREE.Color();

  constructor(parent: THREE.Object3D, capacity: number, additive: boolean) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    this.colors = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity).fill(1);
    this.life = new Float32Array(capacity).fill(1);
    this.baseSize = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grow = new Float32Array(capacity);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute("aSize", new THREE.BufferAttribute(this.sizes, 1));
    geometry.setAttribute("aAlpha", new THREE.BufferAttribute(this.alphas, 1));
    geometry.setAttribute("aColor", new THREE.BufferAttribute(this.colors, 3));
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    parent.add(this.points);
  }

  emit(options: EmitOptions) {
    const index = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const spread = options.spread ?? 0;
    this.positions[index * 3] = options.position.x;
    this.positions[index * 3 + 1] = options.position.y;
    this.positions[index * 3 + 2] = options.position.z;
    const velocity = options.velocity;
    this.velocity[index * 3] = (velocity?.x ?? 0) + (Math.random() - 0.5) * spread;
    this.velocity[index * 3 + 1] = (velocity?.y ?? 0) + (Math.random() - 0.5) * spread;
    this.velocity[index * 3 + 2] = (velocity?.z ?? 0) + (Math.random() - 0.5) * spread;
    this.age[index] = 0;
    this.life[index] = options.life ?? 0.8;
    this.baseSize[index] = options.size ?? 0.2;
    this.gravity[index] = options.gravity ?? 0;
    this.drag[index] = options.drag ?? 0;
    this.grow[index] = options.grow ?? 0;
    this.tint.set(options.color ?? 0xffffff);
    this.colors[index * 3] = this.tint.r;
    this.colors[index * 3 + 1] = this.tint.g;
    this.colors[index * 3 + 2] = this.tint.b;
  }

  burst(position: THREE.Vector3, count: number, options: Omit<EmitOptions, "position">) {
    for (let index = 0; index < count; index += 1) this.emit({ ...options, position });
  }

  update(delta: number) {
    for (let index = 0; index < this.capacity; index += 1) {
      if (this.age[index] >= this.life[index]) {
        this.alphas[index] = 0;
        this.sizes[index] = 0;
        continue;
      }
      this.age[index] += delta;
      const t = Math.min(1, this.age[index] / this.life[index]);
      const damping = Math.max(0, 1 - this.drag[index] * delta);
      this.velocity[index * 3] *= damping;
      this.velocity[index * 3 + 1] = this.velocity[index * 3 + 1] * damping - this.gravity[index] * delta;
      this.velocity[index * 3 + 2] *= damping;
      this.positions[index * 3] += this.velocity[index * 3] * delta;
      this.positions[index * 3 + 1] += this.velocity[index * 3 + 1] * delta;
      this.positions[index * 3 + 2] += this.velocity[index * 3 + 2] * delta;
      this.alphas[index] = (1 - t) * Math.min(1, t * 8);
      this.sizes[index] = this.baseSize[index] * (1 + this.grow[index] * t);
    }
    const geometry = this.points.geometry;
    (geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (geometry.getAttribute("aSize") as THREE.BufferAttribute).needsUpdate = true;
    (geometry.getAttribute("aAlpha") as THREE.BufferAttribute).needsUpdate = true;
    (geometry.getAttribute("aColor") as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** Short-lived curved slash marks. */
export class Slashes {
  private readonly items: Array<{ mesh: THREE.Mesh; age: number; life: number }> = [];
  private readonly geometry = new THREE.RingGeometry(0.55, 0.95, 14, 1, 0, Math.PI * 0.8);

  constructor(private readonly parent: THREE.Object3D) {}

  spawn(position: THREE.Vector3, yaw: number, tilt = 0.4, color = 0xfff1c4) {
    const material = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.position.copy(position);
    mesh.rotation.set(Math.PI / 2 - tilt, yaw, -Math.PI * 0.4, "YXZ");
    mesh.renderOrder = 9;
    this.parent.add(mesh);
    this.items.push({ mesh, age: 0, life: 0.22 });
  }

  update(delta: number) {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      item.age += delta;
      const t = item.age / item.life;
      if (t >= 1) {
        item.mesh.removeFromParent();
        (item.mesh.material as THREE.Material).dispose();
        this.items.splice(index, 1);
        continue;
      }
      (item.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
      item.mesh.scale.setScalar(0.85 + t * 0.5);
    }
  }

  dispose() {
    this.items.forEach((item) => {
      item.mesh.removeFromParent();
      (item.mesh.material as THREE.Material).dispose();
    });
    this.items.length = 0;
    this.geometry.dispose();
  }
}

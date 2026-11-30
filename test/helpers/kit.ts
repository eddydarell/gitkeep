import { readFileSync } from "node:fs";
import * as THREE from "three";

const COMPONENTS: Record<number, { size: number; array: typeof Float32Array | typeof Uint16Array | typeof Uint32Array | typeof Uint8Array | typeof Int16Array }> = {
  5120: { size: 1, array: Int16Array },
  5121: { size: 1, array: Uint8Array },
  5123: { size: 2, array: Uint16Array },
  5125: { size: 4, array: Uint32Array },
  5126: { size: 4, array: Float32Array },
};
const TYPES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

interface GltfJson {
  scene?: number;
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name?: string; children?: number[]; mesh?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  meshes: Array<{ primitives: Array<{ attributes: { POSITION: number }; indices?: number }> }>;
  accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }>;
  bufferViews: Array<{ byteOffset?: number; byteStride?: number }>;
}

/** Decodes a plain (uncompressed) GLB into a THREE node tree with geometry, for tests and tooling. */
export function loadGlbAsObject(url: URL): THREE.Group {
  // Mirrors GLTFLoader.createUniqueName: the first use keeps the name, later ones get "_1", "_2", ...
  const used = new Map<string, number>();
  const uniqueName = (original: string) => {
    const sanitized = THREE.PropertyBinding.sanitizeNodeName(original);
    if (used.has(sanitized)) {
      const next = used.get(sanitized)! + 1;
      used.set(sanitized, next);
      return `${sanitized}_${next}`;
    }
    used.set(sanitized, 0);
    return sanitized;
  };
  const file = readFileSync(url);
  const jsonLength = file.readUInt32LE(12);
  const json = JSON.parse(file.toString("utf8", 20, 20 + jsonLength)) as GltfJson;
  const binaryStart = 20 + jsonLength + 8;
  const binary = file.subarray(binaryStart);
  const readAccessor = (index: number) => {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    const component = COMPONENTS[accessor.componentType];
    const width = TYPES[accessor.type];
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = view.byteStride ?? component.size * width;
    const result = new component.array(accessor.count * width);
    const view32 = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
    for (let element = 0; element < accessor.count; element += 1) {
      for (let part = 0; part < width; part += 1) {
        const at = offset + element * stride + part * component.size;
        result[element * width + part] = component.array === Float32Array ? view32.getFloat32(at, true)
          : component.array === Uint32Array ? view32.getUint32(at, true)
            : component.array === Uint16Array ? view32.getUint16(at, true)
              : component.array === Int16Array ? view32.getInt16(at, true)
                : component.array === Uint8Array ? view32.getUint8(at) : 0;
      }
    }
    return result;
  };
  const build = (index: number): THREE.Object3D => {
    const node = json.nodes[index];
    let object: THREE.Object3D;
    if (node.mesh !== undefined) {
      const group = new THREE.Group();
      for (const primitive of json.meshes[node.mesh].primitives) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(readAccessor(primitive.attributes.POSITION) as Float32Array, 3));
        if (primitive.indices !== undefined) geometry.setIndex(new THREE.BufferAttribute(readAccessor(primitive.indices) as Uint16Array, 1));
        group.add(new THREE.Mesh(geometry));
      }
      object = group;
    } else {
      object = new THREE.Group();
    }
    object.name = uniqueName(node.name ?? "");
    if (node.matrix) {
      object.matrix.fromArray(node.matrix);
      object.matrix.decompose(object.position, object.quaternion, object.scale);
    } else {
      if (node.translation) object.position.fromArray(node.translation);
      if (node.rotation) object.quaternion.fromArray(node.rotation);
      if (node.scale) object.scale.fromArray(node.scale);
    }
    (node.children ?? []).forEach((child) => object.add(build(child)));
    return object;
  };
  const root = new THREE.Group();
  json.scenes[json.scene ?? 0].nodes.forEach((index) => root.add(build(index)));
  return root;
}

/** Places a kit the same way the scene does: scaled to 40 units, centered, resting on y = 0. */
export function normalizeKit(kit: THREE.Object3D): THREE.Group {
  kit.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(kit);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = 40 / Math.max(size.x, size.z);
  const normalized = new THREE.Group();
  normalized.scale.setScalar(scale);
  normalized.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
  normalized.add(kit);
  normalized.updateMatrixWorld(true);
  return normalized;
}

import * as THREE from "three";
import type { NavSource } from "./NavGrid";

export type NavCategory = "ground" | "path" | "water" | "skip" | "obstacle";

/** Classifies a mesh by the names of the nodes it hangs from (child to root order). */
export function classifyNavNode(names: string[]): NavCategory {
  // GLTFLoader renames duplicate nodes ("stone_12"), so ignore trailing counters.
  const lower = names.map((name) => name.toLowerCase().replace(/[._]\d+$/, ""));
  if (lower.some((name) => name === "terrain-water")) return "water";
  if (lower.some((name) => /^path-stone-[ab]$/.test(name))) return "path";
  if (lower.some((name) => name === "grass-terrain-blob")) return "ground";
  if (lower.some((name) => /^(grass-tuft|small-rock|sails)$/.test(name))) return "skip";
  return "obstacle";
}

export function extractNavSource(root: THREE.Object3D): NavSource {
  root.updateWorldMatrix(true, true);
  const buckets: Record<"ground" | "paths" | "obstacles" | "water", number[]> = { ground: [], paths: [], obstacles: [], water: [] };
  const vertexA = new THREE.Vector3();
  const vertexB = new THREE.Vector3();
  const vertexC = new THREE.Vector3();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const names: string[] = [];
    for (let node: THREE.Object3D | null = object; node && node !== root; node = node.parent) names.push(node.name);
    const category = classifyNavNode(names);
    if (category === "skip") return;
    const target = category === "ground" ? buckets.ground
      : category === "path" ? buckets.paths
        : category === "water" ? buckets.water
          : buckets.obstacles;
    const geometry = object.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    if (!position) return;
    const index = geometry.getIndex();
    const triangleCount = (index ? index.count : position.count) / 3;
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      const a = index ? index.getX(triangle * 3) : triangle * 3;
      const b = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
      const c = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
      vertexA.fromBufferAttribute(position, a).applyMatrix4(object.matrixWorld);
      vertexB.fromBufferAttribute(position, b).applyMatrix4(object.matrixWorld);
      vertexC.fromBufferAttribute(position, c).applyMatrix4(object.matrixWorld);
      target.push(vertexA.x, vertexA.y, vertexA.z, vertexB.x, vertexB.y, vertexB.z, vertexC.x, vertexC.y, vertexC.z);
    }
  });
  return {
    ground: Float32Array.from(buckets.ground),
    paths: Float32Array.from(buckets.paths),
    obstacles: Float32Array.from(buckets.obstacles),
    water: Float32Array.from(buckets.water),
  };
}

/** Triangles for an upright box, so props placed after loading can be made solid. */
export function boxTriangles(x: number, z: number, width: number, depth: number, y0: number, y1: number): Float32Array {
  const hx = width / 2;
  const hz = depth / 2;
  const corners = [[x - hx, z - hz], [x + hx, z - hz], [x + hx, z + hz], [x - hx, z + hz]];
  const result: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const [ax, az] = corners[index];
    const [bx, bz] = corners[(index + 1) % 4];
    result.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
  }
  return Float32Array.from(result);
}

/** A box filled in with nested walls, so the whole footprint (not just its outline) is blocked. */
export function solidBoxTriangles(x: number, z: number, width: number, depth: number, y0: number, y1: number): Float32Array {
  const parts: Float32Array[] = [];
  for (let inset = 0; inset < Math.min(width, depth) / 2; inset += 0.15) {
    parts.push(boxTriangles(x, z, width - inset * 2, depth - inset * 2, y0, y1));
  }
  const merged = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  parts.forEach((part) => {
    merged.set(part, offset);
    offset += part.length;
  });
  return merged;
}

/** Flat ground disc used when the village model cannot be loaded. */
export function fallbackNavSource(radius = 19): NavSource {
  const ground: number[] = [];
  const steps = 24;
  for (let index = 0; index < steps; index += 1) {
    const a0 = (index / steps) * Math.PI * 2;
    const a1 = ((index + 1) / steps) * Math.PI * 2;
    ground.push(0, 0, 0, Math.cos(a0) * radius, 0, Math.sin(a0) * radius, Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
  }
  return { ground: Float32Array.from(ground), paths: new Float32Array(0), obstacles: new Float32Array(0), water: new Float32Array(0) };
}

import * as THREE from "three";

const LANDMARK_NAMES = new Set([
  "blacksmith",
  "tavern",
  "chapel",
  "cottage-small",
  "market-stall",
  "well",
  "watchtower",
  "windmill",
  "mill-shell",
  "house-two-story",
  "merchant",
  "gate",
]);

export class VillageNavigation {
  readonly points: THREE.Vector3[];
  readonly landmarks = new Map<string, THREE.Vector3>();
  private readonly links: number[][];

  constructor(root: THREE.Object3D, rawGltf?: unknown) {
    const pathPoints: THREE.Vector3[] = [];
    const landmarks: Array<[string, THREE.Vector3]> = [];
    root.updateWorldMatrix(true, true);
    const document = rawGltf && typeof rawGltf === "object" ? rawGltf as { nodes?: Array<Record<string, unknown>> } : {};
    if (Array.isArray(document.nodes) && document.nodes.length > 0) {
      const nodes = document.nodes;
      const parents = new Map<number, number>();
      nodes.forEach((node, parent) => {
        if (Array.isArray(node.children)) node.children.forEach((child) => parents.set(Number(child), parent));
      });
      const matrices = new Map<number, THREE.Matrix4>();
      const worldMatrix = (index: number): THREE.Matrix4 => {
        const cached = matrices.get(index);
        if (cached) return cached;
        const node = nodes[index];
        const matrix = Array.isArray(node.matrix)
          ? new THREE.Matrix4().fromArray(node.matrix as number[])
          : new THREE.Matrix4().compose(
            new THREE.Vector3(...((node.translation as [number, number, number] | undefined) ?? [0, 0, 0])),
            new THREE.Quaternion(...((node.rotation as [number, number, number, number] | undefined) ?? [0, 0, 0, 1])),
            new THREE.Vector3(...((node.scale as [number, number, number] | undefined) ?? [1, 1, 1])),
          );
        const parent = parents.get(index);
        if (parent !== undefined) matrix.premultiply(worldMatrix(parent));
        matrices.set(index, matrix);
        return matrix;
      };
      nodes.forEach((node, index) => {
        const name = typeof node.name === "string" ? node.name.toLowerCase() : "";
        if (!/^path-stone-[ab]$/.test(name) && !LANDMARK_NAMES.has(name)) return;
        const position = new THREE.Vector3().setFromMatrixPosition(worldMatrix(index));
        root.localToWorld(position);
        position.y = 0;
        if (/^path-stone-[ab]$/.test(name)) pathPoints.push(position);
        else landmarks.push([name, position]);
      });
    } else {
      root.traverse((object) => {
        if (/^path-stone-[ab]$/i.test(object.name)) {
          const position = object.getWorldPosition(new THREE.Vector3());
          position.y = 0;
          pathPoints.push(position);
        } else if (LANDMARK_NAMES.has(object.name.toLowerCase())) {
          const position = object.getWorldPosition(new THREE.Vector3());
          position.y = 0;
          landmarks.push([object.name.toLowerCase(), position]);
        }
      });
    }

    this.points = this.deduplicate(pathPoints);
    this.links = this.buildLinks();
    landmarks.forEach(([name, position]) => {
      const nearest = this.nearestIndex(position);
      if (nearest >= 0) this.landmarks.set(name, this.points[nearest].clone());
    });
  }

  nearest(point: THREE.Vector3, allowed?: (candidate: THREE.Vector3) => boolean): THREE.Vector3 {
    const index = this.nearestIndex(point, allowed);
    return index >= 0 ? this.points[index].clone() : point.clone();
  }

  route(from: THREE.Vector3, to: THREE.Vector3, allowed?: (candidate: THREE.Vector3) => boolean): THREE.Vector3[] {
    if (!this.points.length) return [to.clone()];
    const start = this.nearestIndex(from, allowed);
    const finish = this.nearestIndex(to, allowed);
    if (start < 0 || finish < 0) return [to.clone()];
    if (start === finish) return [this.points[finish].clone()];

    const costs = new Array(this.points.length).fill(Infinity) as number[];
    const previous = new Array(this.points.length).fill(-1) as number[];
    const visited = new Uint8Array(this.points.length);
    costs[start] = 0;
    for (let pass = 0; pass < this.points.length; pass += 1) {
      let current = -1;
      let best = Infinity;
      for (let index = 0; index < costs.length; index += 1) {
        if (!visited[index] && costs[index] < best) {
          best = costs[index];
          current = index;
        }
      }
      if (current < 0 || current === finish) break;
      visited[current] = 1;
      for (const neighbor of this.links[current]) {
        if (allowed && !allowed(this.points[neighbor])) continue;
        const edge = this.points[current].distanceTo(this.points[neighbor]);
        const candidate = costs[current] + edge;
        if (candidate < costs[neighbor]) {
          costs[neighbor] = candidate;
          previous[neighbor] = current;
        }
      }
    }

    if (previous[finish] < 0) {
      return [this.points[start].clone(), this.points[finish].clone()];
    }
    const indices = [finish];
    let cursor = finish;
    while (cursor !== start) {
      cursor = previous[cursor];
      if (cursor < 0) return [this.points[start].clone(), this.points[finish].clone()];
      indices.push(cursor);
    }
    indices.reverse();
    return indices.map((index) => this.points[index].clone());
  }

  private nearestIndex(point: THREE.Vector3, allowed?: (candidate: THREE.Vector3) => boolean): number {
    let result = -1;
    let best = Infinity;
    this.points.forEach((candidate, index) => {
      if (allowed && !allowed(candidate)) return;
      const distance = candidate.distanceToSquared(point);
      if (distance < best) {
        result = index;
        best = distance;
      }
    });
    return result;
  }

  private deduplicate(points: THREE.Vector3[]): THREE.Vector3[] {
    const result: THREE.Vector3[] = [];
    points.forEach((point) => {
      if (!result.some((candidate) => candidate.distanceToSquared(point) < 0.16)) result.push(point);
    });
    return result;
  }

  private buildLinks(): number[][] {
    const links = this.points.map(() => new Set<number>());
    this.points.forEach((point, index) => {
      const nearby = this.points
        .map((candidate, other) => ({ other, distance: point.distanceTo(candidate) }))
        .filter((item) => item.other !== index && item.distance <= 1.65)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 3);
      nearby.forEach(({ other }) => {
        links[index].add(other);
        links[other].add(index);
      });
    });

    // Asset paths are authored as small stone runs. Bridge nearby runs so actors
    // can still navigate the full village instead of falling back to a straight line.
    for (let pass = 0; pass < this.points.length; pass += 1) {
      const components = this.componentIds(links);
      const componentCount = Math.max(...components) + 1;
      if (componentCount <= 1) break;
      let bestDistance = Infinity;
      let bridge: [number, number] | null = null;
      for (let left = 0; left < this.points.length; left += 1) {
        for (let right = left + 1; right < this.points.length; right += 1) {
          if (components[left] === components[right]) continue;
          const distance = this.points[left].distanceTo(this.points[right]);
          if (distance < bestDistance) {
            bestDistance = distance;
            bridge = [left, right];
          }
        }
      }
      if (!bridge || bestDistance > 5.2) break;
      links[bridge[0]].add(bridge[1]);
      links[bridge[1]].add(bridge[0]);
    }
    return links.map((set) => [...set]);
  }

  private componentIds(links: Array<Set<number>>): number[] {
    const ids = new Array(this.points.length).fill(-1) as number[];
    let component = 0;
    this.points.forEach((_, start) => {
      if (ids[start] !== -1) return;
      const queue = [start];
      ids[start] = component;
      while (queue.length) {
        const current = queue.pop()!;
        links[current].forEach((neighbor) => {
          if (ids[neighbor] === -1) {
            ids[neighbor] = component;
            queue.push(neighbor);
          }
        });
      }
      component += 1;
    });
    return ids;
  }
}

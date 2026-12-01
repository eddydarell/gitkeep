export interface NavSource {
  /** World-space triangles (9 numbers each) that can be stood on. */
  ground: Float32Array;
  /** Triangles of path stones; they are ground that routes prefer. */
  paths: Float32Array;
  /** Triangles of solid scenery (buildings, props, trunks). */
  obstacles: Float32Array;
  /** Triangles of water; always impassable. */
  water: Float32Array;
}

export interface NavOptions {
  cell?: number;
  /** Ground triangles entirely below this height (pond beds) are ignored. */
  groundMinY?: number;
  /** Scenery lower than this above the ground is walked over. */
  stepHeight?: number;
  /** Scenery higher than this above the ground is walked under. */
  headroom?: number;
  /** Clearance that defines the main walkable region for person-sized actors. */
  mainClearance?: number;
  /** Extra world rectangle the grid must cover even though it has no ground yet (land that is added later). */
  reserve?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface PathOptions {
  radius: number;
  /** Add cost around a point, e.g. a predator. */
  avoid?: { x: number; z: number; radius: number };
  maxExpansions?: number;
  smooth?: boolean;
}

const SQRT2 = Math.SQRT2;

export class NavGrid {
  readonly cell: number;
  readonly minX: number;
  readonly minZ: number;
  readonly width: number;
  readonly height: number;
  readonly ground: Float32Array;
  readonly blocked: Uint8Array;
  readonly pathMask: Uint8Array;
  readonly clearance: Float32Array;
  /** Cells reachable by person-sized actors. */
  readonly regionBig: Uint8Array;
  /** Cells reachable by small animals (a superset of regionBig). */
  readonly regionSmall: Uint8Array;
  readonly maxX: number;
  readonly maxZ: number;
  private readonly half: number;
  private readonly cellLists = new Map<string, Int32Array>();
  private heapKeys: Float32Array;
  private heapItems: Int32Array;
  private heapSize = 0;
  private source: NavSource | null = null;
  private baseGround: Float32Array | null = null;
  private extraBlockers: Float32Array | null = null;
  private readonly terrain = new Map<string, Float32Array>();
  private settings = { stepHeight: 0.3, headroom: 1.7, mainClearance: 0.45 };

  private constructor(minX: number, minZ: number, width: number, height: number, cell: number) {
    this.cell = cell;
    this.half = cell / 2;
    this.minX = minX;
    this.minZ = minZ;
    this.width = width;
    this.height = height;
    this.maxX = minX + width * cell;
    this.maxZ = minZ + height * cell;
    const count = width * height;
    this.ground = new Float32Array(count).fill(Number.NaN);
    this.blocked = new Uint8Array(count).fill(1);
    this.pathMask = new Uint8Array(count);
    this.clearance = new Float32Array(count);
    this.regionBig = new Uint8Array(count);
    this.regionSmall = new Uint8Array(count);
    this.heapKeys = new Float32Array(4096);
    this.heapItems = new Int32Array(4096);
  }

  static build(source: NavSource, options: NavOptions = {}): NavGrid {
    const cell = options.cell ?? 0.25;
    const groundMinY = options.groundMinY ?? -0.2;
    const stepHeight = options.stepHeight ?? 0.3;
    const headroom = options.headroom ?? 1.7;
    const mainClearance = options.mainClearance ?? 0.45;

    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    const scanBounds = (triangles: Float32Array) => {
      for (let index = 0; index < triangles.length; index += 9) {
        const topY = Math.max(triangles[index + 1], triangles[index + 4], triangles[index + 7]);
        if (topY < groundMinY) continue;
        for (let vertex = 0; vertex < 9; vertex += 3) {
          minX = Math.min(minX, triangles[index + vertex]);
          maxX = Math.max(maxX, triangles[index + vertex]);
          minZ = Math.min(minZ, triangles[index + vertex + 2]);
          maxZ = Math.max(maxZ, triangles[index + vertex + 2]);
        }
      }
    };
    scanBounds(source.ground);
    scanBounds(source.paths);
    const reserve = options.reserve;
    if (reserve && Number.isFinite(minX)) {
      minX = Math.min(minX, reserve.minX);
      minZ = Math.min(minZ, reserve.minZ);
      maxX = Math.max(maxX, reserve.maxX);
      maxZ = Math.max(maxZ, reserve.maxZ);
    }
    if (!Number.isFinite(minX)) {
      const empty = new NavGrid(0, 0, 1, 1, cell);
      return empty;
    }
    minX = Math.floor((minX - cell * 2) / cell) * cell;
    minZ = Math.floor((minZ - cell * 2) / cell) * cell;
    const width = Math.ceil((maxX + cell * 2 - minX) / cell);
    const height = Math.ceil((maxZ + cell * 2 - minZ) / cell);
    const grid = new NavGrid(minX, minZ, width, height, cell);

    grid.rasterGround(source.ground, groundMinY, false);
    grid.rasterGround(source.paths, groundMinY, true);
    grid.fillGroundHoles();
    for (let index = 0; index < grid.blocked.length; index += 1) {
      grid.blocked[index] = Number.isNaN(grid.ground[index]) ? 1 : 0;
    }
    grid.rasterBlockers(source.water, null, 0, 0);
    grid.rasterBlockers(source.obstacles, grid.ground, stepHeight, headroom);
    grid.computeClearance();
    grid.computeRegions(mainClearance);
    grid.source = source;
    grid.baseGround = grid.ground.slice();
    grid.settings = { stepHeight, headroom, mainClearance };
    return grid;
  }

  /** Recomputes blocking with extra solid triangles (e.g. seasonal props); pass null to remove them. */
  reblock(extra: Float32Array | null) {
    const source = this.source;
    if (!source) return;
    this.extraBlockers = extra;
    const { stepHeight, headroom, mainClearance } = this.settings;
    for (let index = 0; index < this.blocked.length; index += 1) this.blocked[index] = Number.isNaN(this.ground[index]) ? 1 : 0;
    this.rasterBlockers(source.water, null, 0, 0);
    this.rasterBlockers(source.obstacles, this.ground, stepHeight, headroom);
    if (extra && extra.length) this.rasterBlockers(extra, this.ground, stepHeight, headroom);
    this.computeClearance();
    this.regionBig.fill(0);
    this.regionSmall.fill(0);
    this.computeRegions(mainClearance);
    this.cellLists.clear();
  }

  /**
   * Adds (or, with null, removes) land for one owner: ground triangles that were not part of the map when it was built.
   * The grid must have been built with a `reserve` covering them. Blocking, clearance and regions are recomputed.
   */
  setTerrain(owner: string, triangles: Float32Array | null) {
    const base = this.baseGround;
    if (!base) return;
    if (triangles && triangles.length) this.terrain.set(owner, triangles);
    else this.terrain.delete(owner);
    this.ground.set(base);
    for (const part of this.terrain.values()) this.rasterGround(part, -0.2, false);
    this.fillGroundHoles();
    this.reblock(this.extraBlockers);
  }

  index(x: number, z: number): number {
    const column = Math.floor((x - this.minX) / this.cell);
    const row = Math.floor((z - this.minZ) / this.cell);
    if (column < 0 || row < 0 || column >= this.width || row >= this.height) return -1;
    return row * this.width + column;
  }

  cellCenter(index: number): Vec2 {
    const column = index % this.width;
    const row = (index - column) / this.width;
    return { x: this.minX + (column + 0.5) * this.cell, z: this.minZ + (row + 0.5) * this.cell };
  }

  /** Distance from the cell to the nearest blocked area, in meters. */
  clearanceAt(x: number, z: number): number {
    const index = this.index(x, z);
    if (index < 0 || this.blocked[index]) return 0;
    return Math.max(0, this.clearance[index] - this.half);
  }

  isWalkable(x: number, z: number, radius: number): boolean {
    const index = this.index(x, z);
    if (index < 0 || this.blocked[index]) return false;
    return this.clearance[index] - this.half >= radius;
  }

  inRegion(x: number, z: number, radius: number): boolean {
    const index = this.index(x, z);
    if (index < 0) return false;
    return (radius < 0.3 ? this.regionSmall : this.regionBig)[index] === 1;
  }

  /** Bilinearly interpolated ground height; falls back to nearby cells or `fallback`. */
  groundAt(x: number, z: number, fallback = 0): number {
    const fx = (x - this.minX) / this.cell - 0.5;
    const fz = (z - this.minZ) / this.cell - 0.5;
    const column = Math.floor(fx);
    const row = Math.floor(fz);
    const tx = fx - column;
    const tz = fz - row;
    let total = 0;
    let weight = 0;
    for (let dz = 0; dz <= 1; dz += 1) {
      for (let dx = 0; dx <= 1; dx += 1) {
        const c = column + dx;
        const r = row + dz;
        if (c < 0 || r < 0 || c >= this.width || r >= this.height) continue;
        const value = this.ground[r * this.width + c];
        if (Number.isNaN(value)) continue;
        const w = (dx ? tx : 1 - tx) * (dz ? tz : 1 - tz);
        total += value * w;
        weight += w;
      }
    }
    return weight > 1e-4 ? total / weight : fallback;
  }

  /** Nearest valid cell to a point for an actor radius; searches outward in rings. */
  nearestWalkable(x: number, z: number, radius: number, maxDistance = 8, requireRegion = true): Vec2 | null {
    if (this.isWalkable(x, z, radius) && (!requireRegion || this.inRegion(x, z, radius))) return { x, z };
    const start = this.index(x, z);
    const baseColumn = start >= 0 ? start % this.width : Math.floor((x - this.minX) / this.cell);
    const baseRow = start >= 0 ? (start - baseColumn) / this.width : Math.floor((z - this.minZ) / this.cell);
    const maxRing = Math.ceil(maxDistance / this.cell);
    const region = radius < 0.3 ? this.regionSmall : this.regionBig;
    let best: Vec2 | null = null;
    let bestDistance = Infinity;
    for (let ring = 0; ring <= maxRing; ring += 1) {
      if (best && ring * this.cell > bestDistance + this.cell) break;
      for (let dz = -ring; dz <= ring; dz += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const column = baseColumn + dx;
          const row = baseRow + dz;
          if (column < 0 || row < 0 || column >= this.width || row >= this.height) continue;
          const index = row * this.width + column;
          if (this.blocked[index] || this.clearance[index] - this.half < radius) continue;
          if (requireRegion && !region[index]) continue;
          const center = this.cellCenter(index);
          const distance = Math.hypot(center.x - x, center.z - z);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = center;
          }
        }
      }
    }
    return best;
  }

  /** Moves from a to b without entering blocked cells; slides along obstacles. */
  slide(fromX: number, fromZ: number, toX: number, toZ: number, radius: number): Vec2 {
    if (this.isWalkable(toX, toZ, radius)) return { x: toX, z: toZ };
    if (this.isWalkable(toX, fromZ, radius)) return { x: toX, z: fromZ };
    if (this.isWalkable(fromX, toZ, radius)) return { x: fromX, z: toZ };
    for (const fraction of [0.5, 0.25]) {
      const x = fromX + (toX - fromX) * fraction;
      const z = fromZ + (toZ - fromZ) * fraction;
      if (this.isWalkable(x, z, radius)) return { x, z };
    }
    return { x: fromX, z: fromZ };
  }

  /** True when every cell the segment crosses is walkable (exact grid traversal, no sampling gaps). */
  lineClear(ax: number, az: number, bx: number, bz: number, radius: number): boolean {
    const x0 = (ax - this.minX) / this.cell;
    const z0 = (az - this.minZ) / this.cell;
    const x1 = (bx - this.minX) / this.cell;
    const z1 = (bz - this.minZ) / this.cell;
    let column = Math.floor(x0);
    let row = Math.floor(z0);
    const endColumn = Math.floor(x1);
    const endRow = Math.floor(z1);
    const dx = x1 - x0;
    const dz = z1 - z0;
    const stepX = dx > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;
    const deltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
    const deltaZ = dz === 0 ? Infinity : Math.abs(1 / dz);
    let maxX = dx === 0 ? Infinity : (dx > 0 ? column + 1 - x0 : x0 - column) * deltaX;
    let maxZ = dz === 0 ? Infinity : (dz > 0 ? row + 1 - z0 : z0 - row) * deltaZ;
    const open = (c: number, r: number) => {
      if (c < 0 || r < 0 || c >= this.width || r >= this.height) return false;
      const index = r * this.width + c;
      return !this.blocked[index] && this.clearance[index] - this.half >= radius;
    };
    for (let guard = 0; guard < 4096; guard += 1) {
      if (!open(column, row)) return false;
      if (column === endColumn && row === endRow) return true;
      if (maxX < maxZ) {
        column += stepX;
        maxX += deltaX;
      } else if (maxZ < maxX) {
        row += stepZ;
        maxZ += deltaZ;
      } else {
        if (!open(column + stepX, row) || !open(column, row + stepZ)) return false;
        column += stepX;
        row += stepZ;
        maxX += deltaX;
        maxZ += deltaZ;
      }
    }
    return false;
  }

  /** Valid cell indices for an actor radius, restricted to its reachable region. */
  cellsFor(radius: number, margin = 0.1): Int32Array {
    const key = `${radius.toFixed(2)}:${margin.toFixed(2)}`;
    const cached = this.cellLists.get(key);
    if (cached) return cached;
    const region = radius < 0.3 ? this.regionSmall : this.regionBig;
    const list: number[] = [];
    for (let index = 0; index < this.blocked.length; index += 1) {
      if (!this.blocked[index] && region[index] && this.clearance[index] - this.half >= radius + margin) list.push(index);
    }
    const result = Int32Array.from(list);
    this.cellLists.set(key, result);
    return result;
  }

  randomCell(random: () => number, radius: number, accept?: (point: Vec2) => boolean, attempts = 60): Vec2 | null {
    const cells = this.cellsFor(radius);
    if (!cells.length) return null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const point = this.cellCenter(cells[Math.floor(random() * cells.length)]);
      if (!accept || accept(point)) return point;
    }
    return null;
  }

  /** Valid cell closest to the point, preferring cells for which `score` is lowest. */
  bestCellNear(x: number, z: number, radius: number, within: number, score: (point: Vec2) => number): Vec2 | null {
    const cells = this.cellsFor(radius);
    let best: Vec2 | null = null;
    let bestScore = Infinity;
    for (let index = 0; index < cells.length; index += 1) {
      const point = this.cellCenter(cells[index]);
      if (Math.hypot(point.x - x, point.z - z) > within) continue;
      const value = score(point);
      if (value < bestScore) {
        bestScore = value;
        best = point;
      }
    }
    return best;
  }

  /** Cells on the outer rim of the walkable area, used for entrances and exits. */
  rimCells(radius: number, rimDistance = 2.2): Vec2[] {
    const cells = this.cellsFor(radius);
    const result: Vec2[] = [];
    for (let index = 0; index < cells.length; index += 1) {
      const point = this.cellCenter(cells[index]);
      if (this.distanceToVoid(point.x, point.z, rimDistance + 1) <= rimDistance) result.push(point);
    }
    return result;
  }

  distanceToVoid(x: number, z: number, limit = 6): number {
    const index = this.index(x, z);
    if (index < 0) return 0;
    const column = index % this.width;
    const row = (index - column) / this.width;
    const maxRing = Math.ceil(limit / this.cell);
    for (let ring = 1; ring <= maxRing; ring += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const c = column + dx;
          const r = row + dz;
          if (c < 0 || r < 0 || c >= this.width || r >= this.height || Number.isNaN(this.ground[r * this.width + c])) {
            return ring * this.cell;
          }
        }
      }
    }
    return limit;
  }

  findPath(from: Vec2, to: Vec2, options: PathOptions): Vec2[] | null {
    const radius = options.radius;
    const region = radius < 0.3 ? this.regionSmall : this.regionBig;
    const start = this.nearestWalkable(from.x, from.z, radius, 4, false) ?? this.nearestWalkable(from.x, from.z, radius, 10, true);
    const goal = this.nearestWalkable(to.x, to.z, radius, 12, true);
    if (!start || !goal) return null;
    const startIndex = this.index(start.x, start.z);
    const goalIndex = this.index(goal.x, goal.z);
    if (startIndex < 0 || goalIndex < 0) return null;
    if (startIndex === goalIndex) return [{ x: goal.x, z: goal.z }];

    const count = this.width * this.height;
    const cost = new Float32Array(count).fill(Infinity);
    const previous = new Int32Array(count).fill(-1);
    const closed = new Uint8Array(count);
    const goalColumn = goalIndex % this.width;
    const goalRow = (goalIndex - goalColumn) / this.width;
    const heuristic = (index: number) => {
      const column = index % this.width;
      const row = (index - column) / this.width;
      const dx = Math.abs(column - goalColumn);
      const dz = Math.abs(row - goalRow);
      return (Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz)) * this.cell;
    };
    const avoid = options.avoid;
    const stepCost = (index: number) => {
      let extra = 0;
      if (this.pathMask[index]) extra -= 0.3;
      const clear = this.clearance[index] - this.half - radius;
      if (clear < 0.5) extra += 0.9 * (0.5 - clear) / 0.5;
      if (avoid) {
        const center = this.cellCenter(index);
        const distance = Math.hypot(center.x - avoid.x, center.z - avoid.z);
        if (distance < avoid.radius) extra += 6 * (1 - distance / avoid.radius);
      }
      return 1 + extra;
    };

    this.heapSize = 0;
    cost[startIndex] = 0;
    this.heapPush(heuristic(startIndex), startIndex);
    const limit = options.maxExpansions ?? 30000;
    let expansions = 0;
    let found = false;
    while (this.heapSize > 0 && expansions < limit) {
      const current = this.heapPop();
      if (closed[current]) continue;
      closed[current] = 1;
      expansions += 1;
      if (current === goalIndex) {
        found = true;
        break;
      }
      const column = current % this.width;
      const row = (current - column) / this.width;
      for (let dz = -1; dz <= 1; dz += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dz) continue;
          const c = column + dx;
          const r = row + dz;
          if (c < 0 || r < 0 || c >= this.width || r >= this.height) continue;
          const next = r * this.width + c;
          if (closed[next] || this.blocked[next] || !region[next] || this.clearance[next] - this.half < radius) continue;
          if (dx && dz) {
            const sideA = row * this.width + c;
            const sideB = r * this.width + column;
            if (this.blocked[sideA] || this.blocked[sideB] ||
                this.clearance[sideA] - this.half < radius || this.clearance[sideB] - this.half < radius) continue;
          }
          const candidate = cost[current] + (dx && dz ? SQRT2 : 1) * this.cell * stepCost(next);
          if (candidate < cost[next]) {
            cost[next] = candidate;
            previous[next] = current;
            this.heapPush(candidate + heuristic(next), next);
          }
        }
      }
    }
    if (!found) return null;

    const cells: number[] = [];
    for (let cursor = goalIndex; cursor !== -1; cursor = previous[cursor]) cells.push(cursor);
    cells.reverse();
    let points = cells.map((index) => this.cellCenter(index));
    points[points.length - 1] = { x: goal.x, z: goal.z };
    if (options.smooth !== false) points = this.smooth(points, radius);
    if (points.length > 1) points.shift();
    return points;
  }

  /** Reduces a grid path to the waypoints that matter by keeping only clear sight lines. */
  smooth(points: Vec2[], radius: number): Vec2[] {
    if (points.length <= 2) return points;
    const result: Vec2[] = [points[0]];
    let anchor = 0;
    while (anchor < points.length - 1) {
      let next = Math.min(points.length - 1, anchor + 40);
      while (next > anchor + 1 && !this.lineClear(points[anchor].x, points[anchor].z, points[next].x, points[next].z, radius)) next -= 1;
      result.push(points[next]);
      anchor = next;
    }
    return result;
  }

  toAscii(step = 2): string {
    const lines: string[] = [];
    for (let row = 0; row < this.height; row += step) {
      let line = "";
      for (let column = 0; column < this.width; column += step) {
        const index = row * this.width + column;
        line += Number.isNaN(this.ground[index]) ? " " : this.blocked[index] ? "#" : this.regionBig[index] ? (this.pathMask[index] ? "=" : ".") : this.regionSmall[index] ? "," : "x";
      }
      lines.push(line);
    }
    return lines.join("\n");
  }

  private heapPush(key: number, item: number) {
    if (this.heapSize >= this.heapKeys.length) {
      const keys = new Float32Array(this.heapKeys.length * 2);
      const items = new Int32Array(this.heapItems.length * 2);
      keys.set(this.heapKeys);
      items.set(this.heapItems);
      this.heapKeys = keys;
      this.heapItems = items;
    }
    let child = this.heapSize++;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (this.heapKeys[parent] <= key) break;
      this.heapKeys[child] = this.heapKeys[parent];
      this.heapItems[child] = this.heapItems[parent];
      child = parent;
    }
    this.heapKeys[child] = key;
    this.heapItems[child] = item;
  }

  private heapPop(): number {
    const top = this.heapItems[0];
    const key = this.heapKeys[--this.heapSize];
    const item = this.heapItems[this.heapSize];
    let parent = 0;
    while (true) {
      let child = parent * 2 + 1;
      if (child >= this.heapSize) break;
      if (child + 1 < this.heapSize && this.heapKeys[child + 1] < this.heapKeys[child]) child += 1;
      if (this.heapKeys[child] >= key) break;
      this.heapKeys[parent] = this.heapKeys[child];
      this.heapItems[parent] = this.heapItems[child];
      parent = child;
    }
    this.heapKeys[parent] = key;
    this.heapItems[parent] = item;
    return top;
  }

  private rasterGround(triangles: Float32Array, minY: number, markPath: boolean) {
    for (let index = 0; index < triangles.length; index += 9) {
      const ay = triangles[index + 1];
      const by = triangles[index + 4];
      const cy = triangles[index + 7];
      if (Math.max(ay, by, cy) < minY) continue;
      const lowY = Math.min(ay, by, cy);
      const highY = Math.max(ay, by, cy);
      this.forCellsOverlapping(triangles, index, (cellIndex, cx, cz) => {
        const height = clamp(planeHeight(triangles, index, cx, cz), lowY, highY);
        const existing = this.ground[cellIndex];
        if (Number.isNaN(existing) || height > existing) this.ground[cellIndex] = height;
        if (markPath) this.pathMask[cellIndex] = 1;
      });
    }
  }

  private fillGroundHoles() {
    for (let pass = 0; pass < 2; pass += 1) {
      const fills: Array<[number, number]> = [];
      for (let row = 1; row < this.height - 1; row += 1) {
        for (let column = 1; column < this.width - 1; column += 1) {
          const index = row * this.width + column;
          if (!Number.isNaN(this.ground[index])) continue;
          let total = 0;
          let neighbors = 0;
          for (const offset of [-1, 1, -this.width, this.width]) {
            const value = this.ground[index + offset];
            if (!Number.isNaN(value)) {
              total += value;
              neighbors += 1;
            }
          }
          if (neighbors >= 3) fills.push([index, total / neighbors]);
        }
      }
      fills.forEach(([index, value]) => { this.ground[index] = value; });
    }
  }

  private rasterBlockers(triangles: Float32Array, ground: Float32Array | null, stepHeight: number, headroom: number) {
    for (let index = 0; index < triangles.length; index += 9) {
      const lowY = Math.min(triangles[index + 1], triangles[index + 4], triangles[index + 7]);
      const highY = Math.max(triangles[index + 1], triangles[index + 4], triangles[index + 7]);
      this.forCellsOverlapping(triangles, index, (cellIndex) => {
        if (ground) {
          const base = ground[cellIndex];
          if (Number.isNaN(base)) return;
          if (!(highY > base + stepHeight && lowY < base + headroom)) return;
        }
        this.blocked[cellIndex] = 1;
      });
    }
  }

  private forCellsOverlapping(triangles: Float32Array, offset: number, visit: (index: number, cx: number, cz: number) => void) {
    const ax = triangles[offset];
    const az = triangles[offset + 2];
    const bx = triangles[offset + 3];
    const bz = triangles[offset + 5];
    const cx = triangles[offset + 6];
    const cz = triangles[offset + 8];
    const columnMin = Math.max(0, Math.floor((Math.min(ax, bx, cx) - this.minX) / this.cell));
    const columnMax = Math.min(this.width - 1, Math.floor((Math.max(ax, bx, cx) - this.minX) / this.cell));
    const rowMin = Math.max(0, Math.floor((Math.min(az, bz, cz) - this.minZ) / this.cell));
    const rowMax = Math.min(this.height - 1, Math.floor((Math.max(az, bz, cz) - this.minZ) / this.cell));
    for (let row = rowMin; row <= rowMax; row += 1) {
      for (let column = columnMin; column <= columnMax; column += 1) {
        const x0 = this.minX + column * this.cell;
        const z0 = this.minZ + row * this.cell;
        if (!triangleOverlapsRect(ax, az, bx, bz, cx, cz, x0, z0, x0 + this.cell, z0 + this.cell)) continue;
        visit(row * this.width + column, x0 + this.half, z0 + this.half);
      }
    }
  }

  private computeClearance() {
    const { width, height, clearance, blocked } = this;
    const big = 1e6;
    for (let index = 0; index < clearance.length; index += 1) clearance[index] = blocked[index] ? 0 : big;
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const index = row * width + column;
        if (!clearance[index]) continue;
        let value = clearance[index];
        if (column > 0) value = Math.min(value, clearance[index - 1] + 1);
        if (row > 0) {
          value = Math.min(value, clearance[index - width] + 1);
          if (column > 0) value = Math.min(value, clearance[index - width - 1] + SQRT2);
          if (column < width - 1) value = Math.min(value, clearance[index - width + 1] + SQRT2);
        }
        clearance[index] = value;
      }
    }
    for (let row = height - 1; row >= 0; row -= 1) {
      for (let column = width - 1; column >= 0; column -= 1) {
        const index = row * width + column;
        if (!clearance[index]) continue;
        let value = clearance[index];
        if (column < width - 1) value = Math.min(value, clearance[index + 1] + 1);
        if (row < height - 1) {
          value = Math.min(value, clearance[index + width] + 1);
          if (column < width - 1) value = Math.min(value, clearance[index + width + 1] + SQRT2);
          if (column > 0) value = Math.min(value, clearance[index + width - 1] + SQRT2);
        }
        clearance[index] = value;
      }
    }
    for (let index = 0; index < clearance.length; index += 1) {
      clearance[index] = Math.min(clearance[index], 40) * this.cell;
    }
    // The grid border always counts as void.
    for (let column = 0; column < width; column += 1) {
      clearance[column] = 0;
      clearance[(height - 1) * width + column] = 0;
    }
    for (let row = 0; row < height; row += 1) {
      clearance[row * width] = 0;
      clearance[row * width + width - 1] = 0;
    }
  }

  private computeRegions(mainClearance: number) {
    const count = this.width * this.height;
    const component = new Int32Array(count).fill(-1);
    let best = -1;
    let bestSize = 0;
    let label = 0;
    const stack: number[] = [];
    const flood = (seed: number, threshold: number, mark: (index: number) => void, filter: (index: number) => boolean) => {
      let size = 0;
      stack.length = 0;
      stack.push(seed);
      mark(seed);
      while (stack.length) {
        const current = stack.pop()!;
        size += 1;
        const column = current % this.width;
        const row = (current - column) / this.width;
        const neighbors = [
          column > 0 ? current - 1 : -1,
          column < this.width - 1 ? current + 1 : -1,
          row > 0 ? current - this.width : -1,
          row < this.height - 1 ? current + this.width : -1,
        ];
        for (const next of neighbors) {
          if (next < 0 || !filter(next) || this.clearance[next] - this.half < threshold) continue;
          mark(next);
          stack.push(next);
        }
      }
      return size;
    };
    for (let index = 0; index < count; index += 1) {
      if (this.blocked[index] || component[index] !== -1 || this.clearance[index] - this.half < mainClearance) continue;
      const size = flood(index, mainClearance, (cell) => { component[cell] = label; }, (cell) => !this.blocked[cell] && component[cell] === -1);
      if (size > bestSize) {
        bestSize = size;
        best = label;
      }
      label += 1;
    }
    if (best < 0) return;
    for (let index = 0; index < count; index += 1) if (component[index] === best) this.regionBig[index] = 1;
    // Small animals may also squeeze through narrower gaps connected to the main region.
    const seeds = [];
    for (let index = 0; index < count; index += 1) if (this.regionBig[index]) seeds.push(index);
    stack.length = 0;
    for (const seed of seeds) {
      this.regionSmall[seed] = 1;
      stack.push(seed);
    }
    while (stack.length) {
      const current = stack.pop()!;
      const column = current % this.width;
      const row = (current - column) / this.width;
      for (const next of [
        column > 0 ? current - 1 : -1,
        column < this.width - 1 ? current + 1 : -1,
        row > 0 ? current - this.width : -1,
        row < this.height - 1 ? current + this.width : -1,
      ]) {
        if (next < 0 || this.regionSmall[next] || this.blocked[next] || this.clearance[next] - this.half < 0.2) continue;
        this.regionSmall[next] = 1;
        stack.push(next);
      }
    }
  }
}

function clamp(value: number, low: number, high: number) {
  return value < low ? low : value > high ? high : value;
}

function planeHeight(t: Float32Array, o: number, x: number, z: number): number {
  const ax = t[o], ay = t[o + 1], az = t[o + 2];
  const bx = t[o + 3], by = t[o + 4], bz = t[o + 5];
  const cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
  const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(denominator) < 1e-9) return Math.max(ay, by, cy);
  const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
  const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
  return u * ay + v * by + (1 - u - v) * cy;
}

/** Conservative 2D triangle versus axis-aligned rectangle test (separating axes). */
export function triangleOverlapsRect(
  ax: number, az: number, bx: number, bz: number, cx: number, cz: number,
  x0: number, z0: number, x1: number, z1: number,
): boolean {
  if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1) return false;
  if (Math.max(az, bz, cz) < z0 || Math.min(az, bz, cz) > z1) return false;
  const centerX = (x0 + x1) / 2;
  const centerZ = (z0 + z1) / 2;
  const halfX = (x1 - x0) / 2;
  const halfZ = (z1 - z0) / 2;
  const xs = [ax, bx, cx];
  const zs = [az, bz, cz];
  for (let edge = 0; edge < 3; edge += 1) {
    const next = (edge + 1) % 3;
    const normalX = -(zs[next] - zs[edge]);
    const normalZ = xs[next] - xs[edge];
    if (Math.abs(normalX) < 1e-12 && Math.abs(normalZ) < 1e-12) continue;
    let low = Infinity;
    let high = -Infinity;
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const projection = xs[vertex] * normalX + zs[vertex] * normalZ;
      low = Math.min(low, projection);
      high = Math.max(high, projection);
    }
    const middle = centerX * normalX + centerZ * normalZ;
    const radius = halfX * Math.abs(normalX) + halfZ * Math.abs(normalZ);
    if (high < middle - radius || low > middle + radius) return false;
  }
  return true;
}

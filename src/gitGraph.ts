import type { GitCommit } from "./types";

export interface GraphRow {
  commit: GitCommit;
  /** The column the commit's dot sits in. */
  lane: number;
  /** For each column, the commit it was waiting for on entering this row (null when empty). */
  before: Array<string | null>;
  /** The same on leaving the row. */
  after: Array<string | null>;
  /** The columns this commit's parents continue in. */
  parentLanes: number[];
}

/** Lays commits (newest first) out in columns so branches and merges can be drawn as lines. */
export function layoutGraph(commits: GitCommit[]): GraphRow[] {
  const lanes: Array<string | null> = [];
  const rows: GraphRow[] = [];
  const freeLane = () => {
    const free = lanes.indexOf(null);
    if (free >= 0) return free;
    lanes.push(null);
    return lanes.length - 1;
  };
  for (const commit of commits) {
    const before = [...lanes];
    let lane = lanes.indexOf(commit.hash);
    if (lane < 0) lane = freeLane();
    lanes.forEach((waiting, index) => {
      if (waiting === commit.hash && index !== lane) lanes[index] = null;
    });
    lanes[lane] = null;
    const parentLanes: number[] = [];
    commit.parents.forEach((parent, order) => {
      const existing = lanes.indexOf(parent);
      if (existing >= 0) {
        parentLanes.push(existing);
        return;
      }
      const target = order === 0 ? lane : freeLane();
      lanes[target] = parent;
      parentLanes.push(target);
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    rows.push({ commit, lane, before, after: [...lanes], parentLanes });
  }
  return rows;
}

/** The widest number of columns any row needs. */
export function graphWidth(rows: GraphRow[]): number {
  return rows.reduce((width, row) => Math.max(width, row.before.length, row.after.length, row.lane + 1, ...row.parentLanes.map((lane) => lane + 1)), 1);
}

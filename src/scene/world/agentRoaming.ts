import type { NavGrid, Vec2 } from "../nav/NavGrid";

/** Pick a reachable village-wide destination instead of clustering around the guild house. */
export function agentRoamingDestination(nav: Pick<NavGrid, "randomCell">, random: () => number, position: Vec2, radius: number): Vec2 | null {
  return nav.randomCell(random, radius, (point) => Math.hypot(point.x - position.x, point.z - position.z) >= 5, 60)
    ?? nav.randomCell(random, radius);
}

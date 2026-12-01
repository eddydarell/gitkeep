import type { NavGrid } from "./NavGrid";

const registry = new WeakMap<NavGrid, Map<string, Float32Array>>();

/**
 * Registers solid triangles for one owner (seasonal props, progression buildings…) and re-blocks the grid with
 * everyone's triangles merged, so modules don't overwrite each other's obstacles. Pass null to remove an owner's.
 */
export function setExtraBlockers(nav: NavGrid, owner: string, triangles: Float32Array | null) {
  let owners = registry.get(nav);
  if (!owners) registry.set(nav, owners = new Map());
  if (triangles && triangles.length) owners.set(owner, triangles);
  else owners.delete(owner);
  const parts = [...owners.values()];
  if (!parts.length) {
    nav.reblock(null);
    return;
  }
  const merged = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  nav.reblock(merged);
}

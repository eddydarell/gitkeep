import type { RealmCounters } from "./statsTypes.js";

/** Experience granted per kind of achievement. */
export const XP_TABLE = {
  sessionCompleted: 10,
  agentSpawned: 2,
  commit: 5,
  prMerged: 25,
  reviewGiven: 10,
  raidRepelled: 15,
  dragonSlain: 40,
} as const;

export const MAX_LEVEL = 30;

/** Total XP needed to reach level `n` (level 1 needs none). */
export function xpForLevel(n: number): number {
  if (n <= 1) return 0;
  return Math.round(50 * Math.pow(Math.min(n, MAX_LEVEL), 1.6));
}

export function xpFromCounters(c: RealmCounters): number {
  return c.sessionsCompleted * XP_TABLE.sessionCompleted + c.agentsSpawned * XP_TABLE.agentSpawned + c.commits * XP_TABLE.commit +
    c.prsMerged * XP_TABLE.prMerged + c.reviewsGiven * XP_TABLE.reviewGiven + c.raidsRepelled * XP_TABLE.raidRepelled +
    c.dragonsSlain * XP_TABLE.dragonSlain;
}

export interface LevelInfo {
  level: number;
  /** XP earned since the current level began. */
  xpInto: number;
  /** XP the current level spans; 0 at the maximum level. */
  xpNeeded: number;
  /** 0 to 1 progress through the current level. */
  progress: number;
  maxed: boolean;
}

export function levelInfo(xp: number): LevelInfo {
  const total = Math.max(0, Number.isFinite(xp) ? xp : 0);
  let level = 1;
  while (level < MAX_LEVEL && total >= xpForLevel(level + 1)) level += 1;
  if (level >= MAX_LEVEL) return { level, xpInto: total - xpForLevel(level), xpNeeded: 0, progress: 1, maxed: true };
  const base = xpForLevel(level);
  const span = xpForLevel(level + 1) - base;
  const xpInto = total - base;
  return { level, xpInto, xpNeeded: span, progress: Math.min(1, xpInto / span), maxed: false };
}

export type UnlockKind = "building" | "villagers" | "decoration" | "defender";

export interface Unlock {
  level: number;
  kind: UnlockKind;
  id: string;
  label: string;
  /**
   * building: raised on a new plot of land (the map grows for it); when the map cannot grow it becomes banners and flowers.
   * building / decoration: `node` is a piece of the medieval village kit to clone (or `procedural` names a built-in
   * shape), `near` the landmark to place it by, `count` how many. villagers: `count` more residents. defender:
   * `strength` (fractional bonus) and/or `guards` (extra soldiers answering a raid).
   */
  params: Record<string, string | number | boolean>;
}

export const UNLOCKS: readonly Unlock[] = [
  { level: 2, kind: "decoration", id: "lamp-posts", label: "Lamp posts light the lanes", params: { node: "lamp-post", near: "well", count: 2 } },
  { level: 3, kind: "villagers", id: "villager-1", label: "A new villager moves in", params: { count: 1 } },
  { level: 4, kind: "decoration", id: "flower-beds", label: "Flower beds bloom", params: { node: "flower-planter", near: "tavern", count: 2 } },
  { level: 5, kind: "defender", id: "guard-drill-1", label: "Guards drill: +5% strength", params: { strength: 0.05 } },
  { level: 6, kind: "decoration", id: "banners", label: "Banners fly over the square", params: { procedural: "banner", near: "gate", count: 2 } },
  { level: 7, kind: "building", id: "cottage-guest", label: "A guest cottage on newly cleared land", params: { node: "cottage-small", near: "chapel", count: 1 } },
  { level: 8, kind: "villagers", id: "villager-2", label: "Another villager moves in", params: { count: 1 } },
  { level: 9, kind: "decoration", id: "haystacks", label: "Haystacks in the lane", params: { node: "haystack", near: "windmill", count: 2 } },
  { level: 10, kind: "defender", id: "legionnaire-1", label: "A legionnaire joins the guards", params: { guards: 1, unit: "legionnaire" } },
  { level: 11, kind: "decoration", id: "barrels", label: "Barrels by the tavern", params: { node: "barrel", near: "tavern", count: 3 } },
  { level: 12, kind: "building", id: "market-stall-2", label: "A second market stall on new ground", params: { node: "market-stall", near: "gate", count: 1 } },
  { level: 13, kind: "villagers", id: "villager-3", label: "A family settles in", params: { count: 2 } },
  { level: 14, kind: "defender", id: "guard-drill-2", label: "Guards drill: +10% strength", params: { strength: 0.1 } },
  { level: 15, kind: "decoration", id: "garden", label: "A kitchen garden", params: { node: "flower-planter", near: "cottage-small", count: 3 } },
  { level: 16, kind: "building", id: "cottage-baker", label: "A baker's cottage on new ground", params: { node: "cottage-small", near: "market-stall", count: 1 } },
  { level: 17, kind: "decoration", id: "fence-line", label: "Fences around the green", params: { node: "fence-wood", near: "windmill", count: 3 } },
  { level: 18, kind: "defender", id: "legionnaire-2", label: "A second legionnaire", params: { guards: 1, unit: "legionnaire" } },
  { level: 19, kind: "villagers", id: "villager-4", label: "Travelling merchants settle", params: { count: 1 } },
  { level: 20, kind: "building", id: "watch-annex", label: "A guard house on land beyond the tower", params: { node: "cottage-small", near: "watchtower", count: 1 } },
  { level: 21, kind: "decoration", id: "carts", label: "Wheelbarrows and crates", params: { node: "wheelbarrow", near: "blacksmith", count: 2 } },
  { level: 22, kind: "defender", id: "guard-drill-3", label: "Guards drill: +15% strength", params: { strength: 0.15 } },
  { level: 23, kind: "decoration", id: "banners-2", label: "More banners", params: { procedural: "banner", near: "tavern", count: 3 } },
  { level: 24, kind: "villagers", id: "villager-5", label: "The village grows", params: { count: 2 } },
  { level: 25, kind: "defender", id: "legionnaire-3", label: "A legionnaire squad forms", params: { guards: 2, unit: "legionnaire" } },
  { level: 26, kind: "building", id: "house-manor", label: "A manor house on new estate land", params: { node: "house-two-story", near: "windmill", count: 1 } },
  { level: 27, kind: "decoration", id: "lamp-posts-2", label: "More lamp posts", params: { node: "lamp-post", near: "chapel", count: 3 } },
  { level: 28, kind: "defender", id: "guard-drill-4", label: "Guards drill: +20% strength", params: { strength: 0.2 } },
  { level: 29, kind: "villagers", id: "villager-6", label: "A bustling market town", params: { count: 2 } },
  { level: 30, kind: "decoration", id: "grand-banner", label: "The realm's grand standard", params: { procedural: "banner", near: "well", count: 1, grand: true } },
];

/** A building needs fresh land; this is how many the table asks for. */
export function buildingCount(): number {
  return UNLOCKS.filter(needsLand).length;
}

/** Buildings are only raised on newly added land, so the village never gets crammed. */
export function needsLand(unlock: Unlock): boolean {
  return unlock.kind === "building";
}

/**
 * What a building unlock turns into when the map cannot be enlarged for it: no building, but banners and a decoration
 * near the same landmark, so the reward is still visible without crowding the village.
 */
export function landFallback(unlock: Unlock): Unlock[] {
  const near = String(unlock.params.near ?? "");
  return [
    { level: unlock.level, kind: "decoration", id: `${unlock.id}:banners`, label: `Banners in place of ${unlock.label.toLowerCase()}`, params: { procedural: "banner", near, count: 2 } },
    { level: unlock.level, kind: "decoration", id: `${unlock.id}:flowers`, label: `Flower beds in place of ${unlock.label.toLowerCase()}`, params: { node: "flower-planter", near, count: 2 } },
  ];
}

export function unlocksAt(level: number): Unlock[] {
  return UNLOCKS.filter((unlock) => unlock.level === level);
}

export function unlocksUpTo(level: number): Unlock[] {
  return UNLOCKS.filter((unlock) => unlock.level <= level);
}

/** The next unlocks still to come after `level`, nearest level first. */
export function upcomingUnlocks(level: number, limit = 4): Unlock[] {
  return UNLOCKS.filter((unlock) => unlock.level > level).sort((a, b) => a.level - b.level).slice(0, limit);
}

export interface ProgressEffects {
  /** Total extra residents. */
  villagers: number;
  /** Extra soldiers answering a raid. */
  extraGuards: number;
  /** Multiplier on defender strength (1 = none). */
  defenderStrength: number;
}

export function effectsAt(level: number): ProgressEffects {
  const effects: ProgressEffects = { villagers: 0, extraGuards: 0, defenderStrength: 1 };
  for (const unlock of unlocksUpTo(level)) {
    if (unlock.kind === "villagers") effects.villagers += Number(unlock.params.count ?? 0);
    if (unlock.kind === "defender") {
      effects.extraGuards += Number(unlock.params.guards ?? 0);
      effects.defenderStrength += Number(unlock.params.strength ?? 0);
    }
  }
  return effects;
}

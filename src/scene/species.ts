import type { Agent } from "../types";

export type SpeciesKey =
  | "agent" | "apprentice" | "villager" | "soldier"
  | "cat" | "rat" | "pigeon" | "chicken" | "fox" | "hare" | "bear" | "dragon" | "wolf" | "stag" | "crow" | "butterfly" | "dog" | "owl" | "santa" | "reindeer" | "creature"
  | "dryad" | "elfmage" | "boar" | "colossus" | "frog" | "giantfrog" | "duck" | "cricket" | "prince";

export interface Species {
  key: SpeciesKey;
  /** Standing height in meters. */
  height: number;
  /** Body radius used for collision and path clearance. */
  radius: number;
  walk: number;
  run: number;
  /** Maximum turn rate in radians per second. */
  turn: number;
  /** Speed change in meters per second squared. */
  accel: number;
  /** Which of the actors a mover gives way to; higher goes first. */
  priority: number;
  flyer?: boolean;
}

export const SPECIES: Record<SpeciesKey, Species> = {
  agent: { key: "agent", height: 1.82, radius: 0.34, walk: 1.25, run: 3.4, turn: 5.5, accel: 4, priority: 40 },
  apprentice: { key: "apprentice", height: 1.3, radius: 0.26, walk: 1.3, run: 3.2, turn: 6.5, accel: 5, priority: 38 },
  villager: { key: "villager", height: 1.68, radius: 0.32, walk: 1.1, run: 3.4, turn: 5, accel: 4, priority: 30 },
  soldier: { key: "soldier", height: 1.82, radius: 0.36, walk: 1.3, run: 3.7, turn: 6, accel: 6, priority: 70 },
  cat: { key: "cat", height: 0.62, radius: 0.2, walk: 0.85, run: 3.8, turn: 9, accel: 7, priority: 20 },
  rat: { key: "rat", height: 0.28, radius: 0.12, walk: 0.55, run: 3.1, turn: 12, accel: 9, priority: 10 },
  pigeon: { key: "pigeon", height: 0.45, radius: 0.15, walk: 0.55, run: 2.6, turn: 10, accel: 8, priority: 10 },
  chicken: { key: "chicken", height: 0.48, radius: 0.18, walk: 0.5, run: 2.3, turn: 8, accel: 6, priority: 10 },
  fox: { key: "fox", height: 0.85, radius: 0.28, walk: 0.95, run: 4.2, turn: 8, accel: 7, priority: 25 },
  hare: { key: "hare", height: 0.55, radius: 0.2, walk: 0.65, run: 4.6, turn: 10, accel: 9, priority: 12 },
  bear: { key: "bear", height: 1.8, radius: 0.62, walk: 1.0, run: 3.9, turn: 2.4, accel: 3, priority: 100 },
  dragon: { key: "dragon", height: 2.6, radius: 0.95, walk: 1.3, run: 4.2, turn: 1.8, accel: 3, priority: 100 },
  wolf: { key: "wolf", height: 0.95, radius: 0.3, walk: 1.1, run: 5.2, turn: 6, accel: 7, priority: 90 },
  stag: { key: "stag", height: 1.55, radius: 0.45, walk: 1.0, run: 4.4, turn: 4, accel: 5, priority: 28 },
  crow: { key: "crow", height: 0.45, radius: 0.15, walk: 0.5, run: 2.5, turn: 8, accel: 8, priority: 10, flyer: true },
  butterfly: { key: "butterfly", height: 0.25, radius: 0.1, walk: 0.4, run: 1.5, turn: 8, accel: 4, priority: 1, flyer: true },
  dog: { key: "dog", height: 0.72, radius: 0.24, walk: 1.0, run: 4.2, turn: 8, accel: 7, priority: 22 },
  owl: { key: "owl", height: 0.55, radius: 0.15, walk: 0.5, run: 2.5, turn: 8, accel: 8, priority: 10, flyer: true },
  santa: { key: "santa", height: 1.85, radius: 0.36, walk: 1.15, run: 3, turn: 5, accel: 4, priority: 35 },
  reindeer: { key: "reindeer", height: 1.35, radius: 0.4, walk: 1.0, run: 4, turn: 4, accel: 5, priority: 28 },
  dryad: { key: "dryad", height: 1.76, radius: 0.34, walk: 1.3, run: 3.8, turn: 6, accel: 6, priority: 70 },
  elfmage: { key: "elfmage", height: 1.7, radius: 0.34, walk: 1.2, run: 3.6, turn: 6, accel: 6, priority: 70 },
  boar: { key: "boar", height: 1.05, radius: 0.5, walk: 1.2, run: 5.2, turn: 3.2, accel: 6, priority: 100 },
  colossus: { key: "colossus", height: 3.4, radius: 0.95, walk: 0.9, run: 1.7, turn: 1.3, accel: 2, priority: 100 },
  frog: { key: "frog", height: 0.17, radius: 0.06, walk: 0.35, run: 1.5, turn: 12, accel: 8, priority: 1 },
  giantfrog: { key: "giantfrog", height: 0.3, radius: 0.12, walk: 0.4, run: 1.4, turn: 10, accel: 7, priority: 2 },
  duck: { key: "duck", height: 0.5, radius: 0.12, walk: 0.5, run: 1.4, turn: 8, accel: 5, priority: 3 },
  cricket: { key: "cricket", height: 0.2, radius: 0.05, walk: 0.35, run: 1.8, turn: 14, accel: 9, priority: 1 },
  prince: { key: "prince", height: 1.8, radius: 0.32, walk: 1.1, run: 3.4, turn: 5, accel: 4, priority: 30 },
  creature: { key: "creature", height: 0.7, radius: 0.22, walk: 0.9, run: 3.2, turn: 6, accel: 5, priority: 15 },
};

export function speciesFor(agent: Pick<Agent, "role" | "name" | "kind"> & { apprentice?: boolean; soldier?: boolean }): Species {
  if (agent.kind === "agent") return agent.apprentice ? SPECIES.apprentice : SPECIES.agent;
  const identity = `${agent.role} ${agent.name}`.toLowerCase();
  if (agent.kind === "villager") {
    if (/\bfrog prince\b/.test(identity)) return SPECIES.prince;
    if (identity.includes("dryad")) return SPECIES.dryad;
    if (identity.includes("elf mage")) return SPECIES.elfmage;
    return agent.soldier || identity.includes("soldier") ? SPECIES.soldier : SPECIES.villager;
  }
  if (identity.includes("colossus")) return SPECIES.colossus;
  if (/\bboar\b/.test(identity)) return SPECIES.boar;
  if (identity.includes("giant frog")) return SPECIES.giantfrog;
  if (/\bfrog\b/.test(identity)) return SPECIES.frog;
  if (/\bduck\b/.test(identity)) return SPECIES.duck;
  if (/\bcricket\b/.test(identity)) return SPECIES.cricket;
  if (identity.includes("santa")) return SPECIES.santa;
  if (/\bdog\b/.test(identity)) return SPECIES.dog;
  if (/\bowl\b/.test(identity)) return SPECIES.owl;
  if (identity.includes("bear")) return SPECIES.bear;
  if (identity.includes("dragon")) return SPECIES.dragon;
  if (/\bwolf\b/.test(identity)) return SPECIES.wolf;
  if (identity.includes("stag") || identity.includes("deer")) return SPECIES.stag;
  if (identity.includes("fox")) return SPECIES.fox;
  if (identity.includes("rabbit") || identity.includes("hare")) return SPECIES.hare;
  if (identity.includes("cat")) return SPECIES.cat;
  if (identity.includes("rat")) return SPECIES.rat;
  if (identity.includes("pigeon")) return SPECIES.pigeon;
  if (identity.includes("chicken") || identity.includes("hen")) return SPECIES.chicken;
  if (identity.includes("crow") || identity.includes("bird")) return SPECIES.crow;
  if (identity.includes("butterfly")) return SPECIES.butterfly;
  return SPECIES.creature;
}

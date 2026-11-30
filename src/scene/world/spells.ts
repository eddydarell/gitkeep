import type { SoundCue } from "./context";

export type SpellKind = "arcane" | "frost" | "lightning";

export interface SpellSpec {
  label: string;
  color: number;
  cue: SoundCue;
  /** Damage range dealt to a raider. */
  damage: [number, number];
  /** Metres per second for projectile spells; lightning strikes instantly. */
  speed: number;
}

export const SPELLS: Record<SpellKind, SpellSpec> = {
  arcane: { label: "Arcane orb", color: 0xb06bff, cue: "spellArcane", damage: [6, 9], speed: 13 },
  frost: { label: "Frost shard", color: 0x7fd6ff, cue: "spellFrost", damage: [5, 8], speed: 20 },
  lightning: { label: "Lightning", color: 0xfff3a0, cue: "spellLightning", damage: [8, 12], speed: 0 },
};

const WEIGHTS: Record<"boar" | "colossus", Record<SpellKind, number>> = {
  boar: { arcane: 0.3, frost: 0.45, lightning: 0.25 },
  colossus: { arcane: 0.35, frost: 0.25, lightning: 0.4 },
};

/** Chooses a spell for a mage; frost favours the fast boar, lightning the colossus. */
export function pickSpell(random: () => number, target: "boar" | "colossus"): SpellKind {
  const weights = WEIGHTS[target];
  let roll = random();
  for (const kind of Object.keys(weights) as SpellKind[]) {
    roll -= weights[kind];
    if (roll <= 0) return kind;
  }
  return "arcane";
}

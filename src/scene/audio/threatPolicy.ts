import type { SoundCue } from "../world/context";

/**
 * While the village is under attack only the sounds of the fight are heard: the dog, the bear,
 * the dragon, the soldiers and the villagers' screams. Everything else (squeaks, meows, bells ...) is silent.
 */
const HEARD_DURING_ATTACK: ReadonlySet<SoundCue> = new Set<SoundCue>([
  "bark", "barkLong",
  "growl",
  "roar", "flame", "crystalBreath", "wolfGrowl",
  "deploy", "attack", "swing", "hurt", "scream", "arrow",
  "screamMale", "screamFemale",
  "spellArcane", "spellFrost", "spellLightning", "boar", "colossus", "thunder", "bell",
]);

export function shouldPlayDuringAttack(cue: SoundCue): boolean {
  return HEARD_DURING_ATTACK.has(cue);
}

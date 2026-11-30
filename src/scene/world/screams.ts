import type { Agent } from "../../types";
import { assetForAgent } from "../AssetRegistry";
import type { SoundCue } from "./context";

/** How close to the danger a running villager still screams. A little under the distance at which they feel safe. */
export const SCREAM_REACH = { dragon: 11, bear: 8, wolf: 8 } as const;

/** Shortest gap between any two villager screams, so a crowd never turns into a wall of noise. */
export const SCREAM_GAP = 0.55;

export interface ScreamInput {
  kind: Agent["kind"];
  soldier?: boolean;
  worldActor: boolean;
  mode: string;
  moving: boolean;
  /** Ground distance to the threat. */
  distance: number;
  threat: "bear" | "dragon" | "wolf";
}

/** Villagers scream while they run from danger, and fall quiet once they are far enough away. */
export function shouldVillagerScream(input: ScreamInput): boolean {
  if (input.kind !== "villager" || input.soldier || input.worldActor) return false;
  if (input.mode !== "fleeing" || !input.moving) return false;
  return input.distance <= SCREAM_REACH[input.threat];
}

/** The voice follows the model: the baker's older woman screams with a woman's voice. */
export function screamCue(agent: Agent): SoundCue {
  return assetForAgent(agent).includes("older-woman") ? "screamFemale" : "screamMale";
}

import type * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor, Locomotion, WildlifeKind } from "../actors/Actor";
import type { Labels } from "../fx/Labels";
import type { Particles, Slashes } from "../fx/Particles";
import type { NavGrid, Vec2 } from "../nav/NavGrid";

export type SoundCue = "jingle" | "hohoho" | "bark" | "barkLong" | "growl" | "roar" | "flame" | "crystalBreath" | "wolfGrowl" | "meow" | "chirp" | "cluck"
  | "squeak" | "crow" | "wings" | "owl" | "howl" | "swing" | "attack" | "scream" | "screamMale" | "screamFemale" | "hurt" | "deploy" | "arrow"
  | "spellArcane" | "spellFrost" | "spellLightning" | "boar" | "colossus" | "thunder"
  | "bell" | "ribbit" | "quack" | "lute" | "girlChuckle" | "fire";

export interface Puddle {
  x: number;
  z: number;
  radius: number;
}

export interface SpawnOptions {
  wildlife?: WildlifeKind;
  permanent?: boolean;
  lifetime?: number;
  position?: Vec2;
  mode?: Actor["mode"];
  airborne?: boolean;
  soldier?: boolean;
  apprentice?: boolean;
  parentActorId?: string;
  /** Fade the actor in rather than popping it into existence. */
  fadeIn?: boolean;
}

export interface WorldContext {
  nav: NavGrid;
  loco: Locomotion;
  scene: THREE.Scene;
  actors: Map<string, Actor>;
  /** Villagers who have gone indoors; their actor may still be walking home. */
  readonly sleepingResidents: readonly string[];
  sparks: Particles;
  flames: Particles;
  smoke: Particles;
  slashes: Slashes;
  labels: Labels;
  now(): number;
  random(): number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** The village's centre of activity as a walkable point. */
  center: Vec2;
  /** Current camera position, used by clicked characters that face the viewer. */
  cameraPosition: Vec2;
  landmark(name: string): Vec2 | null;
  /** A walkable entrance on the map's rim, away from the given point if provided. */
  rimEntry(radius: number, awayFrom?: Vec2): Vec2 | null;
  /** The rim point closest to the given position, for visitors leaving. */
  rimExit(from: Vec2, radius: number): Vec2 | null;
  spawn(agent: Agent, options?: SpawnOptions): Actor;
  /** Removes an actor, optionally fading out first. */
  remove(actor: Actor, options?: { fade?: number; respawnAfter?: number }): void;
  /** Knocks an actor down and removes it; civilians respawn later. */
  knockDown(actor: Actor): void;
  shake(amount: number): void;
  oneShot(actor: Actor, clip: string, speed?: number): void;
  worldHeight(x: number, z: number, fallback?: number): number;
  /** Plays a short sound; a position makes it quieter the further it is from the camera. */
  sound(cue: SoundCue, at?: Vec2): void;
  /** Scorches the oaks caught in a fire breath: from `origin` along the flat direction `forward`, out to `reach`. */
  scorchTrees(origin: THREE.Vector3, forward: THREE.Vector3, reach: number): void;
  /** Starts Santa's sleigh fly-by; false if one is already under way. */
  launchSleigh(): boolean;
  readonly sleighActive: boolean;
  /** Where the rain has pooled; empty when it is dry. */
  readonly puddles: ReadonlyArray<Puddle>;
  readonly raining: boolean;
  /** Whether the village is in its snowy Christmas season. */
  readonly snowy: boolean;
  readonly weatherStationVisible?: boolean;
  /** 0 to 1: how wet the ground still is (puddles linger after the rain). */
  readonly wetness: number;
  readonly phase: "day" | "night";
  /** True while a bear, dragon, boar or colossus is attacking. */
  readonly underAttack: boolean;
  /** Registers a per-frame module (called with simulation delta seconds and time); returns an unsubscribe. */
  addUpdater(updater: { update(delta: number, now: number): void; dispose?(): void }): void;
  /** Called when an agent's run finishes; `at` is the agent's position. */
  onOutcome(listener: (outcome: "success" | "failure", at: Vec2, agent: Agent) => void): void;
  /** Called for a click on the village; return true to consume it. `actor` is whoever was clicked, `ground` where the click landed on the ground. */
  onClick(handler: (click: { actor: Actor | null; ground: Vec2 | null; entityId: string | null }) => boolean): void;
  /** Makes an object (and its children) respond to clicks; give it `userData.entityId`. Pass false to stop. */
  setClickable(object: THREE.Object3D, on: boolean): void;
  /** Lowers the background music while something (a bard) is playing; call again with false to restore it. */
  duckMusic(on: boolean): void;
  /** Starts a camera-facing speech bubble above an actor. */
  say(actor: Actor, text: string, ms?: number, maxChars?: number): void;
}

export type ThreatKind = "bear" | "dragon" | "boar" | "colossus" | "wolf";

export interface Threat {
  actor: Actor;
  kind: ThreatKind;
}

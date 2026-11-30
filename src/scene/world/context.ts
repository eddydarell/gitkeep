import type * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor, Locomotion, WildlifeKind } from "../actors/Actor";
import type { Labels } from "../fx/Labels";
import type { Particles, Slashes } from "../fx/Particles";
import type { NavGrid, Vec2 } from "../nav/NavGrid";

export type SoundCue = "jingle" | "hohoho" | "bark" | "barkLong" | "growl" | "roar" | "flame" | "meow" | "chirp" | "cluck"
  | "squeak" | "crow" | "wings" | "owl" | "howl" | "swing" | "attack" | "scream" | "screamMale" | "screamFemale" | "hurt" | "deploy" | "arrow";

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
  /** Starts Santa's sleigh fly-by; false if one is already under way. */
  launchSleigh(): boolean;
  readonly sleighActive: boolean;
}

export interface Threat {
  actor: Actor;
  kind: "bear" | "dragon";
}

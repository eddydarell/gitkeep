import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import type { Actor } from "../src/scene/actors/Actor.js";
import { Ecology, type WildlifeTrigger } from "../src/scene/world/Ecology.js";
import type { Combat } from "../src/scene/world/Combat.js";
import type { DragonController } from "../src/scene/world/Dragon.js";
import type { WorldContext } from "../src/scene/world/context.js";

function fixture() {
  const actors = new Map<string, Actor>();
  const changes: Array<[boolean, string | null]> = [];
  let stops = 0;
  const ctx = {
    actors, now: () => 100, random: () => 0.5, onClick: () => undefined,
    center: { x: 0, z: 0 }, landmark: () => ({ x: 0, z: 0 }), rimEntry: () => ({ x: 1, z: 1 }),
    nav: { randomCell: () => ({ x: 0, z: 0 }) }, loco: { route: () => true }, sound: () => undefined,
    spawn: (agent: { id: string }, options: { wildlife: string; mode: string }) => {
      const actor = { id: agent.id, worldActor: true, wildlife: options.wildlife, mode: options.mode, object: new THREE.Group(), species: { walk: 1, radius: 0.3 } } as unknown as Actor;
      actors.set(actor.id, actor); return actor;
    },
    remove: (actor: Actor) => { actor.disposed = true; actors.delete(actor.id); },
  } as unknown as WorldContext;
  const combat = { setGuardPool: () => undefined, stop: () => { stops++; } } as unknown as Combat;
  const ecology = new Ecology(ctx, combat, {} as DragonController, (active, kind) => changes.push([active, kind]));
  ecology.started = true;
  return { ecology, actors, changes, stops: () => stops };
}

test("peaceful mode blocks manual and scheduled hostile encounters, but allows friendly wildlife", () => {
  const { ecology, actors } = fixture();
  ecology.setPeaceful(true);
  for (const kind of ["bear", "dragon", "wolves", "boar", "colossus", "attacker"] as WildlifeTrigger[]) assert.equal(ecology.trigger(kind), false, kind);
  // Automatic schedules call these same entry points directly.
  const automatic = ecology as unknown as { beginBear(): boolean; beginDragon(): boolean; beginWolfPack(): boolean; beginRaider(): boolean };
  assert.equal(automatic.beginBear(), false);
  assert.equal(automatic.beginDragon(), false);
  assert.equal(automatic.beginWolfPack(), false);
  assert.equal(automatic.beginRaider(), false);
  assert.equal(ecology.trigger("rats"), true);
  assert.equal(actors.size, 4);
  ecology.setPeaceful(false);
  assert.equal(ecology.trigger("bear"), true);
});

test("enabling peaceful mode ends a current fight and removes all attackers without removing friendly wildlife", () => {
  const { ecology, actors, changes, stops } = fixture();
  const actor = (kind: string) => ({ id: kind, worldActor: true, wildlife: kind, object: new THREE.Group() }) as unknown as Actor;
  for (const kind of ["bear", "dragon", "wolf", "boar", "colossus", "rabbit"]) actors.set(kind, actor(kind));
  ecology.threat = actors.get("bear")!;
  ecology.setPeaceful(true);
  assert.equal(ecology.threat, null);
  assert.deepEqual([...actors.keys()], ["rabbit"]);
  assert.equal(stops(), 1);
  assert.deepEqual(changes, [[false, null]]);
  ecology.setPeaceful(true);
  assert.equal(stops(), 1);
});

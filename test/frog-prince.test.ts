import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { speciesFor } from "../src/scene/species.js";
import type { Actor } from "../src/scene/actors/Actor.js";
import { FrogPrince, PRINCE_ID, PRINCE_TOTAL_SECONDS, ASCEND_HEIGHT, ASCEND_SECONDS, THANKS_LINES, WAVE_SECONDS, princeTimeline } from "../src/scene/world/FrogPrince.js";
import type { WorldContext } from "../src/scene/world/context.js";

function fixture(raining = true) {
  const clock = { now: 0 };
  const actors = new Map<string, Actor>();
  const said: string[] = [];
  const removed: Array<{ id: string; fade?: number }> = [];
  const sounds: string[] = [];
  let click: ((c: { actor: Actor | null; ground: null; entityId: string | null }) => boolean) | undefined;
  const scene = new THREE.Scene();
  const ctx = {
    now: () => clock.now, random: () => 0.3, raining, scene, actors, cameraPosition: { x: 5, z: 5 },
    onClick: (handler: typeof click) => { click = handler; },
    sound: (cue: string) => sounds.push(cue),
    say: (_a: Actor, text: string) => said.push(text),
    sparks: { emit: () => undefined, burst: () => undefined },
    remove: (actor: Actor, options?: { fade?: number }) => { removed.push({ id: actor.id, fade: options?.fade }); if (!options?.fade) { actor.disposed = true; actors.delete(actor.id); } },
    spawn: (agent: { id: string; role: string }, options: { position: { x: number; z: number }; mode: string }) => {
      const actor = {
        id: agent.id, role: agent.role, kind: "villager", mode: options.mode, disposed: false, fadeTarget: 1, fade: 1, moving: false,
        object: new THREE.Group(), tilt: new THREE.Group(), species: { height: 1.8, radius: 0.3 }, body: null, rig: null,
      } as unknown as Actor;
      actor.object.position.set(options.position.x, 0, options.position.z);
      actors.set(agent.id, actor);
      return actor;
    },
  } as unknown as WorldContext;
  const addFrog = (id: string, x: number) => {
    const frog = { id, wildlife: "frog", mode: "puddle", disposed: false, fadeTarget: 1, fade: 1, object: new THREE.Group() } as unknown as Actor;
    frog.object.position.set(x, 0, 0);
    actors.set(id, frog);
    return frog;
  };
  const prince = new FrogPrince(ctx);
  const step = (to: number, dt = 0.1) => { while (clock.now < to) { clock.now = Math.round((clock.now + dt) * 1000) / 1000; prince.update(dt, clock.now); } };
  return { prince, ctx, clock, actors, said, removed, sounds, addFrog, step, click: (actor: Actor | null) => click?.({ actor, ground: null, entityId: actor?.id ?? null }) ?? false, scene };
}

test("the prince uses the apollo model at a human height", () => {
  assert.equal(assetForAgent({ id: PRINCE_ID, name: "Frog Prince", role: "Frog prince", kind: "villager" } as never), "/models/apollo-base.glb");
  assert.equal(speciesFor({ name: "Frog Prince", role: "Frog prince", kind: "villager" }).key, "prince");
});

test("the timeline waves, then rises into light, and ends with the light gone", () => {
  assert.equal(princeTimeline(1).stage, "wave");
  assert.equal(princeTimeline(1).lift, 0);
  assert.equal(princeTimeline(WAVE_SECONDS + 0.1).stage, "ascend");
  assert.ok(princeTimeline(WAVE_SECONDS + ASCEND_SECONDS / 2).lift > 0);
  assert.equal(princeTimeline(WAVE_SECONDS + ASCEND_SECONDS).lift, ASCEND_HEIGHT);
  assert.ok(princeTimeline(WAVE_SECONDS + 1).light > 0.9);
  assert.ok(princeTimeline(0.05).light > 0.5, "a flash marks the transformation");
  assert.equal(princeTimeline(PRINCE_TOTAL_SECONDS).light, 0);
  let last = -1;
  for (let age = WAVE_SECONDS; age <= WAVE_SECONDS + ASCEND_SECONDS; age += 0.1) {
    const { lift } = princeTimeline(age);
    assert.ok(lift >= last);
    last = lift;
  }
});

test("only the enchanted frog is picked, and only while it rains", () => {
  const dry = fixture(false);
  dry.addFrog("frog-1", 0);
  dry.step(2);
  assert.equal(dry.prince.enchanted, null);

  const wet = fixture(true);
  const a = wet.addFrog("frog-1", 0);
  const b = wet.addFrog("frog-2", 1);
  wet.step(1);
  const chosen = wet.prince.enchanted!;
  assert.ok(chosen === a || chosen === b);
  assert.equal(chosen.object.children.length, 1, "has a generous invisible click target");
  const other = chosen === a ? b : a;
  assert.equal(wet.click(other), true);
  assert.deepEqual(wet.sounds, ["ribbit"]);
  assert.equal(wet.prince.active, false);
});

test("clicking the enchanted frog turns it into a waving prince who thanks you, rises and vanishes", () => {
  const f = fixture();
  const frog = f.addFrog("frog-1", 2);
  f.step(1);
  assert.equal(f.prince.enchanted, frog);
  assert.equal(f.click(frog), true);
  assert.equal(frog.disposed, true);
  const prince = f.actors.get(PRINCE_ID)!;
  assert.ok(prince);
  assert.equal(prince.immune, true);
  assert.equal(prince.object.position.x, 2);
  assert.ok(f.sounds.includes("jingle"));
  assert.equal(f.scene.children.length, 1, "the light is in the scene");

  f.step(2);
  assert.equal(f.said.length, 1);
  assert.ok(THANKS_LINES.includes(f.said[0]));
  assert.ok(f.said[0].length <= 150);
  assert.equal(prince.tilt.position.y, 0);
  assert.equal(f.click(prince), true, "clicks on the prince are ignored");

  f.step(1 + WAVE_SECONDS + ASCEND_SECONDS * 0.7);
  assert.ok(prince.tilt.position.y > 0.5);
  assert.equal(prince.labelLift, prince.tilt.position.y);
  assert.ok(f.removed.some((entry) => entry.id === PRINCE_ID && entry.fade), "he dissolves while rising");

  f.step(1 + PRINCE_TOTAL_SECONDS + 0.5);
  assert.equal(f.prince.active, false);
  assert.equal(f.scene.children.length, 0, "the light is cleaned up");
  assert.equal(f.said.length, 1, "he speaks only once");
});

test("a new frog is enchanted only after a pause, and rain ending removes the glint", () => {
  const f = fixture();
  const frog = f.addFrog("frog-1", 0);
  f.step(1);
  f.click(frog);
  f.step(PRINCE_TOTAL_SECONDS + 0.2);
  f.addFrog("frog-2", 1);
  f.step(PRINCE_TOTAL_SECONDS + 5);
  assert.equal(f.prince.enchanted, null);
  f.step(PRINCE_TOTAL_SECONDS + 30);
  assert.ok(f.prince.enchanted);
  (f.ctx as { raining: boolean }).raining = false;
  f.step(PRINCE_TOTAL_SECONDS + 31);
  assert.equal(f.prince.enchanted, null);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import type { Actor } from "../src/scene/actors/Actor.js";
import { Combat } from "../src/scene/world/Combat.js";
import { NightWatch } from "../src/scene/world/NightWatch.js";
import { progressState } from "../src/scene/world/progressState.js";
import type { WorldContext } from "../src/scene/world/context.js";
import type { Agent } from "../src/types.js";

function fixture() {
  const clock = { now: 10 };
  const actors = new Map<string, Actor>();
  const routes: string[] = [];
  const spoken: Array<{ actor: Actor; text: string }> = [];
  let onClick: ((click: { actor: Actor | null; ground: null; entityId: string | null }) => boolean) | undefined;
  const spawn = (agent: Agent) => {
    const actor = {
      id: agent.id, mode: "roaming", disposed: false, moving: false, soldier: true, nextDecisionAt: 0,
      object: new THREE.Group(), tilt: new THREE.Group(), species: { radius: 0.3 }, faceTarget: null,
    } as unknown as Actor;
    actors.set(agent.id, actor);
    return actor;
  };
  const ctx = {
    now: () => clock.now,
    random: () => 0.5,
    center: { x: 0, z: 0 },
    landmark: () => ({ x: 0, z: 0 }),
    sound: () => undefined,
    onClick: (handler: typeof onClick) => { onClick = handler; },
    say: (actor: Actor, text: string) => { spoken.push({ actor, text }); },
    cameraPosition: { x: 5, z: 5 },
    raining: false,
    sleepingResidents: [] as string[],
    wetness: 0,
    underAttack: false,
    sparks: { burst: () => undefined },
    flames: { emit: () => undefined },
    nav: { bestCellNear: () => ({ x: 1, z: 1 }) },
    loco: {
      occupied: () => false,
      stop: (actor: Actor) => { actor.moving = false; },
      freeSpot: () => ({ x: 0, z: 0 }),
      route: (actor: Actor) => { routes.push(actor.id); return true; },
    },
    spawn,
    actors,
    remove: (actor: Actor) => { actor.disposed = true; actors.delete(actor.id); },
  } as unknown as WorldContext;
  const watch = new NightWatch(ctx);
  const combat = new Combat(ctx);
  combat.setGuardPool(watch);
  const enemy = (wildlife: string) => ({
    id: `${wildlife}-1`, wildlife, disposed: false, airborne: false, mode: "incursion", species: { radius: 0.4 },
    object: new THREE.Group(),
  }) as unknown as Actor;
  const click = (actor: Actor) => onClick?.({ actor, ground: null, entityId: actor.id }) ?? false;
  return { clock, actors, routes, watch, combat, enemy, spoken, click, ctx };
}

const patrol = (actors: Map<string, Actor>) => [...actors.values()].filter((actor) => actor.id.startsWith("night-guard"));

test("clicking a patrolling guard pauses them and produces a weather report", () => {
  const { actors, watch, spoken, click, ctx } = fixture();
  watch.begin();
  const guard = patrol(actors)[0];
  guard.moving = true;
  Object.assign(ctx, { random: () => 0.3, raining: true });
  assert.equal(click(guard), true);
  assert.equal(guard.moving, false);
  assert.equal(guard.faceTarget, ctx.cameraPosition);
  assert.equal(spoken[0]?.actor, guard);
  assert.match(spoken[0]?.text ?? "", /rain.*puddles/i);
});

test("a guard counts sleeping residents without counting someone walking home twice", () => {
  const { actors, watch, spoken, click, ctx } = fixture();
  watch.begin();
  const resident = { id: "baker", kind: "villager", mode: "leaving", disposed: false } as unknown as Actor;
  actors.set(resident.id, resident);
  Object.assign(ctx, { sleepingResidents: ["baker", "scribe"], random: () => 0.5 });
  assert.equal(click(patrol(actors)[0]), true);
  assert.match(spoken[0]?.text ?? "", /2 residents/);
});

test("night guards join the fight against wolves instead of patrolling on", () => {
  const { actors, watch, combat, enemy } = fixture();
  watch.begin();
  assert.equal(patrol(actors).length, 3);
  combat.start(enemy("wolf"));
  const guards = patrol(actors);
  assert.ok(guards.every((guard) => guard.mode === "fighting" && guard.fight?.role === "melee"));
  assert.equal([...actors.keys()].filter((id) => id.startsWith("village-guard")).length, 0, "no extra guards are needed");
});

test("realm level extra guards are spawned on top of the watch", () => {
  const { actors, watch, combat, enemy } = fixture();
  progressState.extraGuards = 2;
  try {
    watch.begin();
    combat.start(enemy("wolf"));
    assert.equal([...actors.keys()].filter((id) => id.startsWith("village-guard")).length, 2);
  } finally {
    progressState.extraGuards = 0;
  }
});

test("when the attack ends the watch goes back to patrolling, including a guard who was knocked down", () => {
  const { actors, watch, combat, enemy, clock } = fixture();
  watch.begin();
  combat.start(enemy("wolf"));
  const [first] = patrol(actors);
  combat.knock(first, new THREE.Vector3(3, 0, 0), 4, 5);
  assert.equal(first.fight?.phase, "stunned");
  combat.stop();
  const guards = patrol(actors);
  assert.equal(guards.length, 3);
  assert.ok(guards.every((guard) => guard.mode === "roaming" && guard.fight === undefined && !guard.archer));
  assert.ok(guards.every((guard) => guard.nextDecisionAt > clock.now));
  assert.equal(guards.every((guard) => guard.tilt.rotation.x === 0), true);
});

test("a lent guard is not sent home by dawn until the fight ends", () => {
  const { actors, watch, combat, enemy, routes } = fixture();
  watch.begin();
  combat.start(enemy("wolf"));
  watch.end();
  assert.equal(routes.length, 0);
  assert.ok(patrol(actors).every((guard) => guard.mode === "fighting"));
  combat.stop();
  assert.ok(patrol(actors).every((guard) => guard.mode === "leaving"));
  assert.equal(routes.length, 3);
});

test("rain brings a dryad watch that answers raiders with the matching roles", () => {
  const { actors, watch, combat, enemy } = fixture();
  watch.setGrove(true);
  watch.begin();
  const roles = () => patrol(actors).map((guard) => guard.fight?.role);
  combat.setPack([enemy("boar")]);
  combat.start(enemy("boar"));
  assert.deepEqual(roles(), ["hunter", "hunter", "mage"]);
  combat.stop();
  assert.ok(patrol(actors).every((guard) => guard.mode === "roaming"));
});

test("a watch restarted during a fight does not take the old guards back", () => {
  const { actors, watch, combat, enemy } = fixture();
  watch.begin();
  combat.start(enemy("wolf"));
  watch.end();
  watch.begin();
  combat.stop();
  const old = patrol(actors).filter((guard) => guard.id <= "night-guard-3");
  assert.ok(old.every((guard) => guard.mode === "leaving"));
});

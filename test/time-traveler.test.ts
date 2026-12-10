import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import type { Actor } from "../src/scene/actors/Actor.js";
import { TimeTraveler, LOST_LINES } from "../src/scene/world/TimeTraveler.js";
import { timePortal } from "../src/scene/fx/TimePortal.js";

function actor(foreign = true): Actor {
  return {
    id: "visitor", kind: "agent", foreign, mode: "roaming", disposed: false,
    object: new THREE.Group(), tilt: new THREE.Group(), phase: 0, moving: false,
  } as Actor;
}

function setup() {
  const lines: string[] = [];
  const routes: Array<{ x: number; z: number }> = [];
  const traveler = new TimeTraveler({
    random: () => 0.5,
    say: (_actor, line) => lines.push(line),
    freeSpot: (target) => target,
    route: (_actor, target, onArrive) => { routes.push(target); onArrive(); return true; },
  });
  return { traveler, lines, routes };
}

test("foreign agents look around, pace nearby and occasionally speak about being lost", () => {
  const { traveler, lines, routes } = setup();
  const visitor = actor();
  traveler.update(visitor, "working", 0);
  traveler.update(visitor, "working", 2);
  assert.ok(visitor.faceTarget);
  assert.notEqual(visitor.tilt.rotation.y, 0);
  traveler.update(visitor, "working", 5);
  traveler.update(visitor, "working", 7);
  assert.equal(routes.length, 1);
  assert.ok(Math.hypot(routes[0].x, routes[0].z) <= 4);
  assert.equal(lines.length, 1);
  assert.ok(LOST_LINES.includes(lines[0]));
  traveler.update(visitor, "working", 8);
  assert.equal(lines.length, 1);
  traveler.update(visitor, "working", 45);
  assert.equal(lines.length, 2);
  assert.notEqual(lines[0], lines[1]);
});

test("local agents never pace or speak like visitors, and changing realms clears the pose", () => {
  const { traveler, lines, routes } = setup();
  const local = actor(false);
  traveler.update(local, "idle", 100);
  assert.deepEqual(lines, []);
  assert.deepEqual(routes, []);
  const visitor = actor();
  traveler.update(visitor, "idle", 0);
  traveler.update(visitor, "idle", 2);
  visitor.foreign = false;
  traveler.update(visitor, "idle", 100);
  assert.equal(visitor.tilt.rotation.y, 0);
  assert.equal(visitor.tilt.rotation.z, 0);
  assert.equal(visitor.faceTarget, null);
});

test("visitors do not interrupt permission, movement, greetings or departures to pace", () => {
  const { traveler, routes, lines } = setup();
  const visitor = actor();
  traveler.update(visitor, "idle", 0);
  visitor.moving = true;
  traveler.update(visitor, "working", 10);
  visitor.moving = false;
  traveler.update(visitor, "permission", 12);
  visitor.greet = { kind: "wave", startedAt: 12, until: 30, up: false };
  traveler.update(visitor, "idle", 15);
  visitor.greet = undefined;
  visitor.mode = "leaving";
  traveler.update(visitor, "idle", 40);
  assert.equal(routes.length, 0);
  assert.equal(lines.length, 1);
});

test("visitor speech is throttled across the village", () => {
  const { traveler, lines } = setup();
  const first = actor();
  const second = actor();
  traveler.update(first, "idle", 0);
  traveler.update(second, "idle", 0);
  traveler.update(first, "idle", 7);
  traveler.update(second, "idle", 7);
  assert.equal(lines.length, 1);
  traveler.update(second, "idle", 15);
  assert.equal(lines.length, 2);
});

test("time portal opens, remains briefly after disappearance and cleans itself up", () => {
  const layer = new THREE.Group();
  const effect = timePortal(layer, new THREE.Vector3(1, 0, 2), 0, 1.8, { emit: () => undefined }, () => false);
  assert.equal(layer.children.length, 1);
  assert.equal(effect.update(0.35), true);
  assert.equal(effect.update(1.0), true);
  assert.equal(effect.update(0.9), false);
  effect.dispose();
  assert.equal(layer.children.length, 0);
});

test("time portal closes promptly when a departing agent returns", () => {
  const layer = new THREE.Group();
  let cancelled = false;
  const effect = timePortal(layer, new THREE.Vector3(), 0, 1.8, { emit: () => undefined }, () => cancelled);
  effect.update(0.4);
  cancelled = true;
  assert.equal(effect.update(0.01), true);
  assert.equal(effect.update(0.31), false);
  effect.dispose();
  assert.equal(layer.children.length, 0);
});

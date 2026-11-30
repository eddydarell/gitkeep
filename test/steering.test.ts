import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { angleDifference, approach, turnToward } from "../src/scene/actors/Actor.js";
import { aimBone } from "../src/scene/agents/poses.js";
import { SPECIES, speciesFor } from "../src/scene/species.js";

test("turning is limited by rate and takes the short way round", () => {
  assert.ok(Math.abs(angleDifference(0.1, Math.PI * 2 - 0.1) - 0.2) < 1e-9);
  assert.ok(Math.abs(turnToward(0, Math.PI, 0.3) - 0.3) < 1e-9);
  assert.ok(Math.abs(turnToward(0, -Math.PI + 0.1, 0.3) + 0.3) < 1e-9);
  assert.equal(turnToward(1, 1.1, 0.5), 1.1);
});

test("speed ramps instead of jumping", () => {
  assert.equal(approach(0, 3, 0.5), 0.5);
  assert.equal(approach(3, 0, 0.5), 2.5);
  assert.equal(approach(2.9, 3, 0.5), 3);
});

test("species are sized and prioritised sensibly", () => {
  assert.ok(SPECIES.bear.priority > SPECIES.soldier.priority);
  assert.ok(SPECIES.soldier.priority > SPECIES.agent.priority);
  assert.ok(SPECIES.agent.priority > SPECIES.villager.priority);
  assert.ok(SPECIES.villager.priority > SPECIES.rat.priority);
  assert.ok(SPECIES.dragon.radius > SPECIES.bear.radius);
  assert.equal(speciesFor({ role: "Orchestrator", name: "Orion", kind: "agent" }).key, "agent");
  assert.equal(speciesFor({ role: "Apprentice", name: "Spark", kind: "agent", apprentice: true }).key, "apprentice");
  assert.equal(speciesFor({ role: "Red dragon", name: "Emberwing", kind: "pet" }).key, "dragon");
  assert.equal(speciesFor({ role: "Mountain hare", name: "Rabbit 1", kind: "pet" }).key, "hare");
  assert.equal(speciesFor({ role: "Village soldier", name: "Guard", kind: "villager" }).key, "soldier");
});

test("aiming a bone points it at a world direction regardless of its local axes", () => {
  const root = new THREE.Group();
  const shoulder = new THREE.Bone();
  shoulder.position.set(0, 1, 0);
  shoulder.rotation.set(0.7, -0.4, 1.1);
  const hand = new THREE.Bone();
  hand.position.set(0, 0.5, 0);
  shoulder.add(hand);
  root.add(shoulder);
  root.updateMatrixWorld(true);
  const target = new THREE.Vector3(0.3, 0.2, 0.9).normalize();
  aimBone(shoulder, hand, target, 1);
  const direction = hand.getWorldPosition(new THREE.Vector3()).sub(shoulder.getWorldPosition(new THREE.Vector3())).normalize();
  assert.ok(direction.distanceTo(target) < 1e-5, `bone points at ${direction.toArray()} not ${target.toArray()}`);
  const half = new THREE.Bone();
  half.position.set(0, 0.5, 0);
  const holder = new THREE.Bone();
  holder.add(half);
  root.add(holder);
  root.updateMatrixWorld(true);
  const before = half.getWorldPosition(new THREE.Vector3()).sub(holder.getWorldPosition(new THREE.Vector3())).normalize();
  aimBone(holder, half, new THREE.Vector3(1, 0, 0), 0.5);
  const after = half.getWorldPosition(new THREE.Vector3()).sub(holder.getWorldPosition(new THREE.Vector3())).normalize();
  assert.ok(after.dot(new THREE.Vector3(1, 0, 0)) > before.dot(new THREE.Vector3(1, 0, 0)), "weight blends toward the target");
  assert.ok(after.dot(new THREE.Vector3(1, 0, 0)) < 0.99, "half weight does not fully arrive");
});

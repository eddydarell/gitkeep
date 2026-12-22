import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { ATTENTION_SHOT_SECONDS, Cinematic } from "../src/scene/world/Cinematic.js";

function setup() {
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 220);
  camera.position.set(17, 36, 25);
  const positions = new Map<string, THREE.Vector3>([
    ["agent-a", new THREE.Vector3(12, 0, 0)],
    ["agent-b", new THREE.Vector3(-12, 0, 8)],
  ]);
  const cinematic = new Cinematic({
    camera,
    center: () => ({ x: 0, z: 0 }),
    landmark: () => null,
    groundAt: () => 0,
    candidates: () => [],
    where: (id) => positions.get(id) ?? null,
    battle: () => ({ hostiles: [], defenders: [] }),
  });
  return { camera, positions, cinematic };
}

const advance = (cinematic: Cinematic, seconds: number, step = 0.25) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += step) cinematic.update(step);
};

const focusedByDistance = (camera: THREE.PerspectiveCamera, positions: Map<string, THREE.Vector3>) => {
  const distance = (id: string) => {
    const at = positions.get(id)!;
    return Math.hypot(camera.position.x - at.x, camera.position.z - at.z);
  };
  return distance("agent-a") < distance("agent-b") ? "agent-a" : "agent-b";
};

test("cinematic mode focuses an agent requiring attention and cycles between several", () => {
  const { camera, positions, cinematic } = setup();
  cinematic.setAttention(["agent-a", "agent-b"]);
  cinematic.start();
  cinematic.update(0.1);
  assert.equal(cinematic.attentionFocusId, "agent-a");
  advance(cinematic, 3);
  assert.equal(cinematic.attentionFocusId, "agent-a");
  assert.equal(focusedByDistance(camera, positions), "agent-a", "camera moves close to the first attention agent");

  advance(cinematic, ATTENTION_SHOT_SECONDS);
  assert.equal(cinematic.attentionFocusId, "agent-b", "camera moves to the next attention agent");
  advance(cinematic, 3);
  assert.equal(focusedByDistance(camera, positions), "agent-b");

  advance(cinematic, ATTENTION_SHOT_SECONDS);
  assert.equal(cinematic.attentionFocusId, "agent-a", "camera keeps cycling through agents that still need attention");
});

test("cinematic attention focus ends when no agents need attention", () => {
  const { cinematic } = setup();
  cinematic.setAttention(["agent-a"]);
  cinematic.start();
  advance(cinematic, 2);
  assert.equal(cinematic.attentionFocusId, "agent-a");
  cinematic.setAttention([]);
  cinematic.update(0.1);
  assert.equal(cinematic.attentionFocusId, null);
});

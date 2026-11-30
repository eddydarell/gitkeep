import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import * as THREE from "three";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { CUES } from "../src/scene/audio/Sfx.js";
import { shouldPlayDuringAttack } from "../src/scene/audio/threatPolicy.js";
import { speciesFor } from "../src/scene/species.js";
import { SCORCH_LIFE, Scorch, pointsInCone, shouldRestore } from "../src/scene/world/Scorch.js";
import { layoutGraph } from "../src/gitGraph.js";
import type { Agent, GitCommit } from "../src/types.js";

const pet = (name: string, role: string): Agent => ({ id: name, sessionId: name, name, role, state: "idle", kind: "pet", color: "#fff" });
const publicFile = (path: string) => existsSync(new URL(`../public${path}`, import.meta.url));

test("the crystal dragon and the wolf have models, a species and sounds", () => {
  const crystal = pet("Frostwing", "Crystal dragon");
  assert.match(assetForAgent(crystal), /crystal-dragon/);
  assert.equal(speciesFor(crystal).key, "dragon");
  assert.match(assetForAgent(pet("Emberwing", "Red dragon")), /red-fire-dragon/);
  const wolf = pet("Wolf 1", "Wolf");
  assert.match(assetForAgent(wolf), /wolf-base/);
  assert.equal(speciesFor(wolf).key, "wolf");
  [assetForAgent(crystal), assetForAgent(wolf)].forEach((path) => assert.ok(publicFile(path), path));
  ["crystalBreath", "wolfGrowl"].forEach((cue) => {
    assert.ok(CUES[cue as "wolfGrowl"].files.every((file) => publicFile(`/audio/sfx/${file}`)), cue);
    assert.equal(shouldPlayDuringAttack(cue as "wolfGrowl"), true, cue);
  });
  assert.ok(CUES.howl.files.includes("wolf_howl_2.mp3"));
  assert.ok(publicFile("/models/scorched-tree-e927a3.glb"));
  assert.ok(publicFile("/models/weeping-willow-55e38c.glb"));
});

test("fire only reaches the trees inside the breath cone", () => {
  const trees = [{ x: 4, z: 0 }, { x: 0, z: 4 }, { x: 20, z: 0 }, { x: -4, z: 0 }];
  assert.deepEqual(pointsInCone(trees, { x: 0, z: 0 }, { x: 1, z: 0 }, 8), [0]);
  assert.deepEqual(pointsInCone(trees, { x: 0, z: 0 }, { x: 0, z: 0 }, 8), []);
});

test("a scorched tree comes back after its timer or as soon as it rains", () => {
  assert.equal(shouldRestore(100, 99, false), false);
  assert.equal(shouldRestore(100, 100, false), true);
  assert.equal(shouldRestore(100, 10, true), true);
});

function scorchFixture() {
  const clock = { now: 0, raining: false };
  const bursts: number[] = [];
  const emitter = { burst: () => { bursts.push(1); } };
  const scene = new THREE.Group();
  const tree = new THREE.Group();
  tree.add(new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1)));
  tree.position.set(4, 0, 0);
  scene.add(tree);
  const stand = new THREE.Group();
  stand.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)));
  const ctx = {
    now: () => clock.now, random: () => 0.5, get raining() { return clock.raining; },
    smoke: emitter, sparks: emitter,
  } as unknown as ConstructorParameters<typeof Scorch>[0];
  const scorch = new Scorch(ctx, scene, [tree], () => Promise.resolve({ scene: stand }));
  return { clock, scene, tree, scorch };
}

test("the dragon's fire swaps an oak for a scorched one and the oak returns later", async () => {
  const { clock, scene, tree, scorch } = scorchFixture();
  await Promise.resolve();
  scorch.burn(new THREE.Vector3(0, 3, 0), new THREE.Vector3(1, -0.2, 0), 8);
  assert.equal(tree.children[0].visible, false);
  assert.equal(scorch.scorchedCount, 1);
  assert.equal(scene.children.length, 2);
  clock.now = SCORCH_LIFE - 1;
  scorch.update(0.1, clock.now);
  assert.equal(tree.children[0].visible, false);
  clock.now = SCORCH_LIFE + 30;
  scorch.update(0.1, clock.now);
  assert.equal(tree.children[0].visible, true);
  assert.equal(scorch.scorchedCount, 0);
  assert.equal(scene.children.length, 1);
});

test("rain restores scorched trees at once", async () => {
  const { clock, tree, scorch } = scorchFixture();
  await Promise.resolve();
  scorch.burn(new THREE.Vector3(0, 3, 0), new THREE.Vector3(1, 0, 0), 8);
  assert.equal(tree.children[0].visible, false);
  clock.raining = true;
  scorch.update(0.1, 5);
  assert.equal(tree.children[0].visible, true);
});

test("the git graph puts a branch and its merge in separate columns", () => {
  const commit = (hash: string, parents: string[]): GitCommit => ({ hash, parents, author: "a", date: "", refs: [], subject: hash });
  const rows = layoutGraph([commit("m", ["a", "b"]), commit("a", ["base"]), commit("b", ["base"]), commit("base", [])]);
  assert.equal(rows[0].lane, 0);
  assert.deepEqual(rows[0].parentLanes, [0, 1]);
  assert.equal(rows[1].lane, 0);
  assert.equal(rows[2].lane, 1);
  assert.equal(rows[3].lane, 0);
  assert.deepEqual(rows[3].after, []);
});

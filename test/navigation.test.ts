import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as THREE from "three";
import { VillageNavigation } from "../src/scene/Navigation.js";

test("village routes use the kit's marked path nodes and snap buildings to a path", () => {
  const kit = new THREE.Group();
  const coordinates: Array<[number, number]> = [
    [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
    [2, 1], [2, 2], [1, 2], [0, 2], [-1, 2], [-2, 2],
  ];
  coordinates.forEach(([x, z], index) => {
    const node = new THREE.Object3D();
    node.name = index % 2 ? "path-stone-a" : "path-stone-b";
    node.position.set(x, 0, z);
    kit.add(node);
  });
  const smithy = new THREE.Object3D();
  smithy.name = "blacksmith";
  smithy.position.set(-2, 0, 2);
  kit.add(smithy);

  const navigation = new VillageNavigation(kit);
  const path = navigation.route(new THREE.Vector3(-2, 0, 0), new THREE.Vector3(-2, 0, 2));
  assert.ok(path.length >= 3);
  assert.ok(path.every((point) => coordinates.some(([x, z]) => point.distanceTo(new THREE.Vector3(x, 0, z)) < 0.01)));
  assert.ok(navigation.landmarks.has("blacksmith"));
  assert.ok(navigation.landmarks.get("blacksmith")!.distanceTo(new THREE.Vector3(-2, 0, 2)) < 0.01);
});

test("raw kit transforms preserve the full distributed path and landmark positions", () => {
  const normalized = new THREE.Group();
  normalized.position.set(4, 0, -3);
  normalized.scale.setScalar(2);
  const identity = (x: number, z: number) => [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, 0, z, 1,
  ];
  const navigation = new VillageNavigation(normalized, {
    nodes: [
      { name: "medieval-kit", children: [1, 2, 3] },
      { name: "path-stone-a", matrix: identity(-5, 0) },
      { name: "path-stone-b", matrix: identity(5, 0) },
      { name: "house-two-story", matrix: identity(-5, 0) },
    ],
  });
  assert.equal(navigation.points.length, 2);
  assert.ok(navigation.points[0].distanceTo(navigation.points[1]) > 10);
  assert.ok(navigation.landmarks.get("house-two-story")!.distanceTo(navigation.points[0]) < 0.01);
});

test("the supplied village kit exposes its full road network to navigation", () => {
  const binary = readFileSync(new URL("../assets/kit-medieval-village-kit-ca0b43.glb", import.meta.url));
  const jsonLength = binary.readUInt32LE(12);
  const gltf = JSON.parse(binary.toString("utf8", 20, 20 + jsonLength)) as unknown;
  const navigation = new VillageNavigation(new THREE.Group(), gltf);
  assert.ok(navigation.points.length > 100, `expected many path nodes, got ${navigation.points.length}`);
  assert.ok(navigation.landmarks.has("house-two-story"));
  assert.ok(navigation.landmarks.has("blacksmith"));
  const fromHall = navigation.landmarks.get("house-two-story")!;
  const toSmithy = navigation.landmarks.get("blacksmith")!;
  assert.ok(fromHall.distanceTo(toSmithy) > 5);
  assert.ok(navigation.route(fromHall, toSmithy).length > 2);
});

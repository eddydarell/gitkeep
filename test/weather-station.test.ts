import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { WorldContext } from "../src/scene/world/context.js";
import { WeatherStation } from "../src/scene/world/WeatherStation.js";

test("the weather-station model is available to the runtime loader", () => {
  assert.ok(existsSync(new URL("../public/models/weather-station-mast-f84278.glb", import.meta.url)));
});

test("the weather station appears and disappears with a clickable lightning transition", async () => {
  const clickables = new Set<THREE.Object3D>();
  let clickHandler: Parameters<WorldContext["onClick"]>[0] | undefined;
  let opened = 0;
  const scene = new THREE.Scene();
  const nav = {
    bestCellNear: (x: number, z: number) => ({ x, z }),
    groundAt: () => 0,
    index: () => 0,
    pathMask: new Uint8Array(1),
    reblock: () => undefined,
  };
  const ctx = {
    scene,
    nav,
    center: { x: 0, z: 0 },
    landmark: () => ({ x: -4, z: -8 }),
    random: () => 0.5,
    onClick: (handler: Parameters<WorldContext["onClick"]>[0]) => { clickHandler = handler; },
    setClickable: (object: THREE.Object3D, enabled: boolean) => { if (enabled) clickables.add(object); else clickables.delete(object); },
    sound: () => undefined,
    sparks: { burst: () => undefined },
  } as unknown as WorldContext;
  const model = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6, 0.3), new THREE.MeshBasicMaterial());
  mesh.position.y = 3;
  model.add(mesh);
  const station = new WeatherStation(ctx, async () => ({ scene: model } as GLTF), () => { opened += 1; });
  await new Promise<void>((resolve) => setImmediate(resolve));

  const anchor = new THREE.Vector3();
  assert.equal(station.headAt(anchor), false);
  station.setEnabled(true);
  assert.equal(station.headAt(anchor), true);
  assert.equal(clickables.size, 1);
  assert.equal(clickHandler?.({ actor: null, ground: null, entityId: "weather-station" }), true);
  assert.equal(opened, 1);
  station.update(0.4);

  station.setEnabled(false);
  assert.equal(station.headAt(anchor), true);
  assert.equal(clickables.size, 0);
  station.update(0.4);
  assert.equal(station.headAt(anchor), false);
  station.dispose();
  mesh.geometry.dispose();
  (mesh.material as THREE.Material).dispose();
});

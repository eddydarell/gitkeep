import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { StarGirl } from "../src/scene/world/StarGirl.js";
import { DEMO_PRS } from "../src/demoPrs.js";

test("the star girl announces GitHub failures and recoveries once", () => {
  const said: string[] = [];
  const actors = new Map<string, any>();
  const ctx: any = {
    actors, now: () => 0, random: () => 0.5, onClick: () => {}, landmark: () => ({ x: 0, z: 0 }), center: { x: 0, z: 0 },
    underAttack: false, nav: { bestCellNear: () => ({ x: 0, z: 0 }) }, loco: { occupied: () => false }, sparks: { emit: () => {} },
    sound: () => {}, say: (_actor: unknown, line: string) => said.push(line),
    spawn: (agent: { id: string }) => {
      const actor = { id: agent.id, mode: "tending", fadeTarget: 1, disposed: false, object: new THREE.Group(), tilt: new THREE.Group() };
      actors.set(agent.id, actor);
      return actor;
    },
  };
  const star = new StarGirl(ctx, () => {});
  const failed = { ...DEMO_PRS, error: { code: "network" as const, message: "Offline" } };
  star.setDashboard(failed);
  star.setDashboard(failed);
  star.update(0.1, 0);
  star.update(0.1, 0.1);
  star.update(0.1, 1);
  star.setDashboard(DEMO_PRS);
  star.update(0.1, 6.2);
  assert.deepEqual(said, ["GitHub connection needs attention", "GitHub connection restored"]);
});

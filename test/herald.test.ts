import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { assetForAgent, villagerSlot } from "../src/scene/AssetRegistry.js";
import { Herald, HERALD_ID } from "../src/scene/world/Herald.js";

test("Wren the herald is a permanent resident villager with her own model slot", () => {
  const asset = assetForAgent({ id: HERALD_ID, sessionId: HERALD_ID, name: "Wren", role: "Village herald", state: "idle", kind: "villager", color: "#fff" });
  assert.match(asset, /older-woman-with-a-basket/);
  assert.equal(villagerSlot({ id: HERALD_ID, sessionId: HERALD_ID, name: "Wren", role: "Village herald", state: "idle", kind: "villager", color: "#fff" }), "villager.herald");
});

test("the herald speaks queued mail and calendar announcements once, in order, and opens her panel when clicked", () => {
  const said: string[] = [];
  const actors = new Map<string, any>();
  const clicks: Array<() => boolean> = [];
  let spawned: { permanent?: boolean; resident?: boolean } = {};
  const ctx: any = {
    actors, now: () => 0, random: () => 0.5,
    onClick: (handler: (click: unknown) => boolean) => { clicks.push(handler); },
    landmark: () => ({ x: 0, z: 0 }), center: { x: 0, z: 0 }, underAttack: false,
    nav: { bestCellNear: () => ({ x: 0, z: 0 }) }, loco: { occupied: () => false },
    sparks: { emit: () => {} }, sound: () => {},
    say: (_actor: unknown, line: string) => said.push(line),
    spawn: (agent: { id: string }, options: { permanent?: boolean }) => {
      const actor = { id: agent.id, mode: "tending", fadeTarget: 1, disposed: false, object: new THREE.Group(), tilt: new THREE.Group() };
      actors.set(agent.id, actor);
      expectActor(actor, options);
      return actor;
    },
  };
  function expectActor(actor: any, options: { permanent?: boolean }) {
    // The herald sets resident after spawning; keep the hook for clarity in assertions below.
    spawned = { permanent: options.permanent, resident: actor.resident };
  }

  let opened = 0;
  let news = 0;
  const herald = new Herald(ctx, () => { opened += 1; }, () => { news += 1; });
  herald.announce("Upcoming event: Team sync (in 3 hours)");
  herald.announce("New email from Alice: Lunch?");
  herald.update(0.1, 0);
  const actor = actors.get(HERALD_ID);
  assert.ok(actor);
  assert.equal(spawned.permanent, true);
  assert.equal(actor.resident, true);
  assert.equal(said.length, 0, "announcements wait for the herald to spawn");

  actor.resident = true;
  herald.update(0.1, 0);
  assert.deepEqual(said, ["Upcoming event: Team sync (in 3 hours)"]);
  assert.equal(news, 1);
  herald.update(0.1, 1);
  assert.equal(said.length, 1, "bubbles are spaced apart");
  herald.update(0.1, 6.1);
  assert.deepEqual(said, ["Upcoming event: Team sync (in 3 hours)", "New email from Alice: Lunch?"]);
  assert.equal(news, 2);
  herald.update(0.1, 13);
  assert.equal(said.length, 2, "nothing repeats");

  assert.equal(clicks.some((handler) => handler({ actor, ground: null })), true);
  assert.equal(opened, 1);
  herald.update(0.1, 14);
  assert.equal(clicks.some((handler) => handler({ actor: { id: "someone-else" }, ground: null })), false);
});

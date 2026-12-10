import assert from "node:assert/strict";
import test from "node:test";
import { assetForAgent } from "../src/scene/AssetRegistry.js";
import { BATTLE_VERSES, STORM_VERSES, VERSES, pickVerse } from "../src/scene/world/verses.js";
import { Priest } from "../src/scene/world/Priest.js";
import * as THREE from "three";

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

test("Father Aldric queues connector news and does not repeat it immediately", () => {
  const said: string[] = [];
  const actors = new Map<string, any>();
  const ctx: any = {
    actors, random: () => 0.5, now: () => 0, onClick: () => {}, center: { x: 0, z: 0 }, landmark: () => ({ x: 0, z: 0 }),
    phase: "day", raining: false, underAttack: false,
    nav: { bestCellNear: () => ({ x: 0, z: 0 }) }, loco: { occupied: () => false },
    say: (_actor: unknown, line: string) => said.push(line),
    spawn: (agent: { id: string }) => {
      const actor = { id: agent.id, mode: "tending", fadeTarget: 1, disposed: false, moving: false, object: new THREE.Group(), tilt: new THREE.Group(), species: { radius: 0.4, walk: 1 } };
      actors.set(agent.id, actor);
      return actor;
    },
  };
  const priest = new Priest(ctx);
  priest.announce("Azure DevOps connection needs attention");
  priest.announce("Azure DevOps connection needs attention");
  priest.update(0.1, 0);
  priest.update(0.1, 0.1);
  priest.update(0.1, 0.2);
  assert.deepEqual(said, ["Azure DevOps connection needs attention"]);
});

test("pickVerse never repeats the last verse", () => {
  const random = seeded(7);
  let last: string | undefined;
  for (let index = 0; index < 500; index += 1) {
    const verse = pickVerse(random, { raining: index % 3 === 0, underAttack: index % 5 === 0 }, last);
    assert.notEqual(verse, last);
    last = verse;
  }
});

test("pickVerse favours storm verses in the rain and battle verses under attack", () => {
  const share = (context: { raining: boolean; underAttack: boolean }, pool: string[]) => {
    const random = seeded(42);
    let hits = 0;
    for (let index = 0; index < 1000; index += 1) if (pool.includes(pickVerse(random, context))) hits += 1;
    return hits / 1000;
  };
  assert.ok(share({ raining: true, underAttack: false }, STORM_VERSES) > 0.35);
  assert.ok(share({ raining: false, underAttack: true }, BATTLE_VERSES) > 0.35);
  assert.equal(share({ raining: false, underAttack: false }, [...STORM_VERSES, ...BATTLE_VERSES]), 0);
});

test("all verses are non-empty and fit a speech bubble", () => {
  [...VERSES, ...STORM_VERSES, ...BATTLE_VERSES].forEach((verse) => {
    assert.ok(verse.length > 0 && verse.length <= 160, verse);
  });
});

test("the village priest maps to the priest model", () => {
  const asset = assetForAgent({ id: "village-priest", sessionId: "village-priest", name: "Father Aldric", role: "Village priest", state: "idle", kind: "villager", color: "#fff" });
  assert.match(asset, /human-priest/);
});

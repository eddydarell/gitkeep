import assert from "node:assert/strict";
import test from "node:test";
import { shouldPlayDuringAttack } from "../src/scene/audio/threatPolicy.js";
import type { SoundCue } from "../src/scene/world/context.js";
import { SCREAM_REACH, screamCue, shouldVillagerScream } from "../src/scene/world/screams.js";
import type { Agent } from "../src/types.js";

test("during an attack the dog, bear, dragon and soldiers are heard", () => {
  const heard: SoundCue[] = ["bark", "barkLong", "growl", "roar", "flame", "deploy", "attack", "swing", "hurt", "scream", "arrow", "screamMale", "screamFemale"];
  heard.forEach((cue) => assert.equal(shouldPlayDuringAttack(cue), true, cue));
});

test("during an attack the ambient sounds are silent", () => {
  const silent: SoundCue[] = ["squeak", "meow", "cluck", "chirp", "crow", "wings", "owl", "howl", "jingle", "hohoho"];
  silent.forEach((cue) => assert.equal(shouldPlayDuringAttack(cue), false, cue));
});

const running = { kind: "villager" as const, worldActor: false, mode: "fleeing", moving: true, threat: "dragon" as const };

test("running villagers scream near the danger", () => {
  assert.equal(shouldVillagerScream({ ...running, distance: 3 }), true);
  assert.equal(shouldVillagerScream({ ...running, distance: SCREAM_REACH.dragon }), true);
});

test("villagers go quiet once they are far enough away", () => {
  assert.equal(shouldVillagerScream({ ...running, distance: SCREAM_REACH.dragon + 0.5 }), false);
  assert.equal(shouldVillagerScream({ ...running, threat: "bear", distance: SCREAM_REACH.bear + 0.5 }), false);
  assert.equal(shouldVillagerScream({ ...running, threat: "bear", distance: SCREAM_REACH.bear - 1 }), true);
});

test("only villagers who are actually running scream", () => {
  assert.equal(shouldVillagerScream({ ...running, distance: 3, moving: false }), false);
  assert.equal(shouldVillagerScream({ ...running, distance: 3, mode: "roaming" }), false);
  assert.equal(shouldVillagerScream({ ...running, distance: 3, mode: "dying" }), false);
  assert.equal(shouldVillagerScream({ ...running, distance: 3, soldier: true }), false);
  assert.equal(shouldVillagerScream({ ...running, distance: 3, worldActor: true }), false);
  assert.equal(shouldVillagerScream({ ...running, distance: 3, kind: "agent" }), false);
});

test("the baker screams with a woman's voice and the others with a man's", () => {
  const villager = (name: string, role: string): Agent => ({ id: name, sessionId: name, name, role, state: "idle", kind: "villager", color: "#fff" });
  assert.equal(screamCue(villager("Mara", "Village baker")), "screamFemale");
  assert.equal(screamCue(villager("Rowan", "Village courier")), "screamMale");
});

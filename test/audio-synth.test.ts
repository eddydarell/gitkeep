import assert from "node:assert/strict";
import test from "node:test";
import { CUES, SYNTH_CUES } from "../src/scene/audio/Sfx.js";
import { shouldPlayDuringAttack } from "../src/scene/audio/threatPolicy.js";
import type { SoundCue } from "../src/scene/world/context.js";

test("every cue has recordings or is synthesised", () => {
  for (const [cue, spec] of Object.entries(CUES)) {
    assert.ok(spec.files.length > 0 || SYNTH_CUES.has(cue as SoundCue), cue);
  }
});

test("synthesised cues have no recordings", () => {
  SYNTH_CUES.forEach((cue) => assert.equal(CUES[cue].files.length, 0, cue));
});

test("only the bell is heard during an attack", () => {
  assert.equal(shouldPlayDuringAttack("bell"), true);
  (["ribbit", "quack", "lute", "firework"] as SoundCue[]).forEach((cue) => assert.equal(shouldPlayDuringAttack(cue), false, cue));
});

import assert from "node:assert/strict";
import test from "node:test";
import { initialPauseMemory, notePauseMemory } from "../src/usePomodoroSpotify.js";

test("a manual pause is remembered through a break until the user resumes or the session resets", () => {
  let memory = initialPauseMemory();
  memory = notePauseMemory(memory, true);
  memory = notePauseMemory(memory, false);
  assert.equal(memory.userPaused, true);

  // A break ends without the user resuming, so the next focus round must not start the music.
  memory = notePauseMemory(memory, false);
  assert.equal(memory.userPaused, true);

  memory = notePauseMemory(memory, true);
  assert.equal(memory.userPaused, false);
});

test("the hook pausing for a break is not mistaken for the user pausing", () => {
  let memory = notePauseMemory(initialPauseMemory(), true);
  memory = notePauseMemory({ ...memory, autoPausing: true }, false);
  assert.deepEqual(memory, { wasPlaying: false, autoPausing: false, userPaused: false });
  assert.equal(notePauseMemory(memory, false).userPaused, false);
});

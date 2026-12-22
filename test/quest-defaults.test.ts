import assert from "node:assert/strict";
import test from "node:test";
import { STARTER_QUEST_PROMPT, decodeQuestModel, encodeQuestModel, loadQuestPrompt, saveQuestPrompt } from "../src/questDefaults.js";

test("quest model choices round trip and malformed values are ignored", () => {
  const model = { providerID: "openrouter", id: "anthropic/claude-sonnet" };
  assert.deepEqual(decodeQuestModel(encodeQuestModel(model)), model);
  assert.equal(decodeQuestModel("not json"), null);
  assert.equal(decodeQuestModel(JSON.stringify(["only-provider"])), null);
  assert.equal(decodeQuestModel(null), null);
});

test("quest prompt helpers preserve a valid prompt and fall back to the starter", () => {
  assert.equal(loadQuestPrompt(), STARTER_QUEST_PROMPT);
  assert.equal(saveQuestPrompt("  Fix the bug and run tests  "), "Fix the bug and run tests");
  assert.equal(saveQuestPrompt("tiny"), null);
});

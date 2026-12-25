import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_CHAT_LINES, AGENT_TO_VILLAGER_LINES, FAILURE_REACTIONS, GREETING_LINES, NOD_LINES, SUCCESS_REACTIONS,
  VILLAGER_CHAT_LINES, VILLAGER_TO_AGENT_LINES, WEATHER_STATION_CHAT_LINES, chooseSocialAction, conversationLine, greetingLine, isSocialActor,
  reactionLine,
} from "../src/scene/world/Social.js";
import { GREET_SECONDS } from "../src/scene/world/Greetings.js";
import type { Actor } from "../src/scene/actors/Actor.js";

const actor = (overrides: Partial<Actor> = {}) => ({
  kind: "villager", role: "Villager", name: "Mara", state: "idle", mode: "roaming", ...overrides,
} as unknown as Actor);

test("social actors include roaming villagers and agents, excluding fixtures and busy characters", () => {
  assert.equal(isSocialActor(actor()), true);
  assert.equal(isSocialActor(actor({ kind: "agent", state: "working" })), true);
  assert.equal(isSocialActor(actor({ soldier: true })), false);
  assert.equal(isSocialActor(actor({ resident: true })), false);
  assert.equal(isSocialActor(actor({ ambient: true })), false);
  assert.equal(isSocialActor(actor({ listening: true })), false);
  assert.equal(isSocialActor(actor({ greet: { kind: "chat", startedAt: 0, until: 5, up: false } })), false);
  assert.equal(isSocialActor(actor({ state: "attention" })), false);
  assert.equal(isSocialActor(actor({ mode: "leaving" })), false);
  assert.equal(isSocialActor(actor({ kind: "pet" })), false);
});

test("nearby stationary characters chat, moving passers-by wave or nod", () => {
  assert.equal(chooseSocialAction(2, true, () => 0), "chat");
  assert.equal(chooseSocialAction(2, true, () => 0.7), "wave");
  assert.equal(chooseSocialAction(2, true, () => 0.95), "nod");
  assert.equal(chooseSocialAction(2, false, () => 0), "wave");
  assert.equal(chooseSocialAction(2, false, () => 0.5), "nod");
  assert.equal(chooseSocialAction(2, false, () => 0.9), "chat");
});

test("conversation lines fit the kinds of characters speaking", () => {
  const villager = actor();
  const agent = actor({ kind: "agent", role: "Coding agent", name: "Orion", state: "working" });
  assert.equal(conversationLine(villager, villager, () => 0), VILLAGER_CHAT_LINES[0]);
  assert.equal(conversationLine(villager, villager, () => 0, undefined, true), WEATHER_STATION_CHAT_LINES[0]);
  assert.equal(conversationLine(agent, villager, () => 0, undefined, true), WEATHER_STATION_CHAT_LINES[0]);
  assert.equal(conversationLine(agent, villager, () => 0), AGENT_TO_VILLAGER_LINES[0]);
  assert.equal(conversationLine(villager, agent, () => 0), VILLAGER_TO_AGENT_LINES[0]);
  assert.equal(conversationLine(agent, agent, () => 0), AGENT_CHAT_LINES[0]);
  assert.notEqual(greetingLine(() => 0, GREETING_LINES[0]), GREETING_LINES[0]);
  assert.ok(NOD_LINES.length > 1);
  assert.equal(reactionLine("success", () => 0), SUCCESS_REACTIONS[0]);
  assert.equal(reactionLine("failure", () => 0), FAILURE_REACTIONS[0]);
  assert.ok(GREET_SECONDS.chat > GREET_SECONDS.wave && GREET_SECONDS.nod < GREET_SECONDS.wave);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { agentActivity, escapeDestination, groundDistance, visibleInVillage, waitingForSubagents } from "../src/scene/Behavior.js";
import { reconciledAgentState, stateForEvent } from "../server/privacy.js";
import type { Agent } from "../src/types.js";

test("escape targets progress away from the threat, including airborne threats", () => {
  const actor = new THREE.Vector3(2, 0, 0);
  const threat = new THREE.Vector3(0, 8, 0);
  const points = [new THREE.Vector3(-4, 0, 0), new THREE.Vector3(3.5, 0, 0), new THREE.Vector3(1, 0, 5)];
  const target = escapeDestination(actor, threat, points);
  assert.ok(target);
  assert.ok(groundDistance(target, threat) > groundDistance(actor, threat));
  assert.ok(target.clone().sub(actor).dot(actor.clone().sub(threat).setY(0)) > 0);
  assert.equal(escapeDestination(actor, threat, [points[0]]), null);
});

test("agent visuals prioritize permission and distinguish what the agent is doing", () => {
  const agent: Agent = { id: "a", sessionId: "a", name: "A", role: "Coder", state: "working", kind: "agent", color: "#fff" };
  assert.equal(agentActivity(agent), "working");
  assert.equal(agentActivity({ ...agent, toolName: "read" }), "reading");
  assert.equal(agentActivity({ ...agent, toolName: "edit" }), "editing");
  assert.equal(agentActivity({ ...agent, toolName: "bash" }), "shell");
  assert.equal(agentActivity({ ...agent, toolName: "webfetch" }), "web");
  assert.equal(agentActivity({ ...agent, toolName: "task" }), "subagent");
  assert.equal(agentActivity({ ...agent, toolName: "todowrite" }), "todo");
  assert.equal(agentActivity({ ...agent, toolName: "skill" }), "skill");
  assert.equal(agentActivity({ ...agent, toolName: "functions.skill" }), "skill");
  assert.equal(agentActivity({ ...agent, toolName: "some_mcp_tool" }), "working");
  assert.equal(agentActivity({ ...agent, activity: "writing" }), "writing");
  assert.equal(agentActivity({ ...agent, state: "thinking" }), "thinking");
  assert.equal(agentActivity({ ...agent, toolName: "skill", state: "attention" }), "permission");
  assert.equal(agentActivity({ ...agent, state: "idle", toolName: "read" }), "idle");
});

test("OpenCode tool and skill events drive activity without ending execution", () => {
  assert.equal(stateForEvent("session.tool.input.started"), "working");
  assert.equal(stateForEvent("session.skill.activated"), "working");
  assert.equal(stateForEvent("session.tool.success"), "working");
  assert.equal(stateForEvent("session.idle"), "complete");
});

test("finished agents disappear while idle agents and villagers remain", () => {
  const agent: Agent = { id: "a", sessionId: "a", name: "A", role: "Coder", state: "idle", kind: "agent", color: "#fff" };
  const subagent: Agent = { id: "b", sessionId: "b", parentSessionId: "a", name: "B", role: "Coder", state: "working", kind: "agent", color: "#fff" };
  assert.equal(visibleInVillage(agent), true);
  assert.equal(visibleInVillage({ ...agent, state: "complete" }), false);
  assert.equal(visibleInVillage({ ...agent, state: "complete" }, [subagent]), true);
  assert.equal(waitingForSubagents({ ...agent, state: "complete" }, [subagent]), true);
  assert.equal(waitingForSubagents(agent, [subagent]), true);
  assert.equal(waitingForSubagents({ ...agent, state: "complete" }, [{ ...subagent, state: "complete" }]), false);
  assert.equal(agentActivity({ ...agent, waitingForSubagents: true }), "sleeping");
  assert.equal(visibleInVillage({ ...agent, state: "complete", kind: "villager" }), true);
  assert.equal(visibleInVillage({ ...agent, state: "working" }), true);
  assert.equal(reconciledAgentState(false, false), "complete");
  assert.equal(reconciledAgentState(true, false), "working");
  assert.equal(reconciledAgentState(false, true), "attention");
  assert.equal(reconciledAgentState(undefined, false, "working"), "working");
  assert.equal(reconciledAgentState(undefined, false, "complete"), "complete");
});

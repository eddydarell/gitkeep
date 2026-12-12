import * as THREE from "three";
import { activityForAgent } from "../activity";
import type { Agent, AgentActivity } from "../types";

export function waitingForSubagents(agent: Agent, agents: readonly Agent[]) {
  return agent.kind === "agent" && (agent.state === "idle" || agent.state === "complete") &&
    agents.some((child) => child.kind === "agent" && child.parentSessionId === agent.sessionId && ["thinking", "working", "attention"].includes(child.state));
}

export function visibleInVillage(agent: Agent, agents: readonly Agent[] = []) {
  return agent.kind !== "agent" || agent.state !== "complete" || waitingForSubagents(agent, agents);
}

export function groundDistance(a: THREE.Vector3, b: THREE.Vector3) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function escapeDestination(position: THREE.Vector3, threat: THREE.Vector3, points: THREE.Vector3[]) {
  const away = position.clone().sub(threat).setY(0);
  const distance = away.length();
  if (distance < 0.001) away.set(1, 0, 0);
  else away.multiplyScalar(1 / distance);
  const candidates = points.filter((point) => {
    const step = point.clone().sub(position).setY(0);
    return step.length() > 1 && step.dot(away) > 0.5 && groundDistance(point, threat) > distance + 0.4;
  });
  return candidates.reduce<THREE.Vector3 | null>((best, point) =>
    !best || groundDistance(position, point) < groundDistance(position, best) ? point : best, null)?.clone() ?? null;
}

export function agentActivity(agent: Agent & { waitingForSubagents?: boolean }): AgentActivity {
  return agent.waitingForSubagents ? "sleeping" : activityForAgent(agent);
}

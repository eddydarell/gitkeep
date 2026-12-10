import type { Agent, Village } from "./types";

export function realmName(villages: readonly Village[], villageId?: string): string {
  return villages.find((village) => village.id === villageId)?.name ?? "Unknown realm";
}

export function universalAgents(agents: readonly Agent[], villages: readonly Village[], currentVillageId: string): Agent[] {
  return agents.filter((agent) => agent.kind === "agent" && agent.state !== "complete")
    .map((agent) => ({ ...agent, realmName: realmName(villages, agent.villageId), foreign: !agent.villageId || agent.villageId !== currentVillageId }));
}

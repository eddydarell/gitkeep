import type { SignalBoard } from "./signalTypes";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Shown in the demo village so the Work Board can be explored without connecting anything. */
export function demoBoard(): SignalBoard {
  const at = minutesAgo(2);
  return {
    connectors: [
      { id: "azure-devops", label: "Azure DevOps", source: "azure-devops", transport: "stdio", enabled: true, state: "connected", lastSuccessAt: at, lastAttemptAt: at, signalCount: 3, availableProjects: ["Site"], selectedProjects: null },
      { id: "kubernetes", label: "Kubernetes", source: "kubernetes", transport: "stdio", enabled: false, state: "disabled", signalCount: 0 },
    ],
    signals: [
      { key: "demo:ado#4218", source: "azure-devops", connectorId: "azure-devops", kind: "bug", severity: "now", title: "Stockpile summary shows yesterday's totals", reason: "Assigned to you · Active · priority 1", scope: "Site", updatedAt: minutesAgo(25), revision: "a" },
      { key: "demo:ado#4190", source: "azure-devops", connectorId: "azure-devops", kind: "task", severity: "next", title: "Add zone creation step to onboarding", reason: "Assigned to you · New", scope: "Site", updatedAt: minutesAgo(180), revision: "a" },
      { key: "demo:ado#4107", source: "azure-devops", connectorId: "azure-devops", kind: "task", severity: "next", title: "Document the weighing ingestion contract", reason: "Assigned to you · Active", scope: "Site", updatedAt: minutesAgo(60 * 26), revision: "a" },
    ],
    dismissed: 0,
    problems: [],
    unconfigured: false,
    fetchedAt: at,
  };
}

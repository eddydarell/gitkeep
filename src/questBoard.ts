import type { Agent, GitHubProjectItem } from "./types";

export const NO_PROJECT_STATUS = "No status";
export const IN_PROGRESS_STATUS = "In progress";

export type QuestStatusTone = "backlog" | "ready" | "progress" | "review" | "done" | "other" | "none";

export interface QuestStatusGroup<T> {
  status: string;
  tone: QuestStatusTone;
  items: T[];
}

const CANONICAL_STATUSES = ["Backlog", "Ready", "In progress", "In review", "Done"];

export function statusKey(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
}

/** Local, case-insensitive search across any of the given issue fields. */
export function matchesQuestSearch(query: string, ...values: Array<string | number | undefined | null>): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = values.filter((value) => value != null).join(" ").toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function canonicalQuestStatus(value: string | undefined | null): string {
  const key = statusKey(value);
  if (!key) return NO_PROJECT_STATUS;
  return CANONICAL_STATUSES.find((status) => statusKey(status) === key) ?? ((value ?? "").trim() || NO_PROJECT_STATUS);
}

export function isInProgressStatus(value: string | undefined | null): boolean {
  return statusKey(value) === statusKey(IN_PROGRESS_STATUS);
}

export function questStatusTone(status: string | undefined | null): QuestStatusTone {
  switch (statusKey(status)) {
    case "backlog": return "backlog";
    case "ready": return "ready";
    case "in progress":
    case "doing": return "progress";
    case "in review":
    case "review": return "review";
    case "done":
    case "complete":
    case "completed": return "done";
    case "":
    case "no status": return "none";
    default: return "other";
  }
}

function statusRank(status: string): number {
  const key = statusKey(status);
  if (key === statusKey(NO_PROJECT_STATUS)) return 1000;
  const index = CANONICAL_STATUSES.findIndex((candidate) => statusKey(candidate) === key);
  return index >= 0 ? index : 100;
}

/** Groups entries by project-board status, keeping the board's usual column order. */
export function groupByQuestStatus<T>(items: T[], getStatus: (item: T) => string | undefined | null): QuestStatusGroup<T>[] {
  const groups = new Map<string, QuestStatusGroup<T>>();
  for (const item of items) {
    const status = canonicalQuestStatus(getStatus(item));
    const key = statusKey(status) || status;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { status, tone: questStatusTone(status), items: [item] });
  }
  return [...groups.values()].sort((left, right) => statusRank(left.status) - statusRank(right.status) || left.status.localeCompare(right.status));
}

/** Maps repository issue numbers to their status on the selected project board(s). */
export function issueStatusMap(
  itemsByProject: Record<string, GitHubProjectItem[]>,
  repository: string,
  projectOrder: string[] = [],
): Map<number, string> {
  const statuses = new Map<number, string>();
  const repo = repository.toLowerCase();
  const keys = [...projectOrder, ...Object.keys(itemsByProject).filter((key) => !projectOrder.includes(key))];
  for (const key of keys) {
    for (const item of itemsByProject[key] ?? []) {
      if (!item.type.includes("issue") || item.number == null) continue;
      if (item.repository && item.repository.toLowerCase() !== repo) continue;
      const status = canonicalQuestStatus(item.status);
      const existing = statuses.get(item.number);
      if (!existing || existing === NO_PROJECT_STATUS) statuses.set(item.number, status);
    }
  }
  return statuses;
}

/** Extracts the issue number from the session title created by Quest dispatch. */
export function issueNumberFromSessionTitle(title: string | undefined | null): number | null {
  const match = /^GitHub\s+#(\d+)\b/i.exec((title ?? "").trim());
  return match ? Number(match[1]) : null;
}

/** Agents currently working on an issue, keyed by issue number. */
export function activeQuestAgents(agents: ReadonlyArray<Agent>): Map<number, Agent> {
  const active = new Map<number, Agent>();
  for (const agent of agents) {
    if (agent.kind !== "agent") continue;
    if (agent.state === "complete" || agent.state === "idle") continue;
    const number = issueNumberFromSessionTitle(agent.sessionTitle);
    if (number == null) continue;
    const current = active.get(number);
    if (!current || current.state !== "working") active.set(number, agent);
  }
  return active;
}

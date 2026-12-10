import type { Agent } from "../src/types.js";

export function safeToolName(value: unknown): string | undefined {
  const tool = typeof value === "string" ? value : "";
  return /^[a-z0-9_.-]{1,40}$/i.test(tool) ? tool : undefined;
}

export function reconciledAgentState(running: boolean | undefined, permission: boolean, previous?: Agent["state"]): Agent["state"] {
  return permission ? "attention" : running === undefined ? previous ?? "complete" : running ? "working" : "complete";
}

export function stateForEvent(type: string): Agent["state"] | null {
  if (type.includes("permission.asked") || type.includes("form.created")) return "attention";
  if (type.includes("execution.started") || type.includes("tool.called") ||
      type.includes("tool.input.started") || type.includes("skill.activated") || type.includes("permission.replied") ||
      type.includes("form.replied") || type.includes("form.cancelled")) return "working";
  if (type.includes("execution.succeeded") || type.includes("execution.failed") ||
      type.includes("execution.interrupted") || type.includes("session.idle")) return "complete";
  if (type.includes("tool.success") || type.includes("tool.failed")) return "working";
  if (type.includes("step.started") || type.includes("reasoning.started")) return "thinking";
  return null;
}

export function safeEventSummary(type: string): string {
  return type.replace(/^session\./, "").replaceAll(".", " ").slice(0, 100);
}

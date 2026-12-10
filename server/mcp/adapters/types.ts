import type { Signal, SignalSource } from "../../../src/signalTypes.js";
import type { ToolCaller } from "../client.js";

export interface AdapterResult {
  signals: Signal[];
  /** Set when only part of the data could be read; the connector then shows as partial, never as all clear. */
  partial?: string;
  /** Projects discovered by a connector, including those with no matching work items. */
  availableProjects?: string[];
}

export interface AdapterContext {
  connectorId: string;
  now: number;
  /** Null or undefined monitors every available project. */
  allowedProjects?: string[] | null;
  /** Previously tracked work items that may need one final reassignment check. */
  retainedWork?: { project: string; id: number; sourceRevision: number }[];
  /** Shared per-poll budget for resolving older work item revisions. */
  historyBudget?: { remaining: number };
}

/**
 * Turns one service's MCP tools into signals. `tools` is the complete list of tools the adapter may call and every one
 * of them must be read-only; the connection refuses anything else.
 */
export interface Adapter {
  id: string;
  label: string;
  source: SignalSource;
  tools: string[];
  poll(call: ToolCaller, options: Record<string, unknown>, context: AdapterContext): Promise<AdapterResult>;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const text = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined);

/** Text from a remote service is untrusted: drop control characters and cap the length. */
export const clean = (value: string, max = 140) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

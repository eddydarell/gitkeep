import type { Agent, TokenCounts } from "./types";

export function formatTokens(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 1 : 2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}k`;
  return Math.round(value).toLocaleString();
}

/** Money with enough precision that sub-cent agent costs stay readable. */
export function formatUsd(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 5;
  return `${value < 0 ? "−" : ""}$${abs.toFixed(digits)}`;
}

export function formatDelta(reported: number, estimated: number) {
  const delta = estimated - reported;
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  const percent = reported > 0 ? ` (${sign}${Math.abs((delta / reported) * 100).toFixed(1)}%)` : "";
  return `${sign}${formatUsd(Math.abs(delta))}${percent}`;
}

export const emptyTokens = (): TokenCounts => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });

export function addTokenCounts(left: TokenCounts, right?: TokenCounts): TokenCounts {
  if (!right) return left;
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    reasoning: left.reasoning + right.reasoning,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
  };
}

export function totalTokens(tokens: TokenCounts) {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite;
}

export interface CostRollup {
  tokens: TokenCounts;
  reportedUsd: number;
  estimatedUsd: number;
  hasTokens: boolean;
  hasReported: boolean;
  hasEstimated: boolean;
}

/** Sums the live session totals of agents (reported and estimated costs stay separate). */
export function rollup(agents: Agent[]): CostRollup {
  const result: CostRollup = { tokens: emptyTokens(), reportedUsd: 0, estimatedUsd: 0, hasTokens: false, hasReported: false, hasEstimated: false };
  agents.forEach((agent) => {
    if (agent.kind !== "agent") return;
    const tokens = agent.tokens ?? (agent.inputTokens !== undefined || agent.outputTokens !== undefined
      ? { ...emptyTokens(), input: agent.inputTokens ?? 0, output: agent.outputTokens ?? 0 }
      : undefined);
    if (tokens) {
      result.tokens = addTokenCounts(result.tokens, tokens);
      result.hasTokens = true;
    }
    if (agent.reportedCostUsd !== undefined) {
      result.reportedUsd += agent.reportedCostUsd;
      result.hasReported = true;
    }
    if (agent.estimatedCostUsd !== undefined) {
      result.estimatedUsd += agent.estimatedCostUsd;
      result.hasEstimated = true;
    }
  });
  return result;
}

export function shortModel(model?: { providerID: string; id: string }) {
  if (!model) return undefined;
  const name = model.id.split("/").at(-1) ?? model.id;
  return name.length > 26 ? `${name.slice(0, 25)}…` : name;
}

export function agentCountLabel(count: number) {
  return `${count} ${count === 1 ? "agent" : "agents"}`;
}

import type { ModelIdentity, TokenCounts, UsageSummary, UsageTotals } from "../src/types.js";

export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface SessionUsage {
  tokens: TokenCounts;
  reportedUsd: number;
  estimatedUsd: number;
  modelKey?: string;
  /** Tokens attributed to each model, so the estimate can always be recomputed from scratch. */
  byModel?: Record<string, TokenCounts>;
}

export interface UsageDelta {
  tokens: TokenCounts;
  reportedUsd: number;
  estimatedUsd: number;
}

export interface UsageStoreData {
  sessions: Record<string, SessionUsage>;
  daily: Record<string, UsageTotals>;
  trackingSince?: string;
}

export const emptyTokens = (): TokenCounts => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
export const emptyTotals = (): UsageTotals => ({ tokens: emptyTokens(), reportedUsd: 0, estimatedUsd: 0 });

export function modelKey(model?: ModelIdentity | { providerID?: string; id?: string }): string | undefined {
  return model?.providerID && model.id ? `${model.providerID}/${model.id}` : undefined;
}

/** Estimated cost in USD from token counts and a price per million tokens. Reasoning is billed as output. */
export function estimateCost(tokens: TokenCounts, price: Price): number {
  return (
    tokens.input * price.input +
    (tokens.output + tokens.reasoning) * price.output +
    tokens.cacheRead * price.cacheRead +
    tokens.cacheWrite * price.cacheWrite
  ) / 1_000_000;
}

export function addTokens(left: TokenCounts, right: TokenCounts): TokenCounts {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    reasoning: left.reasoning + right.reasoning,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
  };
}

function positiveDifference(next: TokenCounts, previous: TokenCounts): TokenCounts {
  const diff = (a: number, b: number) => Math.max(0, a - b);
  return {
    input: diff(next.input, previous.input),
    output: diff(next.output, previous.output),
    reasoning: diff(next.reasoning, previous.reasoning),
    cacheRead: diff(next.cacheRead, previous.cacheRead),
    cacheWrite: diff(next.cacheWrite, previous.cacheWrite),
  };
}

export function localDay(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Tracks token usage per session and keeps reported cost (from OpenCode) separate from estimated
 * cost (tokens times model pricing) so the two can be compared.
 */
export class UsageTracker {
  private readonly prices = new Map<string, Price>();
  private readonly unpriced = new Set<string>();

  constructor(private readonly data: UsageStoreData) {}

  setPrices(entries: Array<{ key: string; price: Price }>) {
    this.prices.clear();
    entries.forEach(({ key, price }) => this.prices.set(key, price));
  }

  get priceCount() {
    return this.prices.size;
  }

  priceFor(key?: string): Price | undefined {
    return key ? this.prices.get(key) : undefined;
  }

  session(sessionId: string): SessionUsage | undefined {
    return this.data.sessions[sessionId];
  }

  private estimateSession(byModel: Record<string, TokenCounts>): number {
    let total = 0;
    for (const [key, tokens] of Object.entries(byModel)) {
      const price = this.priceFor(key);
      if (price) total += estimateCost(tokens, price);
      else if (key !== "unknown") this.unpriced.add(key);
    }
    return total;
  }

  /**
   * Records absolute totals for a session. The first observation sets a baseline and is not
   * credited to the daily buckets; later growth is. The estimate is recomputed from per-model
   * tokens each time, so late prices, restarts and model switches all heal themselves.
   */
  apply(sessionId: string, tokens: TokenCounts, reportedUsd: number | undefined, model?: ModelIdentity, at = new Date()): UsageDelta | null {
    const key = modelKey(model);
    let existing = this.data.sessions[sessionId];
    if (!existing) {
      const byModel = { [key ?? "unknown"]: { ...tokens } };
      this.data.sessions[sessionId] = existing = {
        tokens: { ...tokens }, reportedUsd: reportedUsd ?? 0, estimatedUsd: 0, modelKey: key, byModel,
      };
      existing.estimatedUsd = this.estimateSession(byModel);
      this.data.trackingSince ??= at.toISOString();
      return null;
    }
    const attributed = key ?? existing.modelKey ?? "unknown";
    existing.byModel ??= { [existing.modelKey ?? attributed]: { ...existing.tokens } };
    const grown = positiveDifference(tokens, existing.tokens);
    const reportedDelta = reportedUsd === undefined ? 0 : Math.max(0, reportedUsd - existing.reportedUsd);
    const price = this.priceFor(attributed);
    const estimatedDelta = price ? estimateCost(grown, price) : 0;
    const changed = reportedDelta > 0 || Object.values(grown).some((value) => value > 0);
    existing.byModel[attributed] = addTokens(existing.byModel[attributed] ?? emptyTokens(), grown);
    existing.tokens = {
      input: Math.max(existing.tokens.input, tokens.input),
      output: Math.max(existing.tokens.output, tokens.output),
      reasoning: Math.max(existing.tokens.reasoning, tokens.reasoning),
      cacheRead: Math.max(existing.tokens.cacheRead, tokens.cacheRead),
      cacheWrite: Math.max(existing.tokens.cacheWrite, tokens.cacheWrite),
    };
    if (reportedUsd !== undefined) existing.reportedUsd = Math.max(existing.reportedUsd, reportedUsd);
    if (key) existing.modelKey = key;
    existing.estimatedUsd = this.estimateSession(existing.byModel);
    if (!changed) return null;
    const day = localDay(at);
    const bucket = (this.data.daily[day] ??= emptyTotals());
    bucket.tokens = addTokens(bucket.tokens, grown);
    bucket.reportedUsd += reportedDelta;
    bucket.estimatedUsd += estimatedDelta;
    return { tokens: grown, reportedUsd: reportedDelta, estimatedUsd: estimatedDelta };
  }

  summary(at = new Date()): UsageSummary {
    const allTime = emptyTotals();
    Object.values(this.data.daily).forEach((day) => {
      allTime.tokens = addTokens(allTime.tokens, day.tokens);
      allTime.reportedUsd += day.reportedUsd;
      allTime.estimatedUsd += day.estimatedUsd;
    });
    return {
      today: this.data.daily[localDay(at)] ?? emptyTotals(),
      allTime,
      trackingSince: this.data.trackingSince,
      unpricedModels: [...this.unpriced],
    };
  }

  /** Keeps the persisted session map bounded. */
  prune(limit = 800) {
    const keys = Object.keys(this.data.sessions);
    if (keys.length <= limit) return;
    keys.slice(0, keys.length - limit).forEach((key) => { delete this.data.sessions[key]; });
  }
}

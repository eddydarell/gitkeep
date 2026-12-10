import type { Agent, TokenCounts } from "../../types";

/** A gravestone stands for 24 hours, then fades. */
export const GRAVE_TTL_MS = 24 * 60 * 60 * 1000;
export const GRAVE_RECORDS_KEY = "gitkeep-grave-records";

/** A bounded, locally stored snapshot of the failure; it may contain sensitive conversation text. */
export interface GraveFailureContext {
  prompt?: string;
  responses: string[];
  error?: { type?: string; message?: string; status?: number };
}

/** What is remembered about a failed run. */
export interface GraveRecord {
  id: string;
  villageId: string;
  /** Which of the stone positions in the graveyard this one occupies. */
  slot: number;
  failedAt: number;
  agentName: string;
  role: string;
  sessionId: string;
  parentSessionId?: string;
  harness?: string;
  model?: string;
  branch?: string;
  /** The tool the agent was using when the run failed. */
  toolName?: string;
  activity?: string;
  tokens?: TokenCounts;
  costUsd?: number;
  costKind?: "reported" | "estimated";
  failureContext?: GraveFailureContext;
  /** A stone from before details were kept. */
  legacy?: boolean;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown, max: number) => (typeof value === "string" && value ? value.slice(0, max) : undefined);

function parseRecord(value: unknown): GraveRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !finite(raw.failedAt) || !finite(raw.slot)) return null;
  const tokens = raw.tokens && typeof raw.tokens === "object" ? (raw.tokens as Record<string, unknown>) : null;
  const context = raw.failureContext && typeof raw.failureContext === "object" ? raw.failureContext as Record<string, unknown> : null;
  const error = context?.error && typeof context.error === "object" ? context.error as Record<string, unknown> : null;
  return {
    id: raw.id.slice(0, 80), villageId: text(raw.villageId, 100) ?? "default", slot: Math.max(0, Math.floor(raw.slot)), failedAt: raw.failedAt,
    agentName: text(raw.agentName, 80) ?? "An agent", role: text(raw.role, 80) ?? "", sessionId: text(raw.sessionId, 100) ?? "", parentSessionId: text(raw.parentSessionId, 100),
    harness: text(raw.harness, 30), model: text(raw.model, 120), branch: text(raw.branch, 120), toolName: text(raw.toolName, 60), activity: text(raw.activity, 30),
    tokens: tokens ? {
      input: Number(tokens.input) || 0, output: Number(tokens.output) || 0, reasoning: Number(tokens.reasoning) || 0,
      cacheRead: Number(tokens.cacheRead) || 0, cacheWrite: Number(tokens.cacheWrite) || 0,
    } : undefined,
    costUsd: finite(raw.costUsd) ? raw.costUsd : undefined,
    costKind: raw.costKind === "reported" || raw.costKind === "estimated" ? raw.costKind : undefined,
    failureContext: context ? {
      prompt: text(context.prompt, 8000),
      responses: (Array.isArray(context.responses) ? context.responses : []).slice(-3).map((value) => text(value, 4000)).filter((value): value is string => Boolean(value)),
      error: error ? { type: text(error.type, 100), message: text(error.message, 2000), status: finite(error.status) ? error.status : undefined } : undefined,
    } : undefined,
    legacy: raw.legacy === true ? true : undefined,
  };
}

/** Tolerant parse of the persisted `{ [villageId]: GraveRecord[] }` store. */
export function parseGraveRecords(json: string | null | undefined): Record<string, GraveRecord[]> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const result: Record<string, GraveRecord[]> = {};
    for (const [key, list] of Object.entries(value as Record<string, unknown>)) {
      if (Array.isArray(list)) result[key] = list.map(parseRecord).filter((item): item is GraveRecord => item !== null);
    }
    return result;
  } catch {
    return {};
  }
}

export const isExpired = (record: GraveRecord, now: number, ttl = GRAVE_TTL_MS) => now - record.failedAt >= ttl;

/** Records still within their day. */
export function pruneGraves(records: readonly GraveRecord[], now: number, ttl = GRAVE_TTL_MS): GraveRecord[] {
  return records.filter((record) => !isExpired(record, now, ttl));
}

export function msLeft(record: GraveRecord, now: number, ttl = GRAVE_TTL_MS) {
  return Math.max(0, record.failedAt + ttl - now);
}

/** A free stone position, or the oldest stone's when all are taken (that one is evicted). */
export function chooseSlot(records: readonly GraveRecord[], max: number): { slot: number; evict?: GraveRecord } {
  const taken = new Set(records.map((record) => record.slot));
  for (let slot = 0; slot < max; slot += 1) if (!taken.has(slot)) return { slot };
  const oldest = [...records].sort((a, b) => a.failedAt - b.failedAt)[0];
  return { slot: oldest.slot, evict: oldest };
}

export function recordFromAgent(agent: Agent, slot: number, now: number, serial: number): GraveRecord {
  const cost = agent.reportedCostUsd ?? agent.estimatedCostUsd;
  return {
    id: `g-${now.toString(36)}-${serial}`, villageId: agent.villageId ?? "default", slot, failedAt: now,
    agentName: agent.name, role: agent.role, sessionId: agent.sessionId, parentSessionId: agent.parentSessionId,
    harness: agent.harness ?? "opencode", model: agent.model ? `${agent.model.providerID}/${agent.model.id}` : undefined, branch: agent.branch,
    toolName: agent.toolName, activity: agent.activity, tokens: agent.tokens ? { ...agent.tokens } : undefined,
    costUsd: cost, costKind: agent.reportedCostUsd !== undefined ? "reported" : agent.estimatedCostUsd !== undefined ? "estimated" : undefined,
  };
}

/** Stones for failures counted before records were kept. They get a day from now, with no details. */
export function legacyRecords(villageId: string, count: number, now: number, max: number): GraveRecord[] {
  return Array.from({ length: Math.min(max, Math.max(0, Math.floor(count))) }, (_, slot) => ({
    id: `g-legacy-${slot}-${now.toString(36)}`, villageId, slot, failedAt: now, agentName: "A fallen agent", role: "", sessionId: "", legacy: true,
  }));
}

import type { AgentActivity, AgentState, ModelIdentity, TokenCounts } from "../src/types.js";
import { activityForTool } from "../src/activity.js";
import { safeToolName, stateForEvent } from "./privacy.js";

export interface EventInterpretation {
  sessionId: string;
  type: string;
  state: AgentState | null;
  activity?: AgentActivity;
  /** Tool in use; `undefined` clears any previous tool. */
  toolName?: string;
  outcome?: "success" | "failure";
  usage?: { tokens: TokenCounts; costUsd?: number };
  model?: ModelIdentity;
  parentSessionId?: string;
  role?: string;
  directory?: string;
}

type Dynamic = Record<string, unknown>;
const record = (value: unknown): Dynamic => (typeof value === "object" && value !== null ? value as Dynamic : {});
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function parseTokens(value: unknown): TokenCounts | undefined {
  const tokens = record(value);
  if (!Object.keys(tokens).length) return undefined;
  const cache = record(tokens.cache);
  return {
    input: count(tokens.input),
    output: count(tokens.output),
    reasoning: count(tokens.reasoning),
    cacheRead: count(cache.read),
    cacheWrite: count(cache.write),
  };
}

export function parseModel(value: unknown): ModelIdentity | undefined {
  const model = record(value);
  const providerID = text(model.providerID);
  const id = text(model.id);
  return providerID && id && /^[\w./:@+-]{1,120}$/.test(providerID) && /^[\w./:@+-]{1,160}$/.test(id) ? { providerID, id } : undefined;
}

const safeRole = (value: unknown) => {
  const role = text(value);
  return role && /^[a-z0-9 _.-]{1,40}$/i.test(role) ? role : undefined;
};

/**
 * Reduces a raw OpenCode event to the few facts Gitkeep keeps: neutral state, what the agent is
 * visibly doing, validated tool names, token counts and costs. Prompt, argument and output text
 * are never read.
 */
export function interpretEvent(input: unknown, calls: Map<string, string>): EventInterpretation | null {
  const root = record(input);
  const event = root.payload && typeof root.payload === "object" ? record(root.payload) : root;
  const type = text(event.type) ?? "";
  const props = Object.keys(record(event.data)).length ? record(event.data) : record(event.properties);
  const session = record(props.session);
  const sessionId = text(props.sessionID) ?? text(session.id) ?? text(record(props.form).sessionID);
  if (!sessionId || !type) return null;
  const location = record(event.location);
  const result: EventInterpretation = { sessionId, type, state: null, directory: text(location.directory) };

  let state = stateForEvent(type);
  const callId = text(props.id);
  if (type.includes("tool.input.started")) {
    const name = safeToolName(props.name);
    if (callId && name) {
      if (calls.size > 500) calls.delete(calls.keys().next().value as string);
      calls.set(callId, name);
    }
    result.toolName = name;
    result.activity = activityForTool(name);
  } else if (type.includes("tool.called")) {
    const name = callId ? calls.get(callId) : undefined;
    result.toolName = name;
    result.activity = activityForTool(name);
  } else if (type.includes("tool.success") || type.includes("tool.failed")) {
    if (callId) calls.delete(callId);
    result.outcome = type.includes("tool.failed") ? "failure" : "success";
    result.activity = "thinking";
  } else if (type.includes("skill.activated")) {
    result.toolName = "skill";
    result.activity = "skill";
  } else if (type.includes("permission.asked") || type.includes("form.created")) {
    result.activity = "permission";
  } else if (type.includes("reasoning.started") || type.includes("step.started") || type.includes("execution.started") ||
             type.includes("permission.replied") || type.includes("form.replied") || type.includes("form.cancelled") || type.includes("retry.scheduled") || type.includes("compaction.ended") ||
             type.includes("compaction.failed") || type.includes("shell.ended")) {
    result.activity = "thinking";
  } else if (type.includes("text.started")) {
    result.activity = "writing";
    state ??= "working";
  } else if (type.includes("compaction.started")) {
    result.activity = "compacting";
    state ??= "working";
  } else if (type.includes("shell.started")) {
    result.activity = "shell";
    state ??= "working";
  } else if (state === "complete") {
    result.activity = "idle";
  }
  result.state = state;
  if (type.includes("execution.failed")) result.outcome = "failure";

  if (type.includes("usage.updated")) {
    const tokens = parseTokens(props.tokens);
    if (tokens) result.usage = { tokens, costUsd: typeof props.cost === "number" && props.cost >= 0 ? props.cost : undefined };
  }
  if (type.includes("model.selected") || type.includes("step.started") || type.includes("session.created")) {
    result.model = parseModel(props.model);
  }
  if (type.includes("session.created")) {
    result.parentSessionId = text(props.parentID);
    result.role = safeRole(props.agent);
  }
  if (type.includes("agent.selected") || type.includes("step.started")) result.role = safeRole(props.agent) ?? result.role;

  const meaningful = result.state !== null || result.activity !== undefined || result.usage || result.model || result.parentSessionId || result.role;
  return meaningful ? result : null;
}

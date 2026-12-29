import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import type { Agent, AgentQuestionField, OpenCodeModelOption, SetupStatus, Village } from "../src/types.js";
import { reconciledAgentState } from "./privacy.js";
import { parseModel, parseTokens } from "./events.js";
import type { Price } from "./usage.js";
import type { VillageDirectory } from "./harness/registry.js";

type Dynamic = Record<string, unknown>;
let client: ReturnType<typeof OpenCode.make> | null = null;

function record(value: unknown): Dynamic {
  return typeof value === "object" && value !== null ? value as Dynamic : {};
}

function str(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function questionField(value: unknown): AgentQuestionField | null {
  const field = record(value);
  const key = str(field.key).slice(0, 100);
  const type = str(field.type);
  if (!key || field.hidden === true || !["string", "number", "integer", "boolean", "multiselect", "external"].includes(type)) return null;
  const options = Array.isArray(field.options) ? field.options.flatMap((entry) => {
    const option = record(entry);
    const optionValue = str(option.value).slice(0, 500);
    const label = str(option.label).slice(0, 200);
    return optionValue && label ? [{ value: optionValue, label, description: str(option.description).slice(0, 500) || undefined }] : [];
  }).slice(0, 100) : undefined;
  const defaultValue = field.default;
  const safeDefault = typeof defaultValue === "string" ? defaultValue.slice(0, 10_000)
    : typeof defaultValue === "number" && Number.isFinite(defaultValue) ? defaultValue
    : typeof defaultValue === "boolean" ? defaultValue
    : Array.isArray(defaultValue) && defaultValue.every((item) => typeof item === "string") ? defaultValue.slice(0, 100).map((item) => item.slice(0, 500))
    : undefined;
  const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
  let url: string | undefined;
  if (type === "external") {
    try {
      const parsed = new URL(str(field.url));
      if (parsed.protocol === "https:" || parsed.protocol === "http:") url = parsed.href.slice(0, 2000);
    } catch { /* Omit invalid external links. */ }
  }
  return {
    key,
    type: type as AgentQuestionField["type"],
    title: str(field.title).slice(0, 200) || undefined,
    description: str(field.description).slice(0, 2000) || undefined,
    required: typeof field.required === "boolean" ? field.required : undefined,
    placeholder: str(field.placeholder).slice(0, 200) || undefined,
    format: ["email", "uri", "date", "date-time"].includes(str(field.format)) ? field.format as AgentQuestionField["format"] : undefined,
    minimum: finite(field.minimum),
    maximum: finite(field.maximum),
    minLength: finite(field.minLength),
    maxLength: finite(field.maxLength),
    options,
    custom: typeof field.custom === "boolean" ? field.custom : undefined,
    default: safeDefault,
    url,
  };
}

export async function discoverOpenCode(): Promise<SetupStatus> {
  try {
    const discovered = await Service.discover();
    if (!discovered) {
      client = null;
      return { opencode: "stopped", gh: "unknown", message: "No registered OpenCode service found" };
    }
    client = OpenCode.make({ baseUrl: discovered.url, headers: Service.headers(discovered) });
    await client.server.info();
    return { opencode: "connected", opencodeUrl: discovered.url, gh: "unknown" };
  } catch (error) {
    client = null;
    return { opencode: "error", gh: "unknown", message: error instanceof Error ? error.message : "Connection failed" };
  }
}

export async function startOpenCode(): Promise<SetupStatus> {
  const ensured = await Service.ensure();
  client = OpenCode.make({ baseUrl: ensured.url, headers: Service.headers(ensured) });
  await client.server.info();
  return { opencode: "connected", opencodeUrl: ensured.url, gh: "unknown" };
}

export async function reconcileVillage(village: Village, directory = village.path, branch = village.branch, previousAgents: Agent[] = [], source = client): Promise<Agent[]> {
  return reconcileSessions(directory, previousAgents, () => ({ villageId: village.id, branch }), source);
}

/** Reconcile the shared service across projects, including sessions with no registered realm. */
export async function reconcileUniversal(previousAgents: Agent[], match: (directory: string) => VillageDirectory | undefined, source = client): Promise<Agent[]> {
  return reconcileSessions(undefined, previousAgents, (directory) => match(directory), source);
}

async function reconcileSessions(directory: string | undefined, previousAgents: Agent[], match: (directory: string) => { villageId: string; branch?: string } | undefined, source = client): Promise<Agent[]> {
  if (!source) return [];
  try {
    const [response, activeSessions] = await Promise.all([
      source.session.list({ directory, limit: 200 }),
      source.session.active().catch(() => null),
    ]);
    const list = Array.isArray(response.data) ? [...response.data] : [];
    if (!directory) {
      let cursor = response.cursor?.next;
      const visited = new Set<string>();
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor);
        const page = await source.session.list({ limit: 200, cursor });
        list.push(...page.data);
        cursor = page.cursor?.next;
      }
    }
    const locations = new Set(list.map((item) => str(record(record(item).location).directory, directory ?? "")).filter(Boolean));
    if (!locations.size && directory) locations.add(directory);
    const requests = await Promise.all([...locations].map(async (location) => {
      const scope = { location: { directory: location } };
      const [permissions, forms] = await Promise.all([
        Promise.resolve().then(() => source.permission.request.list(scope)).catch(() => null),
        Promise.resolve().then(() => source.form.list(scope)).catch(() => null),
      ]);
      return { permissions, forms };
    }));
    const questions = new Map<string, { formId: string; title: string; fields: AgentQuestionField[] }>();
    const pending = new Map<string, Dynamic>();
    for (const result of requests) {
      const formList = record(result.forms).data;
      (Array.isArray(formList) ? formList : []).forEach((item) => {
        const form = record(item);
        const sessionID = str(form.sessionID);
        const formId = str(form.id);
        if (!sessionID || !formId || questions.has(sessionID)) return;
        const fields = Array.isArray(form.fields) ? form.fields.map(questionField).filter((field): field is AgentQuestionField => field !== null).slice(0, 30) : [];
        questions.set(sessionID, { formId, title: str(form.title).slice(0, 200) || "Agent question", fields });
      });
      const pendingRequestList = record(result.permissions).data;
      (Array.isArray(pendingRequestList) ? pendingRequestList : []).forEach((item) => {
        const request = record(item);
        const sessionID = str(request.sessionID);
        if (sessionID) pending.set(sessionID, request);
      });
    }
    const active = record(activeSessions);
    return (directory ? list.slice(0, 200) : list).map((item, index) => {
      const session = record(item);
      const sessionDirectory = str(record(session.location).directory, directory ?? "");
      const realm = match(sessionDirectory);
      const id = str(session.id, `unknown-${index}`);
      const permissionRequest = pending.get(id);
      const question = questions.get(id);
      const state = reconciledAgentState(
        activeSessions === null ? undefined : record(active[id]).type === "running",
        Boolean(permissionRequest || question),
        previousAgents.find((agent) => agent.sessionId === id)?.state,
      );
      const tokens = record(session.tokens);
      const parsedTokens = parseTokens(session.tokens);
      const parentId = str(session.parentID);
      return {
        id: `session-${id}`,
        sessionId: id,
        name: `Agent ${id.slice(0, 6)}`,
        role: str(session.agent, "Coding agent"),
        state,
        kind: "agent" as const,
        color: state === "attention" ? "#c97c5c" : state === "working" ? "#8eaa77" : "#c6a45d",
        villageId: realm?.villageId,
        location: sessionDirectory,
        branch: realm?.branch,
        inputTokens: typeof tokens.input === "number" ? tokens.input : undefined,
        outputTokens: typeof tokens.output === "number" ? tokens.output : undefined,
        tokens: parsedTokens,
        reportedCostUsd: typeof session.cost === "number" ? session.cost : undefined,
        model: parseModel(session.model),
        parentSessionId: parentId || undefined,
        sessionTitle: str(session.title).slice(0, 120) || undefined,
        permission: permissionRequest ? {
          requestId: str(permissionRequest.id),
          action: str(permissionRequest.action, "OpenCode action"),
          resources: Array.isArray(permissionRequest.resources) ? permissionRequest.resources.map((resource) => str(resource)).slice(0, 10) : [],
          message: str(permissionRequest.message) || undefined,
        } : undefined,
        question,
      };
    });
  } catch {
    return [];
  }
}

export async function subscribeEvents(onEvent: (event: unknown) => void) {
  if (!client) throw new Error("OpenCode is not connected");
  const activeClient = client;
  const controller = new AbortController();
  const task = (async () => {
    for await (const event of activeClient.event.subscribe({ signal: controller.signal })) {
      onEvent(event);
    }
  })();
  return {
    close: () => controller.abort(),
    done: task,
  };
}

/** Fetch conversation only for a failure snapshot; callers bound and filter the result. */
export async function exportOpenCodeMessages(sessionID: string) {
  if (!client) throw new Error("OpenCode is not connected");
  const result = await client.session.export({ sessionID });
  return result.messages;
}

export async function createOpenCodeSession(directory: string, title: string, model?: { providerID: string; id: string }) {
  if (!client) throw new Error("OpenCode is not connected");
  return client.session.create({ location: { directory }, title, ...(model ? { model } : {}) });
}

export async function promptOpenCodeSession(sessionID: string, text: string) {
  if (!client) throw new Error("OpenCode is not connected");
  return client.session.prompt({ sessionID, text });
}

function modelOption(value: unknown): OpenCodeModelOption | null {
  const model = record(value);
  const providerID = str(model.providerID);
  const id = str(model.id, str(model.modelID));
  const name = str(model.name, id);
  if (!providerID || !id || !/^[\w./:@+-]{1,120}$/.test(providerID) || !/^[\w./:@+-]{1,160}$/.test(id)) return null;
  return { providerID, id, name: (name || id).slice(0, 200) };
}

/** Lists the chat models OpenCode can start a session with, plus its default. */
export async function listOpenCodeModels(directory?: string) {
  if (!client) throw new Error("OpenCode is not connected");
  const location = directory ? { directory } : undefined;
  const [response, defaultResponse] = await Promise.all([
    client.model.list({ location }),
    client.model.default({ location }).catch(() => null),
  ]);
  const data = Array.isArray(response.data) ? response.data : [];
  const models: OpenCodeModelOption[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const raw = record(item);
    if (raw.enabled === false || (typeof raw.type === "string" && raw.type !== "chat")) continue;
    const option = modelOption(raw);
    if (!option) continue;
    const key = `${option.providerID}/${option.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    models.push(option);
  }
  models.sort((a, b) => a.providerID.localeCompare(b.providerID) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { models, defaultModel: modelOption(record(defaultResponse).data) };
}

export async function replyToPermission(sessionID: string, requestID: string, decision: "once" | "always" | "reject", source = client) {
  if (!source) throw new Error("OpenCode is not connected");
  const requests = await source.permission.list({ sessionID });
  if (!requests.some((request) => request.id === requestID && request.sessionID === sessionID)) {
    throw new Error("Permission request is no longer pending");
  }
  return source.permission.reply({ sessionID, requestID, decision });
}

export async function replyToForm(sessionID: string, formID: string, answer: Record<string, string | number | boolean | string[]>, source = client) {
  if (!source) throw new Error("OpenCode is not connected");
  const forms = await source.session.form.list({ sessionID });
  if (!forms.some((form) => form.id === formID && form.sessionID === sessionID)) throw new Error("Question is no longer pending");
  return source.session.form.reply({ sessionID, formID, answer });
}

export async function cancelOpenCodeForm(sessionID: string, formID: string, source = client) {
  if (!source) throw new Error("OpenCode is not connected");
  const forms = await source.session.form.list({ sessionID });
  if (!forms.some((form) => form.id === formID && form.sessionID === sessionID)) throw new Error("Question is no longer pending");
  return source.session.form.cancel({ sessionID, formID, message: "Rejected by user" });
}

/** Reads per-million-token prices from OpenCode's model list, keyed by provider/model. */
export async function loadModelPrices(): Promise<Array<{ key: string; price: Price }>> {
  if (!client) return [];
  try {
    const response = await client.model.list();
    const models = Array.isArray(response.data) ? response.data : [];
    const result: Array<{ key: string; price: Price }> = [];
    for (const item of models) {
      const model = record(item);
      const tiers = Array.isArray(model.cost) ? model.cost.map(record) : [];
      const base = tiers.find((tier) => !tier.tier) ?? tiers[0];
      if (!base) continue;
      const cache = record(base.cache);
      const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
      const price: Price = { input: num(base.input), output: num(base.output), cacheRead: num(cache.read), cacheWrite: num(cache.write) };
      const provider = str(model.providerID);
      for (const name of [str(model.modelID), str(model.id)]) {
        if (provider && name) result.push({ key: `${provider}/${name}`, price });
      }
    }
    return result;
  } catch {
    return [];
  }
}

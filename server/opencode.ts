import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import type { Agent, SetupStatus, Village } from "../src/types.js";
import { reconciledAgentState } from "./privacy.js";
import { parseModel, parseTokens } from "./events.js";
import type { Price } from "./usage.js";

type Dynamic = Record<string, unknown>;
let client: ReturnType<typeof OpenCode.make> | null = null;

function record(value: unknown): Dynamic {
  return typeof value === "object" && value !== null ? value as Dynamic : {};
}

function str(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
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

export async function reconcileVillage(village: Village, directory = village.path, branch = village.branch, previousAgents: Agent[] = []): Promise<Agent[]> {
  if (!client) return [];
  try {
    const [response, activeSessions, pendingPermissions] = await Promise.all([
      client.session.list({ directory }),
      client.session.active().catch(() => null),
      client.permission.request.list().catch(() => []),
    ]);
    const list = Array.isArray(response.data) ? response.data : [];
    const active = record(activeSessions);
    const pending = new Map<string, Dynamic>();
    const pendingRequestList = record(pendingPermissions).data;
    (Array.isArray(pendingRequestList) ? pendingRequestList : []).forEach((item) => {
      const request = record(item);
      const sessionID = str(request.sessionID);
      if (sessionID) pending.set(sessionID, request);
    });
    return list.slice(0, 200).map((item, index) => {
      const session = record(item);
      const id = str(session.id, `unknown-${index}`);
      const permissionRequest = pending.get(id);
      const state = reconciledAgentState(
        activeSessions === null ? undefined : record(active[id]).type === "running",
        Boolean(permissionRequest),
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
        villageId: village.id,
        location: directory,
        branch,
        inputTokens: typeof tokens.input === "number" ? tokens.input : undefined,
        outputTokens: typeof tokens.output === "number" ? tokens.output : undefined,
        tokens: parsedTokens,
        reportedCostUsd: typeof session.cost === "number" ? session.cost : undefined,
        model: parseModel(session.model),
        parentSessionId: parentId || undefined,
        permission: permissionRequest ? {
          requestId: str(permissionRequest.id),
          action: str(permissionRequest.action, "OpenCode action"),
          resources: Array.isArray(permissionRequest.resources) ? permissionRequest.resources.map((resource) => str(resource)).slice(0, 10) : [],
          message: str(permissionRequest.message) || undefined,
        } : undefined,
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

export async function createOpenCodeSession(directory: string, title: string) {
  if (!client) throw new Error("OpenCode is not connected");
  return client.session.create({ location: { directory }, title });
}

export async function promptOpenCodeSession(sessionID: string, text: string) {
  if (!client) throw new Error("OpenCode is not connected");
  return client.session.prompt({ sessionID, text });
}

export async function replyToPermission(sessionID: string, requestID: string, decision: "once" | "always" | "reject") {
  if (!client) throw new Error("OpenCode is not connected");
  const requests = await client.permission.request.list();
  if (!requests.data.some((request) => request.id === requestID && request.sessionID === sessionID)) {
    throw new Error("Permission request is no longer pending");
  }
  return client.permission.reply({ sessionID, requestID, decision });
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

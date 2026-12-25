import express, { type Request, type Response, type NextFunction } from "express";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { platform } from "node:os";
import type { Agent, ChronicleEntry, GitCommit, HarnessId, HarnessInfo, GitHubIssue, GitHubProject, GitHubProjectItem, SetupStatus, Village, Worktree } from "../src/types.js";
import { addChronicle, readStore, snapshot, updateStore, villageIdForPath } from "./store.js";
import { cancelOpenCodeForm, createOpenCodeSession, discoverOpenCode, exportOpenCodeMessages, listOpenCodeModels, loadModelPrices, promptOpenCodeSession, reconcileVillage, reconcileUniversal, replyToForm, replyToPermission, startOpenCode, subscribeEvents } from "./opencode.js";
import { extractFailureContext, type FailureContext } from "./failure-context.js";
import { matchVillageDirectory, registry, type VillageDirectory } from "./harness/registry.js";
import { safeEventSummary, safeLogContent, safeToolName, stateForEvent } from "./privacy.js";
import { interpretEvent, latestOpenCodePrompt, parseModel } from "./events.js";
import { UsageTracker } from "./usage.js";
import { assignAgentNames, pickAgentName } from "./names.js";
import { collectRepoFacts } from "./facts.js";
import { PrPoller } from "./github/pr/poller.js";
import { acknowledgePrActivity, observePrActivity, rebaselineDeploymentMapping, rebaselineRepositoryScope, trackedPrs } from "./github/pr/activity.js";
import type { Announcement, DeploymentEnvironment } from "./github/pr/model.js";
import { createDeploymentTracker } from "./github/pr/deployments.js";
import { parseEnvironmentMappings, suggestEnvironments } from "./github/pr/deployment-config.js";
import { fetchEnvironmentNames } from "./github/pr/environment-discovery.js";
import { resolveToken } from "./github/pr/token.js";
import { PrSeenConflict, registerPrRoutes, onPrEvents } from "./github/pr/routes.js";
import { ConnectorManager } from "./mcp/manager.js";
import { registerSignalRoutes, onSignalEvents } from "./mcp/routes.js";
import { registerBalladRoutes } from "./ballad/routes.js";
import { createStatsService, registerStatsRoutes, onStatsEvents, type StatsService } from "./stats/index.js";
import { registerSettingsRoutes } from "./settings/routes.js";
import { registerSpotifyRoutes } from "./spotify/routes.js";
import { createPomodoroStore, registerPomodoroRoutes } from "./pomodoro/routes.js";
import { IntegrationManager } from "./integrations/manager.js";
import { onIntegrationEvents, registerIntegrationRoutes } from "./integrations/routes.js";

const execFileAsync = promisify(execFile);
const app = express();
const PORT = Number(process.env.PORT ?? 4174);
const HOST = "127.0.0.1";
const offlineDemo = process.env.GITKEEP_OFFLINE_DEMO === "1";
const __dirname = dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === "production";
const clients = new Set<Response>();
let setup: SetupStatus = { opencode: "unknown", gh: "unknown" };
let agents: Agent[] = [];
let externalAgents: Agent[] = [];
let villageDirectories: VillageDirectory[] = [];
let openCodeStream: Awaited<ReturnType<typeof subscribeEvents>> | null = null;
let reconnecting = false;
let playbackDelayMs = 0;
let stats: StatsService | null = null;
let currentMode: "demo" | "live" = "demo";

function isLoopback(value = "") {
  return value === "127.0.0.1" || value === "::1" || value === "::ffff:127.0.0.1";
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  if (!isLoopback(req.socket.remoteAddress ?? "")) return res.status(403).json({ error: "Local connections only" });
  const host = (req.headers.host ?? "").split(":")[0].replace(/^\[|\]$/g, "");
  if (!isLoopback(host)) return res.status(403).json({ error: "Host is not allowed" });
  if (req.headers.origin) {
    const origin = new URL(req.headers.origin);
    const originHost = origin.hostname.replace(/^\[|\]$/g, "");
    if (originHost !== "localhost" && !isLoopback(originHost)) return res.status(403).json({ error: "Cross-origin request blocked" });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-gitkeep-request"] !== "1") {
    return res.status(403).json({ error: "Missing request guard" });
  }
  next();
});
app.use(express.json({ limit: "20kb" }));
app.use((req, res, next) => {
  if (currentMode !== "demo") return next();
  const path = req.path;
  const accountRequest =
    path.startsWith("/api/github/")
    || path === "/api/prs"
    || ["/api/prs/detail", "/api/prs/refresh", "/api/prs/environments", "/api/prs/repositories"].includes(path)
    || path === "/api/signals/refresh"
    || path === "/api/integrations/notices"
    || path === "/api/integrations/refresh"
    || /^\/api\/integrations\/[^/]+\/(?:connect|callback)$/.test(path)
    || /^\/api\/integrations\/accounts\/[^/]+\/refresh$/.test(path)
    || path.startsWith("/api/spotify/") && path !== "/api/spotify/logout"
    || path.startsWith("/api/ballad/")
    || path === "/api/ollama/models"
    || path === "/api/opencode/models"
    || /^\/api\/repositories\/[^/]+\/models$/.test(path)
    || path.startsWith("/api/permissions/")
    || path.startsWith("/api/questions/");
  if (!accountRequest) return next();
  return res.status(503).json({ error: "Switch to a live village to use connected accounts." });
});

function broadcast(payload: unknown) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  clients.forEach((client) => client.write(line));
}

// Short-lived handoff to the graveyard. Full details are stored only with the local grave, not in the chronicle.
const failureContexts = new Map<string, { at: number; result: Promise<FailureContext> }>();
const failureKey = (sessionId: string, at: number) => JSON.stringify([sessionId, at]);
const recordedOpenCodePrompts = new Set<string>();
const openCodePromptReads = new Map<string, Promise<void>>();

async function recordOpenCodePrompt(sessionId: string, villageId: string, agentName: string) {
  if (openCodePromptReads.has(sessionId)) return openCodePromptReads.get(sessionId);
  const read = (async () => {
    const messages = await exportOpenCodeMessages(sessionId);
    const prompt = latestOpenCodePrompt(messages);
    if (!prompt) return;
    const promptId = prompt.id ?? prompt.text;
    const key = `${sessionId}:${promptId}`;
    if (recordedOpenCodePrompts.has(key)) return;
    const content = safeLogContent(prompt.text);
    if (!content) return;
    recordedOpenCodePrompts.add(key);
    if (recordedOpenCodePrompts.size > 1000) recordedOpenCodePrompts.delete(recordedOpenCodePrompts.values().next().value!);
    const entry: ChronicleEntry = {
      id: randomUUID(),
    at: new Date().toISOString(),
    sessionId,
    parentSessionId: agents.find((agent) => agent.sessionId === sessionId)?.parentSessionId,
    agentName,
      state: "working",
      activity: "thinking",
      villageId,
      summary: "user prompt",
      content,
    };
    await addChronicle(entry);
    broadcast({ type: "entry", entry });
    await pushSnapshot();
  })().catch(() => undefined).finally(() => openCodePromptReads.delete(sessionId));
  openCodePromptReads.set(sessionId, read);
  return read;
}

app.get("/api/grave-context", async (req, res) => {
  const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : "";
  const at = Number(req.query.at);
  const entry = failureContexts.get(failureKey(sessionId, at));
  res.setHeader("Cache-Control", "no-store");
  if (!entry || Date.now() - entry.at > 24 * 60 * 60 * 1000) return res.status(404).json({ error: "Failure details unavailable" });
  return res.json(await entry.result);
});

const toolCalls = new Map<string, string>();
let usageTracker: UsageTracker | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

async function tracker(): Promise<UsageTracker> {
  if (!usageTracker) usageTracker = new UsageTracker((await readStore()).usage);
  return usageTracker;
}

let usageRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/** Re-reads running totals from OpenCode, at most every few seconds, so costs stay close to live. */
function scheduleUsageRefresh() {
  if (usageRefreshTimer) return;
  usageRefreshTimer = setTimeout(() => {
    usageRefreshTimer = null;
    void updateAllVillages().then(pushSnapshot).catch(() => undefined);
  }, 2500);
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void tracker().then((active) => {
      active.prune();
      return updateStore(() => undefined);
    });
  }, 2000);
}

let pricesLoadedAt = 0;
let pricesLoading: Promise<void> | null = null;

async function refreshPrices() {
  const active = await tracker();
  const prices = await loadModelPrices();
  if (prices.length) {
    active.setPrices(prices);
    pricesLoadedAt = Date.now();
  }
}

/** Loads model pricing when missing or older than 30 minutes; concurrent callers share one request. */
async function ensurePrices() {
  if (currentMode === "demo") return;
  const active = await tracker();
  if (active.priceCount > 0 && Date.now() - pricesLoadedAt < 30 * 60_000) return;
  pricesLoading ??= refreshPrices().finally(() => { pricesLoading = null; });
  await pricesLoading;
}

async function currentSnapshot() {
  if (currentMode === "demo") return snapshot(setup, [], currentMode, playbackDelayMs, undefined, []);
  const active = await tracker();
  return snapshot(setup, [...agents, ...externalAgents], currentMode, playbackDelayMs, active.summary(), await harnessInfos());
}

async function harnessInfos(): Promise<HarnessInfo[]> {
  const store = await readStore();
  return registry.info(store.harnesses, { opencode: { found: setup.opencode === "connected", detail: "Connected to the OpenCode service" } });
}

async function harnessEnabled(id: HarnessId) {
  return (await readStore()).harnesses[id] !== false;
}

/** Folds sessions from the read-only harnesses into agents for the registered villages. */
async function updateExternalAgents() {
  if (currentMode !== "live") {
    externalAgents = [];
    return;
  }
  const active = await tracker();
  const found = registry.agents(villageDirectories, Date.now(), (await readStore()).universalMode);
  const previous = externalAgents;
  const named = assignAgentNames([...agents, ...found], [...agents, ...previous]).slice(agents.length);
  externalAgents = named.map((agent) => {
    if (agent.tokens) active.apply(agent.sessionId, agent.tokens, undefined, agent.model);
    const usage = active.session(agent.sessionId);
    return { ...agent, estimatedCostUsd: usage ? usage.estimatedUsd : undefined };
  });
}

async function updateAllVillages() {
  if (currentMode !== "live") {
    agents = [];
    externalAgents = [];
    villageDirectories = [];
    return;
  }
  const store = await readStore();
  const active = await tracker();
  await ensurePrices();
  const previousAgents = agents;
  const openCodeOn = currentMode === "live" && await harnessEnabled("opencode");
  const directories: VillageDirectory[] = [];
  const results = await Promise.all(store.villages.map(async (village) => {
    const listed = await execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: village.path, timeout: 5000 })
      .catch(() => ({ stdout: `worktree ${village.path}\nbranch refs/heads/${village.branch}` }));
    const requests = listed.stdout.split(/\n\n+/).map((block) => {
      const directory = block.match(/^worktree (.+)$/m)?.[1];
      const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? village.branch;
      if (directory) directories.push({ villageId: village.id, path: directory, branch });
      return directory && openCodeOn && !store.universalMode ? reconcileVillage(village, directory, branch, previousAgents) : Promise.resolve([]);
    });
    return (await Promise.all(requests)).flat();
  }));
  villageDirectories = directories;
  const discovered = store.universalMode && openCodeOn
    ? await reconcileUniversal(previousAgents, (directory) => matchVillageDirectory(directory, directories))
    : results.flat();
  agents = assignAgentNames(discovered, previousAgents).map((agent) => {
    const previous = previousAgents.find((item) => item.sessionId === agent.sessionId);
    if (agent.tokens) active.apply(agent.sessionId, agent.tokens, agent.reportedCostUsd, agent.model ?? previous?.model);
    const usage = active.session(agent.sessionId);
    const running = agent.state === "working" || agent.state === "thinking";
    return {
      ...agent,
      harness: "opencode" as const,
      model: agent.model ?? previous?.model,
      estimatedCostUsd: usage ? usage.estimatedUsd : undefined,
      toolName: agent.state === "working" ? previous?.toolName : undefined,
      activity: running ? previous?.activity : agent.state === "complete" ? "idle" as const : previous?.activity,
      lastOutcome: previous?.lastOutcome,
      lastOutcomeAt: previous?.lastOutcomeAt,
    };
  });
  await updateExternalAgents();
  await recordStats(store.villages, active);
  schedulePersist();
}

async function recordStats(villages: Village[], active: UsageTracker) {
  if (!stats) return;
  const all = [...agents, ...externalAgents];
  const total = active.summary().allTime;
  stats.record({ type: "usage", tokens: Object.values(total.tokens).reduce((sum, value) => sum + value, 0), usd: total.reportedUsd || total.estimatedUsd, total: true });
  stats.record({ type: "concurrency", n: all.filter((agent) => agent.kind === "agent" && (agent.state === "working" || agent.state === "thinking")).length });
  await Promise.all(villages.map(async (village) => {
    if (!stats) return;
    void stats.backfillRealm(village.id, village.path, () => ({ sessions: all.filter((agent) => agent.villageId === village.id && agent.kind === "agent").map((agent) => ({ harness: agent.harness ?? "opencode", sessionId: agent.sessionId, completed: agent.state === "complete" })) }));
    try {
      const email = (await execFileAsync("git", ["config", "user.email"], { cwd: village.path, timeout: 3000 })).stdout.trim();
      if (!email) return;
      const log = await execFileAsync("git", ["log", "--all", "--regexp-ignore-case", "-F", `--author=<${email}>`, "--format=%H %ct", "-n", "30"], { cwd: village.path, timeout: 5000 });
      log.stdout.split("\n").filter(Boolean).forEach((line) => {
        const [sha, ts] = line.split(" ");
        stats?.record({ type: "commit", realmId: village.id, sha, ts: Number(ts) * 1000 });
      });
    } catch { /* not a git checkout or no identity */ }
  }));
}

async function pushSnapshot() {
  broadcast({ type: "snapshot", snapshot: await currentSnapshot() });
}

async function handleOpenCodeEvent(input: unknown) {
  if (currentMode !== "live") return;
  const info = interpretEvent(input, toolCalls);
  if (!info) return;
  if (!await harnessEnabled("opencode")) return;
  const { sessionId, type } = info;
  const known = agents.find((agent) => agent.sessionId === sessionId);
  const activityCwd = info.directory ?? known?.location ?? "";
  if (type.includes("session.created")) registry.emitActivity({ harness: "opencode", sessionId, cwd: activityCwd, kind: "spawn", ts: Date.now() });
  else if (type.includes("tool.called")) registry.emitActivity({ harness: "opencode", sessionId, cwd: activityCwd, kind: "tool", ts: Date.now(), toolName: info.toolName });
  else if (type.includes("execution.succeeded") || type.includes("session.idle")) registry.emitActivity({ harness: "opencode", sessionId, cwd: activityCwd, kind: "complete", ts: Date.now() });
  const lookup = agents.find((agent) => agent.sessionId === sessionId);
  const store = await readStore();
  const storedVillages = store.villages;
  const eventDirectory = info.directory;
  const directoryMatch = matchVillageDirectory(eventDirectory ?? lookup?.location ?? "", villageDirectories);
  let village = storedVillages.find((item) => item.id === directoryMatch?.villageId)
    ?? (!eventDirectory ? storedVillages.find((item) => item.id === lookup?.villageId) : undefined)
    ?? storedVillages.find((item) => item.path === (eventDirectory ?? lookup?.location));
  if (!village && eventDirectory) {
    for (const candidate of storedVillages) {
      const result = await execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: candidate.path, timeout: 3000 }).catch(() => ({ stdout: "" }));
      const directories = result.stdout.split(/\n\n+/).map((block) => block.match(/^worktree (.+)$/m)?.[1]);
      if (directories.includes(eventDirectory)) {
        village = candidate;
        break;
      }
    }
  }
  if (!village && !store.universalMode) return;
  if (!lookup && !eventDirectory && !store.universalMode) return;
  if (type.includes("execution.started")) {
    await recordOpenCodePrompt(sessionId, village?.id ?? "unknown", lookup?.name ?? "Agent");
  }

  const active = await tracker();
  // Usage events describe a single step, not running totals; refresh the authoritative totals soon.
  if (info.usage) scheduleUsageRefresh();
  const state = info.state;
  const nextOutcome = info.outcome ? { lastOutcome: info.outcome, lastOutcomeAt: Date.now() } : {};
  if (info.outcome === "failure" && nextOutcome.lastOutcomeAt) {
    const root = input && typeof input === "object" ? input as Record<string, unknown> : {};
    const event = root.payload && typeof root.payload === "object" ? root.payload as Record<string, unknown> : root;
    const data = (event.data ?? event.properties) as Record<string, unknown> | undefined;
    const error = data?.error;
    const at = nextOutcome.lastOutcomeAt;
    const result = exportOpenCodeMessages(sessionId).then((messages) => extractFailureContext(messages, error, at))
      .catch(() => extractFailureContext([], error, at));
    for (const [key, entry] of failureContexts) if (at - entry.at > 24 * 60 * 60 * 1000) failureContexts.delete(key);
    while (failureContexts.size >= 100) failureContexts.delete(failureContexts.keys().next().value!);
    const key = failureKey(sessionId, at);
    const entry = { at, result };
    failureContexts.set(key, entry);
    setTimeout(() => { if (failureContexts.get(key) === entry) failureContexts.delete(key); }, 24 * 60 * 60 * 1000).unref();
  }
  const usage = active.session(sessionId);
  const revise = (agent: Agent): Agent => {
    const nextState = state ?? agent.state;
    const complete = nextState === "complete";
    return {
      ...agent,
      villageId: village?.id,
      location: eventDirectory ?? agent.location,
      branch: directoryMatch?.branch ?? village?.branch,
      state: nextState,
      activity: complete ? "idle" : info.activity ?? agent.activity,
      toolName: complete ? undefined : info.activity !== undefined ? info.toolName : agent.toolName,
      permission: state === null || state === "attention" ? agent.permission : undefined,
      question: state === null || state === "attention" ? agent.question : undefined,
      model: info.model ?? agent.model,
      parentSessionId: info.parentSessionId ?? agent.parentSessionId,
      role: info.role && agent.role === "Coding agent" ? info.role : agent.role,
      estimatedCostUsd: usage ? usage.estimatedUsd : agent.estimatedCostUsd,
      ...nextOutcome,
    };
  };
  if (!lookup) {
    const created: Agent = {
      id: `session-${sessionId}`,
      sessionId,
      name: pickAgentName(sessionId, new Set(agents.map((agent) => agent.name))),
      role: "Coding agent",
      state: state ?? "idle",
      kind: "agent",
      color: state === "attention" ? "#c97c5c" : "#8eaa77",
      villageId: village?.id,
      location: eventDirectory,
      branch: village?.branch,
    };
    agents = [...agents, revise(created)];
  } else {
    agents = agents.map((agent) => agent.sessionId === sessionId ? revise(agent) : agent);
  }

  if ((stateForEvent(type) === null && !info.content) || state === null) {
    await pushSnapshot();
    return;
  }
  const entry: ChronicleEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    sessionId,
    parentSessionId: lookup?.parentSessionId ?? info.parentSessionId,
    agentName: lookup?.name ?? "Agent",
    state,
    toolName: info.toolName,
    activity: info.activity,
    villageId: village?.id ?? "unknown",
    summary: info.summary === "agent output" && lookup?.parentSessionId ? "subagent response" : info.summary ?? safeEventSummary(type),
    content: safeLogContent(info.content),
  };
  await addChronicle(entry);
  if (state === "attention") await updateAllVillages();
  const stored = await readStore();
  if (state === "attention" && stored.notificationsEnabled && platform() === "darwin") {
    const escapeAppleScript = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const repoName = (village?.name ?? "Unknown realm").slice(0, 60);
    const agentName = entry.agentName.slice(0, 60);
    const script = `display notification "${type.includes("form.created") ? "Question for you" : "Permission required"}" with title "Gitkeep · ${escapeAppleScript(repoName)}" subtitle "${escapeAppleScript(agentName)}"`;
    void execFileAsync("osascript", ["-e", script], { timeout: 5000 }).catch(() => undefined);
  }
  broadcast({ type: "entry", entry });
  await pushSnapshot();
}

async function connectStream() {
  if (currentMode !== "live" || reconnecting || setup.opencode !== "connected") return;
  reconnecting = true;
  try {
    const stream = await subscribeEvents(handleOpenCodeEvent);
    if (currentMode !== "live") {
      stream.close();
      reconnecting = false;
      return;
    }
    openCodeStream = stream;
    reconnecting = false;
    await updateAllVillages();
    await pushSnapshot();
    openCodeStream.done.catch(async () => {
      openCodeStream = null;
      if (currentMode !== "live") { reconnecting = false; return; }
      setup = { ...setup, opencode: "error", message: "Event stream ended; reconnecting and reconciling" };
      broadcast({ type: "reconnecting" });
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1200));
      if (currentMode !== "live") { reconnecting = false; return; }
      setup = await discoverOpenCode();
      await updateAllVillages();
      broadcast({ type: "reconnected" });
      await connectStream();
    });
  } catch {
    reconnecting = false;
  }
}

async function checkGh(): Promise<SetupStatus["gh"]> {
  try {
    await execFileAsync("gh", ["auth", "status"], { timeout: 5000 });
    return "available";
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    return err.code === "ENOENT" ? "missing" : "unauthenticated";
  }
}

function githubRepoFromRemote(url: string): string | null {
  const normalized = url
    .trim()
    .replace(/^git@github\.com:/i, "https://github.com/")
    .replace(/^ssh:\/\/git@github\.com\//i, "https://github.com/")
    .replace(/\.git$/i, "");
  const match = normalized.match(/(?:https?:\/\/)?github\.com\/([^/]+\/[^/]+)$/i);
  return match?.[1] ?? null;
}

async function gitInfo(path: string): Promise<Omit<Village, "id" | "name">> {
  const root = resolve(path);
  if (!isAbsolute(path)) throw new Error("Repository path must be absolute");
  const git = async (args: string[]) => (await execFileAsync("git", args, { cwd: root, timeout: 5000, maxBuffer: 100_000 })).stdout.trim();
  const top = await git(["rev-parse", "--show-toplevel"]);
  const branch = await git(["branch", "--show-current"]).catch(() => "");
  const status = await git(["status", "--porcelain"]).catch(() => "");
  const remotes = await git(["remote", "-v"]).catch(() => "");
  const remoteByName = new Map<string, string>();
  for (const line of remotes.split("\n")) {
    const match = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)$/);
    if (match) remoteByName.set(match[1], match[2]);
  }
  const remotesList = [...remoteByName].map(([name, url]) => ({ name, url, repository: githubRepoFromRemote(url) }));
  const preferred = remotesList.find((item) => item.name === "origin" && item.repository)
    ?? remotesList.find((item) => item.repository);
  const remote = preferred?.repository ? `github.com/${preferred.repository}` : null;
  return {
    path: top,
    branch: branch || "detached",
    remote,
    githubRemote: preferred?.name,
    remotes: remotesList,
    dirty: status.length > 0,
  };
}

app.get("/api/snapshot", async (_req, res) => {
  res.json(await currentSnapshot());
});

app.post("/api/universal-mode", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
  await updateStore((store) => { store.universalMode = req.body.enabled; });
  await updateAllVillages();
  await pushSnapshot();
  res.json({ enabled: req.body.enabled });
});

app.get("/api/events", (_req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: "connected" })}\n\n`);
  clients.add(res);
  res.on("close", () => clients.delete(res));
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "gitkeep", protocol: 1, pid: process.pid, mode: currentMode }));

app.get("/api/setup", async (_req, res) => {
  setup = { ...setup, gh: currentMode === "live" ? await checkGh() : "unknown", harnesses: currentMode === "live" ? await harnessInfos() : [] };
  res.json(setup);
});

app.get("/api/harnesses", async (_req, res) => {
  res.json({ harnesses: currentMode === "live" ? await harnessInfos() : [] });
});

app.post("/api/harnesses/:id", async (req, res) => {
  const id = req.params.id as HarnessId;
  if (!registry.get(id)) return res.status(404).json({ error: "Unknown harness" });
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
  await updateStore((store) => { store.harnesses[id] = req.body.enabled; });
  if (currentMode === "live") {
    await registry.pollOnce();
    await updateAllVillages();
  }
  await pushSnapshot();
  res.json({ harnesses: currentMode === "live" ? await harnessInfos() : [] });
});

app.post("/api/opencode/start", async (_req, res) => {
  if (offlineDemo) return res.status(409).json({ error: "Live accounts are disabled by GITKEEP_OFFLINE_DEMO." });
  try {
    await setMode("live", false);
    setup = { ...setup, ...await startOpenCode(), gh: await checkGh() };
    await updateAllVillages();
    await connectStream();
    await pushSnapshot();
    res.json(setup);
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Could not start OpenCode" });
  }
});

app.post("/api/repositories", async (req, res) => {
  try {
    const path = typeof req.body?.path === "string" ? req.body.path.trim() : "";
    if (!path || !isAbsolute(path)) return res.status(400).json({ error: "Enter an absolute repository path" });
    const info = await gitInfo(path);
    const village: Village = {
      id: villageIdForPath(info.path),
      name: info.remote?.split("/").at(-1) ?? info.path.split("/").filter(Boolean).at(-1) ?? "Village",
      ...info,
    };
    await updateStore((store) => {
      const found = store.villages.find((item) => item.path === village.path);
      if (found) Object.assign(found, village);
      else store.villages.push(village);
    });
    await updateAllVillages();
    await pushSnapshot();
    res.status(201).json(village);
  } catch (error) {
    const message = (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "Git was not found or the repository path does not exist"
      : error instanceof Error ? error.message : "Could not inspect repository";
    res.status(400).json({ error: message });
  }
});

app.post("/api/repositories/:id/remote", async (req, res) => {
  const remoteName = typeof req.body?.remoteName === "string" ? req.body.remoteName : "";
  const store = await readStore();
  const village = store.villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  const remote = village.remotes?.find((item) => item.name === remoteName && item.repository);
  if (!remote?.repository) return res.status(400).json({ error: "Choose a GitHub remote for this repository" });
  await updateStore((current) => {
    const saved = current.villages.find((item) => item.id === village.id);
    if (saved) {
      saved.githubRemote = remote.name;
      saved.remote = `github.com/${remote.repository}`;
    }
  });
  await pushSnapshot();
  res.json({ githubRemote: remote.name, repository: remote.repository });
});

function remoteRepository(village: Village) {
  const selected = village.remotes?.find((remote) => remote.name === village.githubRemote);
  return selected?.repository ?? village.remote?.replace(/^github\.com\//, "") ?? null;
}

function parseJsonOutput(output: string): unknown {
  try { return JSON.parse(output); }
  catch { throw new Error("GitHub CLI returned invalid JSON"); }
}

function normalizeProject(value: unknown, owner: string): GitHubProject {
  const project = value as Record<string, unknown>;
  return {
    id: String(project.id ?? project.number ?? ""),
    number: Number(project.number ?? 0),
    title: String(project.title ?? "Untitled project"),
    url: String(project.url ?? ""),
    owner,
  };
}

function normalizeProjectItem(value: unknown): GitHubProjectItem {
  const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const content = (item.content && typeof item.content === "object" ? item.content : item) as Record<string, unknown>;
  const repo = content.repository && typeof content.repository === "object"
    ? (content.repository as Record<string, unknown>).nameWithOwner
    : content.repository;
  const kind = String(content.type ?? content.__typename ?? (typeof content.number === "number" ? "Issue" : "Draft"));
  const rawStatus = typeof item.status === "string" ? item.status.trim() : "";
  return {
    id: String(item.id ?? content.id ?? ""),
    title: String(content.title ?? item.title ?? "Untitled item"),
    type: kind.toLowerCase(),
    number: typeof content.number === "number" ? content.number : undefined,
    repository: typeof repo === "string" ? repo : undefined,
    url: typeof content.url === "string" ? content.url : undefined,
    body: typeof content.body === "string" ? content.body : undefined,
    ...(rawStatus ? { status: rawStatus } : {}),
  };
}

async function listGitHubProjects(owners: string[]): Promise<GitHubProject[]> {
  const results = await Promise.all(owners.map(async (owner) => {
    try {
      const { stdout } = await execFileAsync("gh", ["project", "list", "--owner", owner, "--limit", "100", "--format", "json"], { timeout: 15000, maxBuffer: 2_000_000 });
      const rawProjects = parseJsonOutput(stdout) as Record<string, unknown> | unknown[];
      const projectList = Array.isArray(rawProjects) ? rawProjects : Array.isArray(rawProjects.projects) ? rawProjects.projects : [];
      return projectList.map((item) => normalizeProject(item, owner)).filter((project) => project.number > 0);
    } catch {
      return [];
    }
  }));
  return results.flat();
}

async function listProjectItems(project: Pick<GitHubProject, "owner" | "number">): Promise<GitHubProjectItem[]> {
  const { stdout } = await execFileAsync("gh", [
    "project", "item-list", String(project.number), "--owner", project.owner, "--format", "json", "--limit", "100",
  ], { timeout: 15000, maxBuffer: 2_000_000 });
  const raw = parseJsonOutput(stdout) as Record<string, unknown> | unknown[];
  const items = Array.isArray(raw) ? raw : Array.isArray(raw.items) ? raw.items : [];
  return items.map(normalizeProjectItem);
}

async function ghViewerLogin(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("gh", ["api", "user", "--jq", ".login"], { timeout: 10000 });
    const login = stdout.trim();
    return login || null;
  } catch {
    return null;
  }
}

function projectKey(owner: string, number: number) {
  return `${owner}:${number}`;
}

const normalizeStatusToken = (value: string) => value.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

/** Moves an issue to "In progress" on every accessible project board that contains it. */
async function moveIssueToInProgress(repository: string, issueNumber: number, issueUrl: string): Promise<{ moved: string[]; error?: string }> {
  const [repoOwner, viewer] = [repository.split("/")[0], await ghViewerLogin()];
  const owners = [...new Set([repoOwner, viewer].filter((owner): owner is string => Boolean(owner)))];
  const projects = await listGitHubProjects(owners);
  const moved: string[] = [];
  const errors: string[] = [];
  for (const project of projects) {
    try {
      const items = await listProjectItems(project);
      const item = items.find((candidate) => {
        if (!candidate.type.includes("issue")) return false;
        if (issueUrl && candidate.url && candidate.url.toLowerCase() === issueUrl.toLowerCase()) return true;
        return candidate.repository?.toLowerCase() === repository.toLowerCase() && candidate.number === issueNumber;
      });
      if (!item) continue;
      const key = projectKey(project.owner, project.number);
      if (normalizeStatusToken(item.status ?? "") === "in progress") {
        moved.push(key);
        continue;
      }
      const fieldOutput = await execFileAsync("gh", [
        "project", "field-list", String(project.number), "--owner", project.owner, "--format", "json",
      ], { timeout: 15000, maxBuffer: 2_000_000 });
      const rawFields = parseJsonOutput(fieldOutput.stdout) as Record<string, unknown> | unknown[];
      const fields = (Array.isArray(rawFields) ? rawFields : Array.isArray(rawFields.fields) ? rawFields.fields : []) as Record<string, unknown>[];
      const optionFor = (field: Record<string, unknown>) => {
        const options = Array.isArray(field.options) ? field.options as Record<string, unknown>[] : [];
        const option = options.find((candidate) => normalizeStatusToken(String(candidate.name ?? "")) === "in progress");
        return option ? { fieldId: String(field.id ?? ""), optionId: String(option.id ?? "") } : null;
      };
      const statusField = fields.find((field) => normalizeStatusToken(String(field.name ?? "")) === "status");
      const target = (statusField ? optionFor(statusField) : null) ?? fields.map(optionFor).find((candidate) => candidate !== null);
      if (!target?.fieldId || !target.optionId || !item.id || !project.id) continue;
      await execFileAsync("gh", [
        "project", "item-edit",
        "--project-id", project.id,
        "--id", item.id,
        "--field-id", target.fieldId,
        "--single-select-option-id", target.optionId,
      ], { timeout: 15000, maxBuffer: 1_000_000 });
      moved.push(key);
    } catch (error) {
      const detail = error as NodeJS.ErrnoException & { stderr?: string };
      errors.push(detail.stderr?.trim() || (error instanceof Error ? error.message : "Could not update project status"));
    }
  }
  return { moved, error: errors[0] };
}

function villageForRequest(id: string) {
  return readStore().then((store) => store.villages.find((item) => item.id === id));
}

app.get("/api/github/:id", async (req, res) => {
  const village = await villageForRequest(req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  const repository = remoteRepository(village);
  if (!repository) return res.status(400).json({ error: "This village has no selected GitHub remote" });
  try {
    const [issueOutput, viewer] = await Promise.all([
      execFileAsync("gh", ["issue", "list", "--repo", repository, "--state", "open", "--limit", "100", "--json", "number,title,body,labels,state,url"], { timeout: 15000, maxBuffer: 2_000_000 }),
      ghViewerLogin(),
    ]);
    const rawIssues = parseJsonOutput(issueOutput.stdout);
    const issues: GitHubIssue[] = (Array.isArray(rawIssues) ? rawIssues : []).map((raw) => {
      const issue = raw as Record<string, unknown>;
      const labels = Array.isArray(issue.labels) ? issue.labels.map((label) => String((label as Record<string, unknown>).name ?? "")) : [];
      return {
        number: Number(issue.number),
        title: String(issue.title ?? ""),
        body: String(issue.body ?? ""),
        state: String(issue.state ?? "OPEN"),
        url: String(issue.url ?? ""),
        labels,
      };
    });
    const owners = [...new Set([repository.split("/")[0], viewer].filter((owner): owner is string => Boolean(owner)))];
    const projects = await listGitHubProjects(owners);
    const projectItems: Record<string, GitHubProjectItem[]> = {};
    await Promise.all(projects.map(async (project) => {
      const key = projectKey(project.owner, project.number);
      projectItems[key] = await listProjectItems(project).catch(() => []);
    }));
    const projectError = projects.length ? undefined : "Projects could not be loaded; GitHub CLI may need the Projects permission scope.";
    res.json({ repository, remotes: village.remotes ?? [], githubRemote: village.githubRemote, issues, projects, projectItems, projectError });
  } catch (error) {
    const detail = error as NodeJS.ErrnoException & { stderr?: string };
    const message = detail.code === "ENOENT"
      ? "GitHub CLI (gh) is not installed"
      : detail.stderr?.trim() || (error instanceof Error ? error.message : "GitHub request failed");
    res.status(502).json({ error: message });
  }
});

app.get("/api/github/:id/projects/:owner/:number/items", async (req, res) => {
  const village = await villageForRequest(req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  const repository = remoteRepository(village);
  const number = Number(req.params.number);
  const owner = req.params.owner;
  if (!repository || !/^[A-Za-z0-9-]+$/.test(owner) || !Number.isInteger(number) || number < 1) return res.status(400).json({ error: "Invalid repository or project" });
  try {
    res.json({ items: await listProjectItems({ owner, number }) });
  } catch (error) {
    const detail = error as NodeJS.ErrnoException & { stderr?: string };
    res.status(502).json({ error: detail.stderr?.trim() || "Could not load project items" });
  }
});

app.get("/api/repositories/:id/facts", async (req, res) => {
  const store = await readStore();
  const village = store.villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  res.json({ facts: await collectRepoFacts(village.path) });
});

const GIT_LOG_LIMIT = 200;

app.get("/api/repositories/:id/git-log", async (req, res) => {
  const store = await readStore();
  const village = store.villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  try {
    const { stdout } = await execFileAsync("git", [
      "log", "--all", "--date-order", `--max-count=${GIT_LOG_LIMIT + 1}`,
      "--pretty=format:%H%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e",
    ], { cwd: village.path, timeout: 10000, maxBuffer: 4_000_000 });
    const parsed: GitCommit[] = stdout.split("\x1e").map((record) => record.replace(/^\n/, "")).filter(Boolean).map((record) => {
      const [hash, parents, author, date, refs, subject] = record.split("\x1f");
      return {
        hash,
        parents: parents ? parents.split(" ").filter(Boolean) : [],
        author: author ?? "",
        date: date ?? "",
        refs: refs ? refs.split(", ").filter(Boolean) : [],
        subject: subject ?? "",
      };
    });
    const current = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: village.path, timeout: 5000 }).then((result) => result.stdout.trim()).catch(() => "");
    res.json({ commits: parsed.slice(0, GIT_LOG_LIMIT), truncated: parsed.length > GIT_LOG_LIMIT, branch: current });
  } catch (error) {
    const detail = error as NodeJS.ErrnoException & { stderr?: string };
    res.status(400).json({ error: detail.stderr?.trim() || (error instanceof Error ? error.message : "Could not read the git history") });
  }
});

const COMMIT_HASH = /^[0-9a-f]{7,40}$/i;
const MAX_FILES = 300;
const MAX_PATCH = 120_000;

interface CommitFile { path: string; status: string; additions: number; deletions: number; binary: boolean }

/** Files a commit changed (against its first parent for merges), with line counts. */
async function commitFiles(cwd: string, hash: string): Promise<CommitFile[]> {
  const base = ["show", "-m", "--first-parent", "--no-renames", "--format=", "-z"];
  const [stats, statuses] = await Promise.all([
    execFileAsync("git", [...base, "--numstat", hash], { cwd, timeout: 10000, maxBuffer: 8_000_000 }),
    execFileAsync("git", [...base, "--name-status", hash], { cwd, timeout: 10000, maxBuffer: 8_000_000 }),
  ]);
  const status = new Map<string, string>();
  const parts = statuses.stdout.split("\0").filter((part) => part.length);
  for (let index = 0; index + 1 < parts.length; index += 2) status.set(parts[index + 1], parts[index]);
  return stats.stdout.split("\0").map((entry) => entry.replace(/^\n/, "")).filter(Boolean).flatMap((entry) => {
    const [added, deleted, ...rest] = entry.split("\t");
    const path = rest.join("\t");
    if (!path) return [];
    const binary = added === "-";
    return [{ path, status: status.get(path) ?? "M", additions: binary ? 0 : Number(added) || 0, deletions: binary ? 0 : Number(deleted) || 0, binary }];
  });
}

app.get("/api/repositories/:id/commits/:hash", async (req, res) => {
  const village = (await readStore()).villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  if (!COMMIT_HASH.test(req.params.hash)) return res.status(400).json({ error: "Not a commit id" });
  try {
    const meta = await execFileAsync("git", ["show", "-s", "--format=%H%x1f%P%x1f%an%x1f%aI%x1f%cn%x1f%cI%x1f%D%x1f%B", req.params.hash], { cwd: village.path, timeout: 10000, maxBuffer: 2_000_000 });
    const [hash, parents, author, date, committer, committedAt, refs, ...message] = meta.stdout.replace(/\n$/, "").split("\x1f");
    const lines = message.join("\x1f").replace(/\s+$/, "").split("\n");
    const all = await commitFiles(village.path, hash);
    res.json({
      commit: {
        hash, parents: parents ? parents.split(" ").filter(Boolean) : [], author, date, committer, committedAt,
        refs: refs ? refs.split(", ").filter(Boolean) : [], subject: lines[0] ?? "", body: lines.slice(1).join("\n").replace(/^\n+/, "").slice(0, 8000),
      },
      files: all.slice(0, MAX_FILES),
      totals: { files: all.length, additions: all.reduce((sum, file) => sum + file.additions, 0), deletions: all.reduce((sum, file) => sum + file.deletions, 0) },
      truncated: all.length > MAX_FILES,
    });
  } catch (error) {
    const detail = error as NodeJS.ErrnoException & { stderr?: string };
    res.status(400).json({ error: detail.stderr?.trim() || "Could not read that commit" });
  }
});

app.get("/api/repositories/:id/commits/:hash/diff", async (req, res) => {
  const village = (await readStore()).villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  const path = typeof req.query.path === "string" ? req.query.path : "";
  if (!COMMIT_HASH.test(req.params.hash) || !path) return res.status(400).json({ error: "Give a commit and a file path" });
  try {
    const files = await commitFiles(village.path, req.params.hash);
    if (!files.some((file) => file.path === path)) return res.status(404).json({ error: "That file is not part of this commit" });
    const { stdout } = await execFileAsync("git", ["show", "-m", "--first-parent", "--no-renames", "--no-color", "--format=", req.params.hash, "--", path], { cwd: village.path, timeout: 10000, maxBuffer: 4_000_000 });
    res.json({ patch: stdout.slice(0, MAX_PATCH), truncated: stdout.length > MAX_PATCH });
  } catch (error) {
    const detail = error as NodeJS.ErrnoException & { stderr?: string };
    res.status(400).json({ error: detail.stderr?.trim() || "Could not read that diff" });
  }
});

app.get("/api/repositories/:id/worktrees", async (req, res) => {
  const store = await readStore();
  const village = store.villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  try {
    const { stdout } = await execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: village.path, timeout: 5000 });
    const paths = stdout.split(/\n\n+/).map((block) => {
      const path = block.match(/^worktree (.+)$/m)?.[1];
      const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? "detached";
      return path ? { path, branch } : null;
    }).filter((item): item is { path: string; branch: string } => item !== null);
    const worktrees: Worktree[] = await Promise.all(paths.map(async ({ path, branch }) => {
      const status = await execFileAsync("git", ["status", "--porcelain"], { cwd: path, timeout: 5000 }).catch(() => ({ stdout: "" }));
      return { path, branch, dirty: status.stdout.trim().length > 0 };
    }));
    res.json({ worktrees });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not list worktrees" });
  }
});

app.get("/api/repositories/:id/models", async (req, res) => {
  const village = (await readStore()).villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  try {
    res.json(await listOpenCodeModels(village.path));
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "OpenCode models are unavailable", models: [], defaultModel: null });
  }
});

app.get("/api/opencode/models", async (_req, res) => {
  try {
    res.json(await listOpenCodeModels());
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "OpenCode models are unavailable", models: [], defaultModel: null });
  }
});

app.post("/api/github/:id/dispatch", async (req, res) => {
  if (req.body?.confirmed !== true) return res.status(400).json({ error: "Explicit confirmation is required" });
  const store = await readStore();
  const village = store.villages.find((item) => item.id === req.params.id);
  if (!village) return res.status(404).json({ error: "Village not found" });
  const repository = remoteRepository(village);
  const issueNumber = Number(req.body?.issueNumber);
  const worktreePath = typeof req.body?.worktreePath === "string" ? req.body.worktreePath : "";
  if (!repository || !Number.isInteger(issueNumber) || issueNumber < 1) return res.status(400).json({ error: "Choose a valid repository issue" });
  if (typeof req.body?.prompt !== "string" || req.body.prompt.trim().length < 5 || req.body.prompt.length > 12000) {
    return res.status(400).json({ error: "Enter a task prompt between 5 and 12,000 characters" });
  }
  const model = req.body?.model == null ? undefined : parseModel(req.body.model);
  if (req.body?.model != null && !model) return res.status(400).json({ error: "Choose a valid OpenCode model" });
  try {
    const { stdout: worktreeOutput } = await execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: village.path, timeout: 5000 });
    const allowedPaths = worktreeOutput.split(/\n\n+/).map((block) => block.match(/^worktree (.+)$/m)?.[1]).filter(Boolean);
    if (!allowedPaths.includes(worktreePath)) return res.status(400).json({ error: "Select an existing worktree for this repository" });
    const status = await execFileAsync("git", ["status", "--porcelain"], { cwd: worktreePath, timeout: 5000 });
    if (status.stdout.trim() && req.body?.acknowledgeDirty !== true) {
      return res.status(409).json({ error: "This worktree has uncommitted changes; acknowledge the warning before dispatch." });
    }
    const { stdout: issueOutput } = await execFileAsync("gh", [
      "issue", "view", String(issueNumber), "--repo", repository, "--json", "number,title,body,state,url",
    ], { timeout: 15000, maxBuffer: 1_000_000 });
    const issue = parseJsonOutput(issueOutput) as Record<string, unknown>;
    if (String(issue.state).toUpperCase() !== "OPEN") return res.status(400).json({ error: "Only open repository issues can be dispatched" });
    if (model) {
      const available = await listOpenCodeModels(worktreePath).catch(() => null);
      if (available && !available.models.some((item) => item.providerID === model.providerID && item.id === model.id)) {
        return res.status(400).json({ error: "Choose an available OpenCode model" });
      }
    }
    const session = await createOpenCodeSession(worktreePath, `GitHub #${issueNumber}: ${String(issue.title ?? "").slice(0, 120)}`, model);
    const finalPrompt = [
      req.body.prompt.trim(),
      "",
      `GitHub issue #${issueNumber}: ${String(issue.title ?? "")}`,
      String(issue.url ?? ""),
      "",
      String(issue.body ?? ""),
    ].join("\n");
    void promptOpenCodeSession(session.id, finalPrompt)
      .then(async () => {
        await updateAllVillages();
        await pushSnapshot();
      })
      .catch(() => {
        broadcast({ type: "dispatch.error", message: "OpenCode could not start the quest prompt." });
      });
    const projectUpdate = await moveIssueToInProgress(repository, issueNumber, String(issue.url ?? "")).catch((error) => ({
      moved: [] as string[],
      error: error instanceof Error ? error.message : "Could not update project status",
    }));
    await updateAllVillages();
    await pushSnapshot();
    res.status(202).json({
      sessionId: session.id, issueNumber, worktreePath, model: model ?? null,
      movedProjects: projectUpdate.moved, projectMoveError: projectUpdate.error,
    });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not dispatch this issue" });
  }
});

app.post("/api/permissions/:requestId/reply", async (req, res) => {
  const sessionID = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
  const decision = req.body?.decision;
  if (!sessionID || !["once", "always", "reject"].includes(decision)) {
    return res.status(400).json({ error: "Invalid permission response" });
  }
  if (decision === "always" && req.body?.confirmAlways !== true) {
    return res.status(400).json({ error: "Confirm the persistent permission change separately" });
  }
  try {
    await replyToPermission(sessionID, req.params.requestId, decision);
    await updateAllVillages();
    await pushSnapshot();
    res.json({ ok: true });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Could not respond to permission request" });
  }
});

function parseFormAnswer(value: unknown): Record<string, string | number | boolean | string[]> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const answer: Record<string, string | number | boolean | string[]> = {};
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 30) return null;
  for (const [key, item] of entries) {
    if (!key || key.length > 100) return null;
    if (typeof item === "string" && item.length <= 10_000) answer[key] = item;
    else if (typeof item === "number" && Number.isFinite(item)) answer[key] = item;
    else if (typeof item === "boolean") answer[key] = item;
    else if (Array.isArray(item) && item.length <= 100 && item.every((entry) => typeof entry === "string" && entry.length <= 500)) answer[key] = item as string[];
    else return null;
  }
  return answer;
}

app.post("/api/questions/:formId/reply", async (req, res) => {
  const sessionID = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
  const answer = parseFormAnswer(req.body?.answer);
  if (!sessionID || !answer) return res.status(400).json({ error: "Invalid question response" });
  try {
    await replyToForm(sessionID, req.params.formId, answer);
    await updateAllVillages();
    await pushSnapshot();
    res.json({ ok: true });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Could not answer question" });
  }
});

app.post("/api/questions/:formId/reject", async (req, res) => {
  const sessionID = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
  if (!sessionID) return res.status(400).json({ error: "Invalid question response" });
  try {
    await cancelOpenCodeForm(sessionID, req.params.formId);
    await updateAllVillages();
    await pushSnapshot();
    res.json({ ok: true });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Could not reject question" });
  }
});

app.delete("/api/repositories/:id", async (req, res) => {
  await updateStore((store) => { store.villages = store.villages.filter((village) => village.id !== req.params.id); });
  await updateAllVillages();
  await pushSnapshot();
  res.status(204).end();
});

app.post("/api/demo", async (_req, res) => {
  await setMode("demo");
  res.json({ mode: currentMode });
});

app.post("/api/demo/reset", async (_req, res) => {
  await setMode("demo");
  await updateStore((store) => { delete store.prUserSeen["gitkeep:pr-seen:demo"]; });
  await pushSnapshot();
  res.json({ mode: currentMode, reset: true });
});

app.post("/api/live", async (_req, res) => {
  if (offlineDemo) return res.status(409).json({ error: "Live accounts are disabled by GITKEEP_OFFLINE_DEMO." });
  await setMode("live");
  res.json({ mode: currentMode });
});

app.post("/api/playback", (req, res) => {
  const speed = Number(req.body?.speed);
  if (![0.5, 1, 2, 4].includes(speed)) return res.status(400).json({ error: "Unsupported playback speed" });
  playbackDelayMs = 0;
  res.json({ speed });
});

app.post("/api/notifications", async (req, res) => {
  if (platform() !== "darwin") return res.status(501).json({ error: "Native notifications are currently supported on macOS only" });
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
  await updateStore((store) => { store.notificationsEnabled = req.body.enabled; });
  setup = { ...setup, notificationsEnabled: req.body.enabled };
  await pushSnapshot();
  res.json({ enabled: req.body.enabled });
});

app.use("/api/stats", (req, res, next) => (stats ? next() : res.status(503).json({ error: "Stats are loading" })));
let prEnvironmentMappings: Record<string, Record<string, Partial<Record<DeploymentEnvironment, string>>>> = {};
const defaultPrEnvironments = parseEnvironmentMappings(process.env.GITKEEP_PR_ENVIRONMENTS);
const deploymentTracker = createDeploymentTracker({
  environmentNames: defaultPrEnvironments,
  environmentName: (repo, stage, viewer) => viewer ? prEnvironmentMappings[viewer]?.[repo.toLowerCase()]?.[stage] : undefined,
  loadMilestones: async () => (await readStore()).prDeploymentMilestones,
  saveMilestones: async (milestones) => { await updateStore((store) => { store.prDeploymentMilestones = milestones; }); },
});
const prPoller = new PrPoller({
  deploymentTracker,
  loadSeen: async () => (await readStore()).prSeen,
  saveSeen: async (keys: string[]) => { await updateStore((store) => { store.prSeen = keys; }); },
  loadTracked: async (viewer, now) => trackedPrs((await readStore()).prActivity, viewer, now),
  loadRepositoryFilter: async (viewer) => (await readStore()).prRepositoryFilters[viewer.toLowerCase()] ?? null,
  trackActivity: async (dashboard) => {
    if (!dashboard.viewer || dashboard.error) return [];
    const scope = `gitkeep:pr-seen:github:${dashboard.viewer.login.toLowerCase()}`;
    let updates: Announcement[] = [];
    await updateStore((store) => {
      const current = store.prUserSeen[scope] ??= {};
      updates = observePrActivity(store.prActivity, current, dashboard);
    });
    return updates;
  },
});
registerPrRoutes(app, prPoller, {
  read: async (scope) => ({ ...((await readStore()).prUserSeen[scope] ?? {}) }),
  update: async (scope, changes, onlyMissing, expectedRevision) => {
    await updateStore((store) => {
      const marks = store.prUserSeen[scope] ??= {};
      for (const [key, value] of Object.entries(changes)) {
        if (onlyMissing && marks[key] && marks[key] !== "baseline") continue;
        if (onlyMissing && scope.startsWith("gitkeep:pr-seen:github:")) {
          const viewer = scope.slice("gitkeep:pr-seen:github:".length);
          const record = store.prActivity.accounts[viewer]?.items[key];
          if (record?.pending.length || record?.pendingTruncated) continue;
        }
        if (!onlyMissing && value !== null && scope.startsWith("gitkeep:pr-seen:github:")) {
          const viewer = scope.slice("gitkeep:pr-seen:github:".length);
          if (!acknowledgePrActivity(store.prActivity, viewer, key, expectedRevision)) throw new PrSeenConflict();
        }
        if (value === null) delete marks[key];
        else marks[key] = value;
      }
      const keys = Object.keys(marks);
      if (keys.length > 2000) keys.sort((a, b) => Date.parse(marks[a]) - Date.parse(marks[b])).slice(0, keys.length - 2000).forEach((key) => delete marks[key]);
    });
    return { ...((await readStore()).prUserSeen[scope] ?? {}) };
  },
}, (scope, marks) => broadcast({ type: "pr.seen", payload: { scope, marks } }));
onPrEvents(prPoller, (type, payload) => {
  broadcast({ type, payload });
  if (type === "prs" && payload && typeof payload === "object" && "viewer" in payload) {
    const viewer = (payload as { viewer?: { login?: string } | null }).viewer?.login?.toLowerCase();
    if (viewer) {
      const scope = `gitkeep:pr-seen:github:${viewer}`;
      void readStore().then((store) => broadcast({ type: "pr.seen", payload: { scope, marks: { ...(store.prUserSeen[scope] ?? {}) } } })).catch(() => undefined);
    }
  }
});

app.get("/api/prs/environments", async (req, res) => {
  const viewer = prPoller.latest?.viewer?.login.toLowerCase();
  const repo = typeof req.query.repo === "string" ? req.query.repo.toLowerCase() : "";
  if (!viewer) return res.status(503).json({ error: "Connect GitHub before choosing environments" });
  if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)) return res.status(400).json({ error: "Invalid repository" });
  const token = await resolveToken();
  if ("error" in token) return res.status(401).json({ error: "GitHub credentials are unavailable" });
  try {
    const found = await fetchEnvironmentNames(token.token, repo);
    const saved = prEnvironmentMappings[viewer]?.[repo];
    const current = Object.fromEntries((["dev", "qa", "prd"] as const).map((stage) => [stage, saved?.[stage] ?? defaultPrEnvironments[repo]?.[stage] ?? stage]));
    res.json({ ...found, suggested: suggestEnvironments(found.names), current, confirmed: Boolean(saved) });
  } catch { res.status(502).json({ error: "Could not read GitHub environments" }); }
});
app.post("/api/prs/environments", async (req, res) => {
  const viewer = prPoller.latest?.viewer?.login.toLowerCase();
  const repo = typeof req.body?.repo === "string" ? req.body.repo.toLowerCase() : "";
  const mapping = req.body?.mapping;
  if (!viewer) return res.status(503).json({ error: "Connect GitHub before choosing environments" });
  if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo) || !mapping || typeof mapping !== "object" || Array.isArray(mapping)) return res.status(400).json({ error: "Invalid environment mapping" });
  const stages = ["dev", "qa", "prd"] as const;
  if (Object.keys(mapping).some((stage) => !stages.includes(stage as DeploymentEnvironment)) || stages.some((stage) => typeof mapping[stage] !== "string" || !mapping[stage].trim() || mapping[stage].length > 255 || /^job:/i.test(mapping[stage].trim()) || /[\u0000-\u001f]/.test(mapping[stage]))) return res.status(400).json({ error: "Choose an environment for each stage" });
  const next = Object.fromEntries(stages.map((stage) => [stage, mapping[stage].trim()])) as Record<DeploymentEnvironment, string>;
  if (new Set(Object.values(next).map((name) => name.toLowerCase())).size !== stages.length) return res.status(400).json({ error: "Choose a different environment for each stage" });
  deploymentTracker.invalidate();
  prPoller.invalidateScope();
  try {
    await updateStore((store) => {
      const previous = store.prEnvironmentMappings[viewer]?.[repo];
      const changed = stages.filter((stage) => (previous?.[stage] ?? defaultPrEnvironments[repo]?.[stage] ?? stage) !== next[stage]);
      rebaselineDeploymentMapping(store.prActivity, viewer, repo, changed);
      (store.prEnvironmentMappings[viewer] ??= {})[repo] = next;
      prEnvironmentMappings = store.prEnvironmentMappings;
    });
    void prPoller.refreshScope().catch(() => undefined);
    res.json({ current: next, confirmed: true });
  } catch { void prPoller.refreshScope().catch(() => undefined); res.status(500).json({ error: "Could not save environment mapping" }); }
});

app.get("/api/prs/repositories", async (_req, res) => {
  const viewer = prPoller.latest?.viewer?.login.toLowerCase();
  if (!viewer) return res.status(503).json({ error: "Connect GitHub before choosing repositories" });
  const selected = (await readStore()).prRepositoryFilters[viewer] ?? null;
  const available = [...new Set([...prPoller.availableRepositories, ...(selected ?? [])])].sort((a, b) => a.localeCompare(b));
  res.json({ selected, available });
});
app.post("/api/prs/repositories", async (req, res) => {
  const viewer = prPoller.latest?.viewer?.login.toLowerCase();
  if (!viewer) return res.status(503).json({ error: "Connect GitHub before choosing repositories" });
  const repositories: unknown = req.body?.repositories;
  if (repositories !== null && (!Array.isArray(repositories) || !repositories.length || repositories.length > 100 || repositories.some((repo) => typeof repo !== "string" || !/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)))) return res.status(400).json({ error: "Choose valid repositories or all repositories" });
  const next = repositories === null ? null : [...new Set((repositories as string[]).map((repo) => repo.toLowerCase()))];
  prPoller.invalidateScope();
  try {
    await updateStore((store) => {
      const previous = store.prRepositoryFilters[viewer] ?? null;
      rebaselineRepositoryScope(store.prActivity, viewer, previous, next, new Date().toISOString());
      if (next === null) delete store.prRepositoryFilters[viewer];
      else store.prRepositoryFilters[viewer] = next;
    });
    void prPoller.refreshScope().catch(() => undefined);
    res.json({ selected: next, available: [...new Set([...prPoller.availableRepositories, ...(next ?? [])])].sort((a, b) => a.localeCompare(b)) });
  } catch { void prPoller.refreshScope().catch(() => undefined); res.status(500).json({ error: "Could not save repository scope" }); }
});

const connectors = new ConnectorManager({
  loadEnabled: async () => (await readStore()).connectors,
  saveEnabled: async (id, enabled) => { await updateStore((store) => { store.connectors[id] = enabled; }); },
  loadProjectFilters: async () => (await readStore()).connectorProjects,
  saveProjectFilters: async (filters) => { await updateStore((store) => { store.connectorProjects = filters; }); },
  loadDismissed: async () => (await readStore()).signalDismissed,
  saveDismissed: async (dismissed) => { await updateStore((store) => { store.signalDismissed = dismissed; }); },
  loadSeen: async () => (await readStore()).signalSeen,
  saveSeen: async (seen) => { await updateStore((store) => { store.signalSeen = seen; }); },
});
registerSignalRoutes(app, connectors);
onSignalEvents(connectors, (type, payload) => broadcast({ type, payload }));

registerSpotifyRoutes(app);
registerBalladRoutes(app, {
  getEntries: async () => (await readStore()).chronicle,
  getAgents: (realmId) => (currentMode === "demo" ? agents : [...agents, ...externalAgents]).filter((agent) => agent.villageId === realmId),
  getFacts: async (realmId) => {
    const village = (await readStore()).villages.find((item) => item.id === realmId);
    return village ? collectRepoFacts(village.path) : null;
  },
  getCommitSubjects: async (realmId, sinceTs) => {
    const village = (await readStore()).villages.find((item) => item.id === realmId);
    if (!village) return [];
    try {
      const { stdout } = await execFileAsync("git", ["-C", village.path, "log", `--since=${new Date(sinceTs).toISOString()}`, "--pretty=%s", "-n", "12"], { timeout: 5000 });
      return stdout.split("\n").map((line) => line.trim()).filter(Boolean);
    } catch { return []; }
  },
  getSelectedModel: async () => (await readStore()).ballad.model,
  getLastPerformance: async (realmId) => (await readStore()).ballad.lastPerformance[realmId],
  setLastPerformance: async (realmId, ts) => { await updateStore((store) => { store.ballad.lastPerformance[realmId] = ts; }); },
  getRealmName: async (realmId) => (await readStore()).villages.find((item) => item.id === realmId)?.name,
});

registerSettingsRoutes(app);

const integrations = new IntegrationManager();
registerIntegrationRoutes(app, integrations);
onIntegrationEvents(integrations, (type, payload) => broadcast({ type, payload }));

let liveServicesStarted = false;
let modeTransition = Promise.resolve();

async function startLiveServices() {
  if (currentMode !== "live" || liveServicesStarted) return;
  liveServicesStarted = true;
  try {
    registry.start(async () => (await readStore()).harnesses);
    await Promise.all([connectors.start(), integrations.start()]);
    prPoller.start();
  } catch (error) {
    liveServicesStarted = false;
    throw error;
  }
}

function setMode(mode: "demo" | "live", discover = true): Promise<void> {
  const transition = modeTransition.then(() => applyMode(mode, discover), () => applyMode(mode, discover));
  modeTransition = transition.then(() => undefined, () => undefined);
  return transition;
}

async function applyMode(mode: "demo" | "live", discover: boolean): Promise<void> {
  if (mode === "live" && offlineDemo) throw new Error("Live accounts are disabled by GITKEEP_OFFLINE_DEMO.");
  currentMode = mode;
  if (mode === "demo") {
    liveServicesStarted = false;
    registry.stop();
    openCodeStream?.close();
    openCodeStream = null;
    reconnecting = false;
    setup = { ...setup, opencode: "stopped", opencodeUrl: undefined, gh: "unknown", harnesses: undefined, message: "Live monitoring is paused in demo mode." };
    agents = [];
    externalAgents = [];
    villageDirectories = [];
    await Promise.allSettled([prPoller.stop(), connectors.stop(), integrations.stop()]);
    prPoller.clear();
    await updateStore((store) => { store.mode = mode; });
  } else {
    await updateStore((store) => { store.mode = mode; });
    if (discover) setup = { ...await discoverOpenCode(), notificationsEnabled: (await readStore()).notificationsEnabled };
    setup = { ...setup, gh: await checkGh() };
    await startLiveServices();
    if (setup.opencode === "connected") {
      await updateAllVillages();
      await connectStream();
    }
  }
  await pushSnapshot();
}

app.get("/api/ballad-settings", async (_req, res) => res.json({ model: (await readStore()).ballad.model ?? null }));
app.post("/api/ballad-settings", async (req, res) => {
  const model = typeof req.body?.model === "string" && req.body.model.length < 200 ? req.body.model : undefined;
  await updateStore((store) => { store.ballad.model = model; });
  res.json({ model: model ?? null });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ error: error instanceof Error ? error.message : "Internal server error" });
});

async function start() {
  const store = await readStore();
  currentMode = offlineDemo ? "demo" : store.mode;
  prEnvironmentMappings = store.prEnvironmentMappings;
  setup = { ...setup, notificationsEnabled: store.notificationsEnabled };
  if (currentMode === "live") {
    setup = await discoverOpenCode();
    setup = { ...setup, gh: await checkGh(), notificationsEnabled: store.notificationsEnabled };
  } else {
    setup = { ...setup, opencode: "stopped", gh: "unknown", message: "Live monitoring is paused in demo mode." };
  }
  registry.on("change", () => {
    if (currentMode !== "live") return;
    void updateExternalAgents().then(pushSnapshot).catch(() => undefined);
  });
  stats = await createStatsService({ realmForCwd: (cwd) => villageDirectories.filter((item) => cwd === item.path || cwd.startsWith(`${item.path}/`)).sort((a, b) => b.path.length - a.path.length)[0]?.villageId });
  registerStatsRoutes(app, stats);
  registerPomodoroRoutes(app, await createPomodoroStore(), () => stats);
  onStatsEvents(stats, broadcast);
  registry.on("activity", (record) => {
    if (currentMode !== "live") return;
    stats?.record({ type: "activity", ...record });
    if (record.harness === "opencode") return;
    void (async () => {
      const current = await readStore();
      const match = matchVillageDirectory(record.cwd, villageDirectories);
      if (!match && !current.universalMode) return;
      if (record.kind === "spawn" && current.chronicle.some((entry) => entry.sessionId === record.sessionId)) return;
      const agent = externalAgents.find((item) => item.harness === record.harness && item.sessionId === record.sessionId);
      const entry: ChronicleEntry = {
        id: randomUUID(), at: new Date(record.ts).toISOString(), sessionId: record.sessionId,
        parentSessionId: record.parentSessionId,
        agentName: agent?.name ?? pickAgentName(record.sessionId, new Set()),
        state: record.kind === "complete" ? "complete" : "working",
        toolName: safeToolName(record.toolName),
        activity: record.activity,
        villageId: match?.villageId ?? "unknown",
        summary: record.summary === "agent output" && record.parentSessionId ? "subagent response" : record.summary ?? (record.kind === "spawn" ? "session started" : record.kind === "complete" ? "session completed" : "tool called"),
        content: safeLogContent(record.content),
      };
      await addChronicle(entry);
      broadcast({ type: "entry", entry });
    })().catch(() => undefined);
  });
  prPoller.on("dashboard", (dashboard) => {
    dashboard.merged.forEach((pr) => stats?.record({ type: "pr", kind: "merged", id: pr.id }));
    dashboard.reviewed.forEach((pr) => stats?.record({ type: "pr", kind: "reviewed", id: pr.id }));
  });
  if (currentMode === "live") {
    await startLiveServices();
    if (setup.opencode === "connected") {
      await updateAllVillages();
      await connectStream();
    } else if (store.villages.length || store.universalMode) {
      await updateAllVillages();
    }
  } else {
    await Promise.all([connectors.start(false), integrations.prepare()]);
  }
  const webRoot = process.env.GITKEEP_WEB_ROOT ? resolve(process.env.GITKEEP_WEB_ROOT) : join(__dirname, "../dist");
  if (isProduction || existsSync(join(webRoot, "index.html"))) {
    app.use(express.static(webRoot));
    app.get("*", async (_req, res) => res.sendFile(join(webRoot, "index.html")));
  }
  const listener = app.listen(PORT, HOST, () => console.log(`Gitkeep bridge listening on http://${HOST}:${PORT}`));
  const reconcileTimer = setInterval(async () => {
    await updateAllVillages();
    await pushSnapshot();
  }, 30_000);
  let stopping = false;
  const shutdown = async (exitCode = 0) => {
    if (stopping) return;
    stopping = true;
    clearInterval(reconcileTimer);
    if (persistTimer) clearTimeout(persistTimer);
    if (usageRefreshTimer) clearTimeout(usageRefreshTimer);
    registry.stop();
    openCodeStream?.close();
    const deadline = setTimeout(() => process.exit(1), 4000);
    deadline.unref();
    await Promise.allSettled([stats?.flush(), prPoller.stop(), connectors.stop(), integrations.stop(), updateStore(() => undefined)]);
    process.exit(exitCode);
  };
  listener.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE"
      ? `Gitkeep cannot start: port ${PORT} is already in use.`
      : `Gitkeep could not listen on ${HOST}:${PORT}: ${error.message}`);
    void shutdown(1);
  });
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void start();

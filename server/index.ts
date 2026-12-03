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
import { createOpenCodeSession, discoverOpenCode, loadModelPrices, promptOpenCodeSession, reconcileVillage, replyToPermission, startOpenCode, subscribeEvents } from "./opencode.js";
import { registry, type VillageDirectory } from "./harness/registry.js";
import { safeEventSummary, stateForEvent } from "./privacy.js";
import { interpretEvent } from "./events.js";
import { UsageTracker } from "./usage.js";
import { assignAgentNames, pickAgentName } from "./names.js";
import { collectRepoFacts } from "./facts.js";
import { PrPoller } from "./github/pr/poller.js";
import { createDeploymentTracker } from "./github/pr/deployments.js";
import { parseEnvironmentMappings } from "./github/pr/deployment-config.js";
import { registerPrRoutes, onPrEvents } from "./github/pr/routes.js";
import { ConnectorManager } from "./mcp/manager.js";
import { registerSignalRoutes, onSignalEvents } from "./mcp/routes.js";
import { registerBalladRoutes } from "./ballad/routes.js";
import { createStatsService, registerStatsRoutes, onStatsEvents, type StatsService } from "./stats/index.js";
import { registerSpotifyRoutes } from "./spotify/routes.js";
import { createPomodoroStore, registerPomodoroRoutes } from "./pomodoro/routes.js";

const execFileAsync = promisify(execFile);
const app = express();
const PORT = Number(process.env.PORT ?? 4174);
const HOST = "127.0.0.1";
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

function broadcast(payload: unknown) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  clients.forEach((client) => client.write(line));
}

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
  const active = await tracker();
  if (active.priceCount > 0 && Date.now() - pricesLoadedAt < 30 * 60_000) return;
  pricesLoading ??= refreshPrices().finally(() => { pricesLoading = null; });
  await pricesLoading;
}

async function currentSnapshot() {
  const active = await tracker();
  return snapshot(setup, currentMode === "demo" ? agents : [...agents, ...externalAgents], currentMode, playbackDelayMs, active.summary(), await harnessInfos());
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
  const active = await tracker();
  const found = registry.agents(villageDirectories);
  const previous = externalAgents;
  const named = assignAgentNames([...agents, ...found], [...agents, ...previous]).slice(agents.length);
  externalAgents = named.map((agent) => {
    if (agent.tokens) active.apply(agent.sessionId, agent.tokens, undefined, agent.model);
    const usage = active.session(agent.sessionId);
    return { ...agent, estimatedCostUsd: usage ? usage.estimatedUsd : undefined };
  });
}

async function updateAllVillages() {
  const store = await readStore();
  const active = await tracker();
  await ensurePrices();
  const previousAgents = agents;
  const openCodeOn = await harnessEnabled("opencode");
  const directories: VillageDirectory[] = [];
  const results = await Promise.all(store.villages.map(async (village) => {
    const listed = await execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: village.path, timeout: 5000 })
      .catch(() => ({ stdout: `worktree ${village.path}\nbranch refs/heads/${village.branch}` }));
    const requests = listed.stdout.split(/\n\n+/).map((block) => {
      const directory = block.match(/^worktree (.+)$/m)?.[1];
      const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? village.branch;
      if (directory) directories.push({ villageId: village.id, path: directory, branch });
      return directory && openCodeOn ? reconcileVillage(village, directory, branch, previousAgents) : Promise.resolve([]);
    });
    return (await Promise.all(requests)).flat();
  }));
  villageDirectories = directories;
  agents = assignAgentNames(results.flat(), previousAgents).map((agent) => {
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
  const storedVillages = (await readStore()).villages;
  const eventDirectory = info.directory;
  let village = storedVillages.find((item) => item.id === lookup?.villageId)
    ?? storedVillages.find((item) => item.path === lookup?.location || item.path === eventDirectory);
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
  if (!village) return;
  if (!lookup && !eventDirectory) return;

  const active = await tracker();
  // Usage events describe a single step, not running totals; refresh the authoritative totals soon.
  if (info.usage) scheduleUsageRefresh();
  const state = info.state;
  const nextOutcome = info.outcome ? { lastOutcome: info.outcome, lastOutcomeAt: Date.now() } : {};
  const usage = active.session(sessionId);
  const revise = (agent: Agent): Agent => {
    const nextState = state ?? agent.state;
    const complete = nextState === "complete";
    return {
      ...agent,
      state: nextState,
      activity: complete ? "idle" : info.activity ?? agent.activity,
      toolName: complete ? undefined : info.activity !== undefined ? info.toolName : agent.toolName,
      permission: state === null || state === "attention" ? agent.permission : undefined,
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
      villageId: village.id,
      location: eventDirectory,
      branch: village.branch,
    };
    agents = [...agents, revise(created)];
  } else {
    agents = agents.map((agent) => agent.sessionId === sessionId ? revise(agent) : agent);
  }

  if (stateForEvent(type) === null || state === null) {
    await pushSnapshot();
    return;
  }
  const entry: ChronicleEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    sessionId,
    agentName: lookup?.name ?? "Agent",
    state,
    toolName: info.toolName,
    activity: info.activity,
    villageId: village.id,
    summary: safeEventSummary(type),
  };
  await addChronicle(entry);
  if (state === "attention") await updateAllVillages();
  const stored = await readStore();
  if (state === "attention" && stored.notificationsEnabled && platform() === "darwin") {
    const escapeAppleScript = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const repoName = village.name.slice(0, 60);
    const agentName = entry.agentName.slice(0, 60);
    const script = `display notification "Permission required" with title "Gitkeep · ${escapeAppleScript(repoName)}" subtitle "${escapeAppleScript(agentName)}"`;
    void execFileAsync("osascript", ["-e", script], { timeout: 5000 }).catch(() => undefined);
  }
  broadcast({ type: "entry", entry });
  await pushSnapshot();
}

async function connectStream() {
  if (reconnecting || setup.opencode !== "connected") return;
  reconnecting = true;
  try {
    openCodeStream = await subscribeEvents(handleOpenCodeEvent);
    reconnecting = false;
    await updateAllVillages();
    await pushSnapshot();
    openCodeStream.done.catch(async () => {
      openCodeStream = null;
      setup = { ...setup, opencode: "error", message: "Event stream ended; reconnecting and reconciling" };
      broadcast({ type: "reconnecting" });
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1200));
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

app.get("/api/events", (_req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: "connected" })}\n\n`);
  clients.add(res);
  res.on("close", () => clients.delete(res));
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "gitkeep", protocol: 1, pid: process.pid, mode: currentMode }));

app.get("/api/setup", async (_req, res) => {
  setup = { ...setup, gh: await checkGh(), harnesses: await harnessInfos() };
  res.json(setup);
});

app.get("/api/harnesses", async (_req, res) => {
  res.json({ harnesses: await harnessInfos() });
});

app.post("/api/harnesses/:id", async (req, res) => {
  const id = req.params.id as HarnessId;
  if (!registry.get(id)) return res.status(404).json({ error: "Unknown harness" });
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
  await updateStore((store) => { store.harnesses[id] = req.body.enabled; });
  await registry.pollOnce();
  await updateAllVillages();
  await pushSnapshot();
  res.json({ harnesses: await harnessInfos() });
});

app.post("/api/opencode/start", async (_req, res) => {
  try {
    setup = { ...setup, ...await startOpenCode(), gh: await checkGh() };
    currentMode = "live";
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
    currentMode = "live";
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
  return {
    id: String(item.id ?? content.id ?? ""),
    title: String(content.title ?? item.title ?? "Untitled item"),
    type: kind.toLowerCase(),
    number: typeof content.number === "number" ? content.number : undefined,
    repository: typeof repo === "string" ? repo : undefined,
    url: typeof content.url === "string" ? content.url : undefined,
    body: typeof content.body === "string" ? content.body : undefined,
  };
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
    const [issueOutput, userOutput] = await Promise.all([
      execFileAsync("gh", ["issue", "list", "--repo", repository, "--state", "open", "--limit", "100", "--json", "number,title,body,labels,state,url"], { timeout: 15000, maxBuffer: 2_000_000 }),
      execFileAsync("gh", ["api", "user", "--jq", ".login"], { timeout: 10000 }).catch(() => null),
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
    const owners = [...new Set([repository.split("/")[0], userOutput?.stdout.trim()].filter((owner): owner is string => Boolean(owner)))];
    const projectResults = await Promise.all(owners.map(async (owner) => {
      try {
        const { stdout } = await execFileAsync("gh", ["project", "list", "--owner", owner, "--limit", "100", "--format", "json"], { timeout: 15000, maxBuffer: 2_000_000 });
        const rawProjects = parseJsonOutput(stdout) as Record<string, unknown> | unknown[];
        const projectList = Array.isArray(rawProjects) ? rawProjects : Array.isArray(rawProjects.projects) ? rawProjects.projects : [];
        return projectList.map((item) => normalizeProject(item, owner)).filter((project) => project.number > 0);
      } catch {
        return [];
      }
    }));
    const projects = projectResults.flat();
    const projectError = projects.length ? undefined : "Projects could not be loaded; GitHub CLI may need the Projects permission scope.";
    res.json({ repository, remotes: village.remotes ?? [], githubRemote: village.githubRemote, issues, projects, projectError });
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
    const { stdout } = await execFileAsync("gh", [
      "project", "item-list", String(number), "--owner", owner, "--format", "json", "--limit", "100",
    ], { timeout: 15000, maxBuffer: 2_000_000 });
    const raw = parseJsonOutput(stdout) as Record<string, unknown> | unknown[];
    const items = Array.isArray(raw) ? raw : Array.isArray(raw.items) ? raw.items : [];
    res.json({ items: items.map(normalizeProjectItem) });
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
    const session = await createOpenCodeSession(worktreePath, `GitHub #${issueNumber}: ${String(issue.title ?? "").slice(0, 120)}`);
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
    await updateAllVillages();
    await pushSnapshot();
    res.status(202).json({ sessionId: session.id, issueNumber, worktreePath });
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

app.delete("/api/repositories/:id", async (req, res) => {
  await updateStore((store) => { store.villages = store.villages.filter((village) => village.id !== req.params.id); });
  await updateAllVillages();
  await pushSnapshot();
  res.status(204).end();
});

app.post("/api/demo", async (_req, res) => {
  currentMode = "demo";
  agents = [];
  await pushSnapshot();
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
const prPoller = new PrPoller({
  deploymentTracker: createDeploymentTracker({
    environmentNames: parseEnvironmentMappings(process.env.GITKEEP_PR_ENVIRONMENTS),
    loadMilestones: async () => (await readStore()).prDeploymentMilestones,
    saveMilestones: async (milestones) => { await updateStore((store) => { store.prDeploymentMilestones = milestones; }); },
  }),
  loadSeen: async () => (await readStore()).prSeen,
  saveSeen: async (keys: string[]) => { await updateStore((store) => { store.prSeen = keys; }); },
});
registerPrRoutes(app, prPoller);
onPrEvents(prPoller, (type, payload) => broadcast({ type, payload }));

const connectors = new ConnectorManager({
  loadEnabled: async () => (await readStore()).connectors,
  saveEnabled: async (id, enabled) => { await updateStore((store) => { store.connectors[id] = enabled; }); },
  loadDismissed: async () => (await readStore()).signalDismissed,
  saveDismissed: async (dismissed) => { await updateStore((store) => { store.signalDismissed = dismissed; }); },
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
  setup = await discoverOpenCode();
  setup = { ...setup, gh: await checkGh() };
  const store = await readStore();
  setup = { ...setup, notificationsEnabled: store.notificationsEnabled };
  if (store.villages.length) currentMode = "live";
  registry.on("change", () => {
    if (currentMode !== "live") return;
    void updateExternalAgents().then(pushSnapshot).catch(() => undefined);
  });
  registry.start(async () => (await readStore()).harnesses);
  prPoller.start();
  void connectors.start().catch(() => undefined);
  stats = await createStatsService({ realmForCwd: (cwd) => villageDirectories.filter((item) => cwd === item.path || cwd.startsWith(`${item.path}/`)).sort((a, b) => b.path.length - a.path.length)[0]?.villageId });
  registerStatsRoutes(app, stats);
  registerPomodoroRoutes(app, await createPomodoroStore(), () => stats);
  onStatsEvents(stats, broadcast);
  registry.on("activity", (record) => stats?.record({ type: "activity", ...record }));
  prPoller.on("dashboard", (dashboard) => {
    dashboard.merged.forEach((pr) => stats?.record({ type: "pr", kind: "merged", id: pr.id }));
    dashboard.reviewed.forEach((pr) => stats?.record({ type: "pr", kind: "reviewed", id: pr.id }));
  });
  if (setup.opencode === "connected") {
    await updateAllVillages();
    await connectStream();
  } else if (store.villages.length) {
    await updateAllVillages();
  }
  const webRoot = process.env.GITKEEP_WEB_ROOT ? resolve(process.env.GITKEEP_WEB_ROOT) : join(__dirname, "../dist");
  if (isProduction || existsSync(join(webRoot, "index.html"))) {
    app.use(express.static(webRoot));
    app.get("*", async (_req, res) => res.sendFile(join(webRoot, "index.html")));
  }
  app.listen(PORT, HOST, () => console.log(`Gitkeep bridge listening on http://${HOST}:${PORT}`));
  const reconcileTimer = setInterval(async () => {
    await updateAllVillages();
    await pushSnapshot();
  }, 30_000);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(reconcileTimer);
    if (persistTimer) clearTimeout(persistTimer);
    if (usageRefreshTimer) clearTimeout(usageRefreshTimer);
    registry.stop();
    prPoller.stop?.();
    openCodeStream?.close();
    const deadline = setTimeout(() => process.exit(1), 4000);
    deadline.unref();
    await Promise.allSettled([stats?.flush(), connectors.stop(), updateStore(() => undefined)]);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void start();

import { createHash } from "node:crypto";
import { failureOf, fetchTransport, GithubError, type Transport } from "./client.js";
import type { DeploymentEnvironment, PrDashboard, PrDeployment } from "./model.js";

const STAGES: DeploymentEnvironment[] = ["dev", "qa", "prd"];
const NAME = /^[A-Za-z0-9_.-]+$/;
const RETENTION_MS = 90 * 86_400_000;
type Json = Record<string, any>; // GitHub responses are validated at the boundary.

interface Deployment {
  sha: string;
  createdAt: string;
  state: string | null;
  statusAt: string | null;
  url: string | null;
  succeededAt: string | null;
  successUrl: string | null;
  uncertainHistory: boolean;
}
interface Evidence { deployments: Deployment[]; incomplete: boolean; currentIncomplete: boolean }
type RepoEvidence = Map<DeploymentEnvironment, Evidence>;

/** A settings change invalidated a deployment read that was still in flight. */
export class DeploymentMappingChanged extends Error {}

/** Minimal, account-scoped evidence persisted by the caller. */
export interface DeploymentMilestone {
  viewer: string;
  repo: string;
  prId: string;
  prNumber: number;
  mergeSha: string;
  stage: DeploymentEnvironment;
  environmentName: string;
  reached: PrDeployment;
}

export interface DeploymentTrackerOptions {
  loadMilestones?: () => Promise<DeploymentMilestone[]>;
  saveMilestones?: (milestones: DeploymentMilestone[]) => Promise<void>;
  environmentNames?: Record<string, Partial<Record<DeploymentEnvironment, string>>>;
  /** GraphQL transport, compatible with the dashboard client. */
  transport?: Transport;
  /** Override the REST comparison for tests or alternate clients. */
  compare?: (token: string, repo: string, mergeSha: string, deployedSha: string) => Promise<boolean>;
  fetch?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  maxCompareRequests?: number;
  /** Stop starting evidence requests after this elapsed time; deferred stages stay unknown. */
  maxEnrichMs?: number;
  maxContainmentEntries?: number;
  /** Map the canonical stage to the actual GitHub environment name. */
  environmentName?: (repo: string, stage: DeploymentEnvironment, viewer?: string) => string | undefined;
}

function splitRepo(repo: string): [string, string] | null {
  const parts = repo.split("/");
  return parts.length === 2 && parts.every((part) => NAME.test(part)) ? [parts[0], parts[1]] : null;
}

function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value as K);
}

function result(environment: DeploymentEnvironment, status: PrDeployment["status"], description: string, deployment?: Deployment): PrDeployment {
  return {
    environment, status, description,
    url: deployment?.url ?? null,
    updatedAt: deployment?.statusAt ?? null,
    ...(deployment ? { version: deployment.sha, source: "GitHub deployments" } : {}),
  };
}

function parseEvidence(connection: any, errored: boolean, now: number): Evidence | undefined {
  if (!connection || !Array.isArray(connection.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") return undefined;
  let incomplete = errored || connection.pageInfo.hasNextPage;
  let currentIncomplete = errored;
  const deployments: Deployment[] = [];
  for (const n of connection.nodes) {
    if (!n || typeof n.commitOid !== "string" || !n.commitOid || typeof n.createdAt !== "string") {
      incomplete = true;
      currentIncomplete = true;
      continue;
    }
    const validLatest = n.latestStatus === null || (n.latestStatus && typeof n.latestStatus.state === "string" && typeof n.latestStatus.createdAt === "string");
    const validHistory = n.statuses && Array.isArray(n.statuses.nodes) && typeof n.statuses.pageInfo?.hasNextPage === "boolean";
    if (!validLatest || !validHistory) incomplete = true;
    if (!validLatest) currentIncomplete = true;
    const statuses = validHistory ? n.statuses.nodes : [];
    if (statuses.some((s: any) => !s || typeof s.state !== "string" || typeof s.createdAt !== "string")) incomplete = true;
    const successes = [...statuses, n.latestStatus].filter((s: any) => s?.state === "SUCCESS" && typeof s.createdAt === "string")
      .sort((a: any, b: any) => a.createdAt.localeCompare(b.createdAt));
    const first = successes[0];
    const uncertainHistory = !first && (!validHistory || n.statuses.pageInfo.hasNextPage ||
      (!n.latestStatus && statuses.length === 0) ||
      (n.latestStatus?.state === "INACTIVE" && (!Number.isFinite(Date.parse(n.createdAt)) || now - Date.parse(n.createdAt) > RETENTION_MS)));
    if (uncertainHistory) incomplete = true;
    deployments.push({
      sha: n.commitOid, createdAt: n.createdAt, state: n.latestStatus?.state ?? null,
      statusAt: n.latestStatus?.createdAt ?? null,
      url: n.latestStatus?.logUrl ?? n.latestStatus?.environmentUrl ?? null,
      succeededAt: first?.createdAt ?? null,
      successUrl: first?.logUrl ?? first?.environmentUrl ?? n.latestStatus?.logUrl ?? n.latestStatus?.environmentUrl ?? null,
      uncertainHistory,
    });
  }
  return { deployments, incomplete, currentIncomplete };
}

function makeQuery(repos: string[], nameOf: (repo: string, stage: DeploymentEnvironment) => string) {
  const declarations: string[] = [];
  const variables: Record<string, string | string[]> = {};
  const fields: string[] = [];
  repos.forEach((repo, r) => {
    const parts = splitRepo(repo);
    if (!parts) return;
    declarations.push(`$o${r}: String!`, `$n${r}: String!`);
    variables[`o${r}`] = parts[0]; variables[`n${r}`] = parts[1];
    const stages = STAGES.map((stage, i) => {
      declarations.push(`$e${r}_${i}: [String!]`);
      variables[`e${r}_${i}`] = [nameOf(repo, stage)];
      return `e${i}: deployments(environments: $e${r}_${i}, first: 30, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { commitOid createdAt latestStatus { state createdAt logUrl environmentUrl } statuses(first: 10) { nodes { state createdAt logUrl environmentUrl } pageInfo { hasNextPage } } } pageInfo { hasNextPage } }`;
    });
    fields.push(`r${r}: repository(owner: $o${r}, name: $n${r}) { ${stages.join(" ")} }`);
  });
  return { query: `query Deployments(${declarations.join(", ")}) { ${fields.join(" ")} }`, variables, count: fields.length };
}

/** Tracks historical arrival and the version reported by the latest successful deployment record. */
export function createDeploymentTracker(options: DeploymentTrackerOptions = {}) {
  const now = options.now ?? Date.now;
  const transport = options.transport ?? fetchTransport;
  const nameOf = (repo: string, stage: DeploymentEnvironment, viewer?: string) => options.environmentName?.(repo, stage, viewer) ?? options.environmentNames?.[repo.toLowerCase()]?.[stage] ?? stage;
  const ttl = Math.max(0, options.cacheTtlMs ?? 60_000);
  const budgetMax = Math.max(0, Math.floor(options.maxCompareRequests ?? 40));
  const timeBudget = Math.max(0, options.maxEnrichMs ?? 15_000);
  const pairMax = Math.max(1, Math.floor(options.maxContainmentEntries ?? 10_000));
  const repos = new Map<string, { at: number; evidence: RepoEvidence }>();
  const pairs = new Map<string, boolean>();
  // Unlike network caches, persisted milestones belong to viewers rather than tokens.
  const milestones = new Map<string, DeploymentMilestone>();
  const milestoneKey = (m: Pick<DeploymentMilestone, "viewer" | "repo" | "prId" | "mergeSha" | "stage" | "environmentName">) =>
    JSON.stringify([m.viewer.toLowerCase(), m.repo.toLowerCase(), m.prId, m.mergeSha, m.stage, m.environmentName]);
  let loaded: Promise<void> | undefined;
  let dirty = false;
  let identity: string | null = null;
  let cursor = 0;
  let generation = 0;
  const loadMilestones = () => loaded ??= (async () => {
    try {
      const rows = await options.loadMilestones?.();
      if (!Array.isArray(rows)) return;
      for (const m of rows.slice(-1000)) {
        if (!m || typeof m.viewer !== "string" || !m.viewer || typeof m.repo !== "string" || !splitRepo(m.repo) ||
            typeof m.prId !== "string" || !m.prId || !Number.isInteger(m.prNumber) || typeof m.mergeSha !== "string" || !m.mergeSha ||
            !STAGES.includes(m.stage) || typeof m.environmentName !== "string" || !m.environmentName ||
            m.reached?.status !== "deployed" || m.reached.environment !== m.stage) continue;
        const r = m.reached;
        const clean: DeploymentMilestone = {
          viewer: m.viewer, repo: m.repo, prId: m.prId, prNumber: m.prNumber, mergeSha: m.mergeSha, stage: m.stage,
          environmentName: m.environmentName,
          reached: { environment: m.stage, status: "deployed", description: `Reached ${m.stage} (previously observed deployment; not necessarily the first or current deployment)`,
            url: typeof r.url === "string" ? r.url : null, updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : null,
            version: typeof r.version === "string" ? r.version : null, source: "GitHub deployments" },
        };
        boundedSet(milestones, milestoneKey(clean), clean, 1000);
      }
    } catch { /* Persistence is best effort. */ }
  })();

  const compare = options.compare ?? (async (token: string, repo: string, merge: string, deployed: string, timeoutMs = 10_000) => {
    const parts = splitRepo(repo);
    if (!parts) throw new Error("Invalid repository");
    const response = await (options.fetch ?? fetch)(`https://api.github.com/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/compare/${encodeURIComponent(merge)}...${encodeURIComponent(deployed)}?per_page=1`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "gitkeep", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    let body: Json | null = null;
    try { body = await response.json() as Json; } catch { /* invalid response */ }
    const failure = failureOf({ status: response.status, headers, body: body ? { data: body, errors: body.message ? [{ message: body.message }] : [] } : null }, now());
    if (failure) throw failure;
    if (!body || !["identical", "ahead", "behind", "diverged"].includes(body.status)) throw new Error("Invalid compare response");
    return body.status === "identical" || body.status === "ahead";
  });

  async function load(token: string, names: string[], deadline: number, mapping: (repo: string, stage: DeploymentEnvironment) => string, startedGeneration: number): Promise<Map<string, RepoEvidence>> {
    const output = new Map<string, RepoEvidence>();
    const missing: string[] = [];
    for (const repo of names) {
      const cached = repos.get(repo);
      if (cached && now() - cached.at < ttl && now() >= cached.at) output.set(repo, cached.evidence);
      else missing.push(repo);
    }
    for (let start = 0; start < missing.length; start += 15) {
      if (now() >= deadline) break;
      const batch = missing.slice(start, start + 15);
      const request = makeQuery(batch, mapping);
      if (!request.count) continue;
      try {
        const response = await transport(token, request.query, request.variables, Math.max(1, Math.min(10_000, Math.floor(deadline - now()))));
        const failure = failureOf(response, now());
        if (failure) throw failure;
        const errors: Json[] = Array.isArray(response.body?.errors) ? response.body!.errors : [];
        batch.forEach((repo, r) => {
          const block = response.body?.data?.[`r${r}`];
          if (!block) return;
          const evidence: RepoEvidence = new Map();
          STAGES.forEach((stage, i) => {
            const errored = errors.some((error) => !Array.isArray(error.path) || (error.path[0] === `r${r}` && (error.path.length === 1 || error.path[1] === `e${i}`)));
            const parsed = parseEvidence(block[`e${i}`], errored, now());
            if (parsed) evidence.set(stage, parsed);
          });
          output.set(repo, evidence);
          // Retry partial responses on the next poll rather than caching errors.
          if (generation === startedGeneration && !errors.length && evidence.size === STAGES.length) boundedSet(repos, repo, { at: now(), evidence }, 200);
        });
      } catch (error) {
        if (error instanceof GithubError && error.code === "rate-limited") throw error;
        // No stale repository data is used as current evidence.
      }
    }
    return output;
  }

  return {
    invalidate() { generation++; repos.clear(); pairs.clear(); cursor = 0; },
    async enrich(token: string, dashboard: PrDashboard): Promise<PrDashboard> {
      const startedGeneration = generation;
      const deadline = now() + timeBudget;
      // A token fingerprint prevents a token with fewer permissions reusing evidence from another token.
      const nextIdentity = dashboard.viewer?.login ? `${dashboard.viewer.login.toLowerCase()}:${createHash("sha256").update(token).digest("hex")}` : null;
      if (!nextIdentity || identity !== nextIdentity) { repos.clear(); pairs.clear(); cursor = 0; identity = nextIdentity; }
      await loadMilestones();
      if (startedGeneration !== generation) throw new DeploymentMappingChanged();
      const closed = dashboard.closed.map((pr) => ({ ...pr, deployments: STAGES.map((stage) =>
        result(stage, pr.state === "CLOSED" && !pr.mergedAt ? "not-applicable" : "unknown",
          pr.state === "CLOSED" && !pr.mergedAt ? "Not applicable: pull request was closed without merging" : "Deployment evidence unavailable")) }));
      if (!nextIdentity) return { ...dashboard, closed };
      const eligible = closed.filter((pr) => (pr.state === "MERGED" || !!pr.mergedAt) && !!pr.mergeCommitOid);
      const names = new Map(eligible.flatMap((pr) => STAGES.map((stage) => [`${pr.repo.toLowerCase()}@${stage}`, nameOf(pr.repo, stage, dashboard.viewer!.login.toLowerCase())] as const)));
      const mapping = (repo: string, stage: DeploymentEnvironment) => names.get(`${repo.toLowerCase()}@${stage}`) ?? stage;
      const evidence = await load(token, [...new Set(eligible.map((pr) => pr.repo))], deadline, mapping, startedGeneration);
      if (startedGeneration !== generation) throw new DeploymentMappingChanged();
      let budget = budgetMax;
      const tasks = eligible.flatMap((pr) => STAGES.map((stage) => ({ pr, stage })));
      const offset = tasks.length ? cursor % tasks.length : 0;
      // Rotating the starting task gives every PR/stage a chance under a small request budget.
      if (tasks.length) cursor = (offset + 1) % tasks.length;
      for (let i = 0; i < tasks.length; i++) {
        const { pr, stage } = tasks[(offset + i) % tasks.length];
        const milestone: Omit<DeploymentMilestone, "reached"> = { viewer: dashboard.viewer!.login, repo: pr.repo, prId: pr.id,
          prNumber: pr.number, mergeSha: pr.mergeCommitOid!, stage, environmentName: mapping(pr.repo, stage) };
        const key = milestoneKey(milestone);
        const previous = milestones.get(key)?.reached;
        const data = evidence.get(pr.repo)?.get(stage);
        const set = (value: PrDeployment) => { pr.deployments![STAGES.indexOf(stage)] = value; };
        if (previous) {
          set(!data || data.incomplete ? { ...previous, description: `${previous.description} (previously observed; current evidence incomplete)` } : previous);
          continue;
        }
        if (!data) { set(result(stage, "unknown", "Deployment evidence unavailable")); continue; }
        if (!data.deployments.length) { set(result(stage, "unknown", "No deployment evidence available")); continue; }
        let uncertain = data.incomplete;
        const contains = async (dep: Deployment): Promise<boolean | null> => {
          if (dep.sha === pr.mergeCommitOid) return true;
          const pair = JSON.stringify([pr.repo.toLowerCase(), pr.mergeCommitOid, dep.sha]);
          if (pairs.has(pair)) return pairs.get(pair)!;
          if (budget <= 0 || now() >= deadline) return null;
          budget--;
          try {
            const answer = await compare(token, pr.repo, pr.mergeCommitOid!, dep.sha, Math.max(1, Math.min(10_000, Math.floor(deadline - now()))));
            boundedSet(pairs, pair, answer, pairMax);
            return answer;
          } catch (error) {
            if (error instanceof GithubError && error.code === "rate-limited") throw error;
            return null;
          }
        };
        let found: Deployment | undefined;
        for (const dep of data.deployments.filter((d) => d.succeededAt).slice().reverse()) {
          const answer = await contains(dep);
          if (answer === true) { found = dep; break; }
          if (answer === null) uncertain = true;
        }
        if (found) {
          const dep = { ...found, url: found.successUrl, statusAt: found.succeededAt };
          const value = result(stage, "deployed", `Reached ${stage} (observed deployment; not necessarily the first or current deployment)`, dep);
          boundedSet(milestones, key, { ...milestone, reached: value }, 1000); dirty = true; set(value); continue;
        }
        let attempt: Deployment | undefined;
        if (!uncertain) {
          for (const dep of data.deployments.filter((d) => !d.succeededAt && ["PENDING", "QUEUED", "WAITING", "IN_PROGRESS", "FAILURE", "ERROR"].includes(d.state ?? ""))) {
            const answer = await contains(dep);
            if (answer === null) { uncertain = true; break; }
            if (answer) { attempt = dep; break; }
          }
        }
        if (uncertain) set(result(stage, "unknown", "Deployment history or commit ancestry is incomplete"));
        else if (attempt) {
          const status = ["FAILURE", "ERROR"].includes(attempt.state!) ? "failed" : attempt.state === "IN_PROGRESS" ? "running" : "pending";
          set(result(stage, status, `Deployment attempt ${status} for ${stage}; arrival not observed`, attempt));
        } else set(result(stage, "pending", `No containing successful deployment observed for ${stage}`));
      }
      if (startedGeneration !== generation) throw new DeploymentMappingChanged();
      if (dirty && options.saveMilestones) {
        try { await options.saveMilestones([...milestones.values()]); dirty = false; } catch { /* Retry on a later refresh. */ }
      }
      for (const pr of closed) {
        if ((pr.state === "MERGED" || pr.mergedAt) && !pr.mergeCommitOid) {
          pr.deployments = STAGES.map((stage) => result(stage, "unknown", "Merge commit SHA unavailable"));
        }
        for (const stage of pr.deployments ?? []) {
          const unknown = { status: "unknown" as const, url: null, updatedAt: null, version: null };
          if (pr.state === "CLOSED" && !pr.mergedAt) {
            stage.reportedLive = { ...unknown, status: "not-applicable" };
            continue;
          }
          stage.reportedLive = unknown;
          const data = evidence.get(pr.repo)?.get(stage.environment);
          // Older history can be truncated without invalidating the latest complete successful record.
          if (!pr.mergeCommitOid || !data || data.currentIncomplete) continue;
          const activeIndex = data.deployments.findIndex((deployment) => deployment.state === "SUCCESS");
          if (activeIndex < 0 || data.deployments.slice(0, activeIndex).some((deployment) => !deployment.state)) continue;
          const active = data.deployments[activeIndex];
          const pair = JSON.stringify([pr.repo.toLowerCase(), pr.mergeCommitOid, active.sha]);
          let contained: boolean | undefined = active.sha === pr.mergeCommitOid ? true : pairs.get(pair);
          if (contained === undefined && budget > 0 && now() < deadline) {
            budget--;
            try {
              contained = await compare(token, pr.repo, pr.mergeCommitOid, active.sha, Math.max(1, Math.min(10_000, Math.floor(deadline - now()))));
              boundedSet(pairs, pair, contained, pairMax);
            } catch (error) {
              if (error instanceof GithubError && error.code === "rate-limited") throw error;
            }
          }
          if (contained !== undefined) stage.reportedLive = {
            status: contained ? "included" : "not-included", url: active.url, updatedAt: active.statusAt, version: active.sha,
          };
        }
      }
      if (startedGeneration !== generation) throw new DeploymentMappingChanged();
      return { ...dashboard, closed };
    },
  };
}

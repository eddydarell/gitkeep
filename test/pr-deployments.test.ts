import assert from "node:assert/strict";
import test from "node:test";
import { createDeploymentTracker, DeploymentMappingChanged, type DeploymentMilestone } from "../server/github/pr/deployments.js";
import { GithubError, type Transport } from "../server/github/pr/client.js";
import { emptyDashboard, type PrItem } from "../server/github/pr/model.js";

const date = "2026-01-01T00:00:00Z";
const status = (state: string, createdAt = date) => ({ state, createdAt, logUrl: `https://example.test/${state}`, environmentUrl: null });
const deployment = (sha: string, state: string | null, history: string[] = [], more = false) => ({
  commitOid: sha, createdAt: date, latestStatus: state ? status(state) : null,
  statuses: { nodes: history.map((s) => status(s)), pageInfo: { hasNextPage: more } },
});
const connection = (nodes: unknown[] = [], more = false) => ({ nodes, pageInfo: { hasNextPage: more } });
const repo = (dev = connection(), qa = connection(), prd = connection()) => ({ e0: dev, e1: qa, e2: prd });
const pr = (id = "p1", sha: string | null = "merge", repository = "Owner/Repo"): PrItem => ({
  id, number: Number(id.replace(/\D/g, "")) || 1, repo: repository, mergeCommitOid: sha,
  state: "MERGED", mergedAt: date, role: "closed", title: id, url: "", author: null, isDraft: false,
  updatedAt: date, mergeable: "UNKNOWN", mergeStateStatus: "", reviewDecision: null, rollupState: null,
  commentCount: 0, threadCount: 0, unresolvedThreadCount: 0, latestThread: null, reviews: [], reviewRequests: [], requestedBy: null,
  flags: { conflict: false, ciFailed: false, changesRequested: false, approved: false, readyToMerge: false, unresolvedThreads: false, needsMyReview: false },
});
const dashboard = (items: PrItem[] = [pr()], viewer = "alice") => ({ ...emptyDashboard(), viewer: { login: viewer }, closed: items });
const transport = (blocks: Record<string, unknown>, errors: unknown[] = []): Transport => async (_token, _query, variables) => {
  const data: Record<string, unknown> = {};
  for (let i = 0; `o${i}` in variables; i++) data[`r${i}`] = blocks[`${variables[`o${i}`]}/${variables[`n${i}`]}`] ?? null;
  return { status: 200, headers: {}, body: { data, errors } };
};
const statuses = (d: Awaited<ReturnType<ReturnType<typeof createDeploymentTracker>["enrich"]>>) => d.closed.map((p) => p.deployments!.map((v) => v.status));

test("exact match and ancestry prove independent stages; behind and diverged do not", async () => {
  const fetchCalls: string[] = [];
  const t = createDeploymentTracker({
    transport: transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")]), connection([deployment("other", "SUCCESS")]), connection([deployment("third", "SUCCESS")])) }),
    fetch: async (url, init) => {
      fetchCalls.push(String(url));
      assert.equal((init!.headers as Record<string, string>).authorization, "Bearer secret");
      assert.ok(init!.signal);
      return new Response(JSON.stringify({ status: String(url).includes("other") ? "ahead" : "behind" }), { status: 200 });
    },
  });
  const d = await t.enrich("secret", dashboard());
  assert.deepEqual(statuses(d), [["deployed", "deployed", "pending"]]);
  assert.match(d.closed[0].deployments![0].description, /Reached dev/);
  assert.equal(fetchCalls.length, 2);
  assert.ok(fetchCalls[0].includes("compare/merge...other"));
  const div = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("x", "SUCCESS")])) }), fetch: async () => new Response(JSON.stringify({ status: "diverged" }), { status: 200 }) });
  assert.equal((await div.enrich("t", dashboard())).closed[0].deployments![0].status, "pending");
});

test("attempt status requires matching ancestry and stages never imply one another", async () => {
  for (const [state, expected] of [["FAILURE", "failed"], ["ERROR", "failed"], ["IN_PROGRESS", "running"], ["PENDING", "pending"], ["WAITING", "pending"], ["QUEUED", "pending"]]) {
    const t = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("merge", state)]), connection(), connection([deployment("merge", "SUCCESS")])) }) });
    assert.deepEqual(statuses(await t.enrich("t", dashboard())), [[expected, "unknown", "deployed"]]);
  }
  const t = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("else", "FAILURE")])) }), compare: async () => false });
  const item = (await t.enrich("t", dashboard())).closed[0].deployments![0];
  assert.equal(item.status, "pending");
  assert.match(item.description, /No containing/);
});

test("inactive needs historical success; rollbacks preserve observed arrivals", async () => {
  let response = repo(connection([deployment("new", "SUCCESS"), deployment("merge", "INACTIVE", ["SUCCESS"]) ]), connection([deployment("merge", "INACTIVE")]));
  const t = createDeploymentTracker({ cacheTtlMs: 0, transport: async (...args) => transport({ "Owner/Repo": response })(...args), compare: async () => false, now: () => Date.parse("2026-01-02T00:00:00Z") });
  const first = await t.enrich("t", dashboard());
  assert.deepEqual(statuses(first), [["deployed", "pending", "unknown"]]);
  assert.equal(first.closed[0].deployments![0].url, "https://example.test/SUCCESS");
  assert.equal(first.closed[0].deployments![0].reportedLive?.status, "not-included");
  response = repo(connection([deployment("new", "SUCCESS")]));
  const second = await t.enrich("t", dashboard());
  assert.equal(second.closed[0].deployments![0].status, "deployed");
  assert.match(second.closed[0].deployments![0].description, /not necessarily.*current/);
  assert.equal(second.closed[0].deployments![0].reportedLive?.status, "not-included");
});

test("reported live uses the latest successful record, not a newer failed attempt", async () => {
  const t = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("new", "FAILURE"), deployment("merge", "SUCCESS")])) }) });
  const stage = (await t.enrich("t", dashboard())).closed[0].deployments![0];
  assert.equal(stage.reportedLive?.status, "included");
  assert.equal(stage.reportedLive?.version, "merge");
});

test("reported live distinguishes missing latest data from truncated older history", async () => {
  const t = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")], true), connection([deployment("other", "SUCCESS")]), connection([deployment("merge", "SUCCESS")])) }, [{ path: ["r0", "e2"], message: "error" }]), compare: async () => { throw new Error("offline"); } });
  const stages = (await t.enrich("t", dashboard())).closed[0].deployments!;
  assert.equal(stages[0].reportedLive?.status, "included", "older history does not obscure the latest success");
  assert.equal(stages[1].reportedLive?.status, "unknown", "failed ancestry lookup is unknown");
  assert.equal(stages[2].reportedLive?.status, "unknown", "partial current data is unknown");
});

test("missing SHA, closed without merge, absent deployments, truncated history and comparison errors are unknown", async () => {
  const unmerged = { ...pr("p3"), state: "CLOSED" as const, mergedAt: null };
  const t = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("different", "SUCCESS")], true), connection([deployment("merge", "INACTIVE", [], true)])) }), compare: async () => { throw new Error("network"); } });
  const d = await t.enrich("t", dashboard([pr("p1"), pr("p2", null), unmerged]));
  assert.deepEqual(statuses(d), [["unknown", "unknown", "unknown"], ["unknown", "unknown", "unknown"], ["not-applicable", "not-applicable", "not-applicable"]]);
  assert.match(d.closed[1].deployments![0].description, /SHA/);
});

test("partial GraphQL errors preserve successes, do not claim absence and mark prior evidence stale", async () => {
  let run = 0;
  const t = createDeploymentTracker({ cacheTtlMs: 0, transport: async (...args) => {
    run++;
    if (run === 1) return transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) })(...args);
    return transport({ "Owner/Repo": repo(null as never, connection([deployment("other", "SUCCESS")]), connection([deployment("merge", "SUCCESS")])) }, [{ path: ["r0", "e1"], message: "error" }])(...args);
  }, compare: async () => false });
  await t.enrich("t", dashboard());
  const out = await t.enrich("t", dashboard());
  assert.deepEqual(statuses(out), [["deployed", "unknown", "deployed"]]);
  assert.match(out.closed[0].deployments![0].description, /previously observed.*incomplete/);
});

test("bounded comparisons rotate fairly and cache immutable SHA pairs", async () => {
  let calls = 0;
  const t = createDeploymentTracker({ maxCompareRequests: 1, transport: transport({ "Owner/Repo": repo(connection([deployment("release", "SUCCESS")])) }), compare: async () => { calls++; return true; } });
  const input = dashboard([pr("p1", "a"), pr("p2", "b"), pr("p3", "c")]);
  let output = await t.enrich("t", input);
  assert.deepEqual(output.closed.map((p) => p.deployments![0].status), ["deployed", "unknown", "unknown"]);
  for (let i = 0; i < 10; i++) output = await t.enrich("t", input);
  assert.deepEqual(output.closed.map((p) => p.deployments![0].status), ["deployed", "deployed", "deployed"]);
  assert.equal(calls, 3);
});

test("repository TTL and account/token isolation, plus lowercase mapping", async () => {
  let fetches = 0;
  let time = 0;
  const t = createDeploymentTracker({ now: () => time, cacheTtlMs: 100, environmentNames: { "owner/repo": { dev: "Development" } }, transport: async (...args) => {
    fetches++;
    assert.deepEqual(args[2].e0_0, ["Development"]);
    return transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) })(...args);
  } });
  await t.enrich("a", dashboard());
  await t.enrich("a", dashboard());
  assert.equal(fetches, 1);
  time = 101;
  await t.enrich("a", dashboard());
  await t.enrich("b", dashboard());
  await t.enrich("b", dashboard([pr()], "bob"));
  assert.equal(fetches, 4);
});

test("changing a confirmed environment mapping invalidates cached evidence", async () => {
  let environment = "dev";
  const requests: string[] = [];
  const tracker = createDeploymentTracker({
    environmentName: (_repo, stage, viewer) => { assert.equal(viewer, "alice"); return stage === "dev" ? environment : undefined; },
    transport: async (...args) => { requests.push(String(args[2].e0_0)); return transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) })(...args); },
  });
  await tracker.enrich("t", dashboard());
  environment = "development";
  tracker.invalidate();
  await tracker.enrich("t", dashboard());
  assert.deepEqual(requests, ["dev", "development"]);
});

test("mapping changes discard in-flight evidence rather than labeling it as the new environment", async () => {
  let environment = "old";
  let started!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const requested: string[] = [];
  const tracker = createDeploymentTracker({
    environmentName: (_repo, stage) => stage === "dev" ? environment : undefined,
    transport: async (...args) => {
      requested.push(String(args[2].e0_0));
      if (requested.length === 1) { started(); await blocked; }
      return transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) })(...args);
    },
  });
  const pending = tracker.enrich("t", dashboard());
  await entered;
  environment = "new";
  tracker.invalidate();
  release();
  await assert.rejects(pending, DeploymentMappingChanged);
  assert.equal((await tracker.enrich("t", dashboard())).closed[0].deployments![0].status, "deployed");
  assert.deepEqual(requested, ["old", "new"]);
});

test("persistent milestones survive restart, isolate viewers and mappings, preserve other accounts", async () => {
  let saved: DeploymentMilestone[] = [];
  const options = { loadMilestones: async () => saved, saveMilestones: async (rows: DeploymentMilestone[]) => { saved = structuredClone(rows); } };
  const first = createDeploymentTracker({ ...options, transport: transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) }) });
  await first.enrich("token", dashboard());
  assert.equal(saved.length, 1);
  assert.equal(saved[0].viewer, "alice");
  assert.equal(saved[0].prId, "p1");
  assert.equal(JSON.stringify(saved).includes("token"), false);
  const restarted = createDeploymentTracker({ ...options, transport: async () => { throw new Error("offline"); } });
  const alice = await restarted.enrich("other-token", dashboard());
  assert.equal(alice.closed[0].deployments![0].status, "deployed");
  assert.match(alice.closed[0].deployments![0].description, /incomplete/);
  assert.equal((await restarted.enrich("other-token", dashboard([pr()], "bob"))).closed[0].deployments![0].status, "unknown");
  const bobTracker = createDeploymentTracker({ ...options, transport: transport({ "Owner/Repo": repo(connection([deployment("merge", "SUCCESS")])) }) });
  await bobTracker.enrich("t", dashboard([pr()], "bob"));
  assert.deepEqual(saved.map((m) => m.viewer).sort(), ["alice", "bob"]);
  const remapped = createDeploymentTracker({ ...options, environmentNames: { "owner/repo": { dev: "another" } }, transport: async () => { throw new Error("offline"); } });
  assert.equal((await remapped.enrich("t", dashboard())).closed[0].deployments![0].status, "unknown");
});

test("a partial status history still allows a valid latest success, and failed saves retry", async () => {
  const node = { ...deployment("merge", "SUCCESS"), statuses: null };
  let saves = 0;
  let stored: DeploymentMilestone[] = [];
  const t = createDeploymentTracker({
    transport: transport({ "Owner/Repo": repo(connection([node])) }),
    saveMilestones: async (rows) => { if (++saves === 1) throw new Error("offline"); stored = rows; },
  });
  assert.equal((await t.enrich("t", dashboard())).closed[0].deployments![0].status, "deployed");
  await t.enrich("t", dashboard());
  assert.equal(saves, 2);
  assert.equal(stored.length, 1);
});

test("a deployment without any status history is unknown, not evidence of non-arrival", async () => {
  const tracker = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("merge", null)])) }) });
  assert.equal((await tracker.enrich("t", dashboard())).closed[0].deployments![0].status, "unknown");
});

test("elapsed-time budget defers slow comparisons instead of stalling the dashboard", async () => {
  let time = 0;
  let comparisons = 0;
  const tracker = createDeploymentTracker({
    now: () => time, maxEnrichMs: 100, maxCompareRequests: 40,
    transport: async (...args) => {
      assert.equal(args[3], 100);
      return transport({ "Owner/Repo": repo(connection([deployment("release", "SUCCESS")])) })(...args);
    },
    compare: async () => { comparisons++; time += 101; throw new Error("Slow request timed out"); },
  });
  const out = await tracker.enrich("t", dashboard([pr("p1", "a"), pr("p2", "b")]));
  assert.equal(comparisons, 1);
  assert.deepEqual(out.closed.map((item) => item.deployments![0].status), ["unknown", "unknown"]);
});

test("rate limits from GraphQL and REST propagate as GithubError", async () => {
  const limited = createDeploymentTracker({ transport: async () => ({ status: 429, headers: { "retry-after": "20" }, body: null }), now: () => 1000 });
  await assert.rejects(() => limited.enrich("t", dashboard()), (e: unknown) => e instanceof GithubError && e.code === "rate-limited" && e.retryAt === 21000);
  const rest = createDeploymentTracker({ transport: transport({ "Owner/Repo": repo(connection([deployment("other", "SUCCESS")])) }), fetch: async () => new Response(JSON.stringify({ message: "API rate limit exceeded" }), { status: 403 }) });
  await assert.rejects(() => rest.enrich("t", dashboard()), (e: unknown) => e instanceof GithubError && e.code === "rate-limited");
});

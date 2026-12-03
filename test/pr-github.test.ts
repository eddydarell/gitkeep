import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "../server/github/pr/classify.js";
import { buildDashboard, buildSearches, DASHBOARD_QUERY } from "../server/github/pr/client.js";
import { diffDashboards, pruneSeen } from "../server/github/pr/diff.js";
import { PrPoller } from "../server/github/pr/poller.js";
import { resolveToken } from "../server/github/pr/token.js";
import { demoDashboard } from "../server/github/pr/demo.js";

const base = {
  role: "authored" as const,
  isDraft: false,
  mergeable: "MERGEABLE" as const,
  mergeStateStatus: "CLEAN",
  reviewDecision: null,
  rollupState: "SUCCESS" as const,
  unresolvedThreadCount: 0,
};

const node = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  number: 1,
  title: "t",
  url: "u",
  isDraft: false,
  updatedAt: "2026-01-01T00:00:00Z",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: null,
  author: { login: "me" },
  repository: { nameWithOwner: "o/r" },
  comments: { totalCount: 0 },
  reviewThreads: { totalCount: 0, nodes: [] },
  reviewRequests: { nodes: [] },
  statusCheckRollup: { state: "SUCCESS" },
  state: "CLOSED",
  createdAt: "2025-12-01T00:00:00Z",
  closedAt: "2026-01-01T00:00:00Z",
  mergedAt: null,
  mergedBy: null,
  mergeCommit: null,
  baseRefName: "main",
  reviews: { nodes: [] },
  assignees: { nodes: [] },
  ...over,
});
const empty = { nodes: [] };
const data = (over: Record<string, unknown> = {}) => ({
  viewer: { login: "me" },
  authored: empty,
  review: empty,
  reviewed: empty,
  merged: empty,
  closed: { nodes: [], pageInfo: { hasNextPage: false } },
  closedReviewed: { nodes: [], pageInfo: { hasNextPage: false } },
  ...over,
});

test("classify flags", () => {
  assert.equal(classify({ ...base, mergeable: "CONFLICTING" }).conflict, true);
  assert.equal(classify({ ...base, mergeStateStatus: "DIRTY" }).conflict, true);
  assert.equal(classify({ ...base, mergeable: "UNKNOWN", lastKnownMergeable: "CONFLICTING" }).conflict, true);
  assert.equal(classify({ ...base, mergeable: "UNKNOWN" }).conflict, false);
  assert.equal(classify({ ...base, rollupState: "FAILURE" }).ciFailed, true);
  assert.equal(classify({ ...base, reviewDecision: "CHANGES_REQUESTED" }).changesRequested, true);
  const ok = classify({ ...base, reviewDecision: "APPROVED" });
  assert.equal(ok.approved && ok.readyToMerge, true);
  assert.equal(classify({ ...base, reviewDecision: "APPROVED", rollupState: "PENDING" }).readyToMerge, false);
  assert.equal(classify({ ...base, unresolvedThreadCount: 2 }).unresolvedThreads, true);
  assert.equal(classify({ ...base, role: "review-requested" }).needsMyReview, true);
  assert.equal(classify({ ...base, role: "review-requested", isDraft: true }).needsMyReview, false);
  assert.equal(classify({ ...base, role: "merged", mergeable: "CONFLICTING" }).conflict, false);
});

test("buildDashboard carries mergeable and partial lists", () => {
  const first = buildDashboard(data({ authored: { nodes: [node("a", { mergeable: "CONFLICTING" })] } }), null).dashboard;
  assert.equal(first.conflicts.length, 1);
  const second = buildDashboard(data({ authored: { nodes: [node("a", { mergeable: "UNKNOWN" })] } }), first);
  assert.equal(second.dashboard.conflicts.length, 1);
  const partial = buildDashboard({ viewer: { login: "me" }, authored: null, review: empty, reviewed: empty, merged: empty }, first);
  assert.equal(partial.partial, true);
  assert.equal(partial.dashboard.mine.length, 1);
  const nestedRollup = buildDashboard(data({ authored: { nodes: [node("checks", {
    latestCommit: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
  })] } }), null).dashboard.mine[0];
  assert.equal(nestedRollup.rollupState, "FAILURE");
  assert.equal(nestedRollup.flags.ciFailed, true);
  assert.match(buildSearches(["acme"], Date.UTC(2026, 0, 15)).merged, /org:acme.*merged:>=2026-01-01|merged:>=2026-01-01.*org:acme/);
});

test("closed searches are org-scoped, bounded to 30 days, and use valid commit rollup fields", () => {
  const searches = buildSearches(["acme", "other"], Date.UTC(2026, 0, 15));
  assert.match(searches.closed, /is:pr is:closed involves:@me closed:>=2025-12-16 sort:updated-desc/);
  assert.match(searches.closed, /org:acme/);
  assert.match(searches.closed, /org:other/);
  assert.match(searches.closedReviewed, /is:pr is:closed reviewed-by:@me closed:>=2025-12-16 sort:updated-desc/);
  assert.match(searches.closedReviewed, /org:acme/);
  assert.match(DASHBOARD_QUERY, /closedReviewed: search\(type: ISSUE, query: \$closedReviewed, first: 50\)/);
  assert.match(DASHBOARD_QUERY, /pageInfo \{ hasNextPage \}/);
  assert.match(DASHBOARD_QUERY, /latestCommit: commits\(last: 1\) \{ nodes \{ commit \{ statusCheckRollup \{ state \} \} \} \}/);
  assert.doesNotMatch(DASHBOARD_QUERY, /\n\s+statusCheckRollup \{ state \}/);
});

test("closed lifecycle fields and viewer involvement normalize safely", () => {
  const closed = node("c", {
    author: { login: "alice" },
    state: "CLOSED",
    createdAt: "2025-12-01T00:00:00Z",
    closedAt: "2026-01-02T00:00:00Z",
    mergedAt: null,
    mergedBy: null,
    mergeCommit: null,
    baseRefName: "release",
    reviews: { nodes: [{ author: { login: "me" }, state: "APPROVED" }] },
    assignees: { nodes: [{ login: "bob" }] },
    mergeable: "CONFLICTING",
    mergeStateStatus: "DIRTY",
    reviewDecision: "CHANGES_REQUESTED",
    statusCheckRollup: { state: "FAILURE" },
  });
  const merged = node("m", {
    author: { login: "alice" },
    state: "MERGED",
    mergedAt: "2026-01-03T00:00:00Z",
    mergedBy: { login: "me" },
    mergeCommit: { oid: "abc123" },
    reviews: { nodes: [] },
    assignees: { nodes: [{ login: "me" }] },
  });
  const dashboard = buildDashboard(data({ closed: { nodes: [closed, merged], pageInfo: { hasNextPage: false } } }), null).dashboard;
  const [unmerged, mergedItem] = dashboard.closed;
  assert.equal(dashboard.closedWindowDays, 30);
  assert.equal(unmerged.state, "CLOSED");
  assert.equal(unmerged.createdAt, closed.createdAt);
  assert.equal(unmerged.closedAt, closed.closedAt);
  assert.equal(unmerged.mergedBy, null);
  assert.equal(unmerged.mergeCommitOid, null);
  assert.equal(unmerged.baseRefName, "release");
  assert.deepEqual(unmerged.involvement, ["reviewer"]);
  assert.deepEqual(unmerged.deployments?.map((d) => d.status), ["not-applicable", "not-applicable", "not-applicable"]);
  assert.deepEqual(unmerged.flags, {
    conflict: false,
    ciFailed: false,
    changesRequested: false,
    approved: false,
    readyToMerge: false,
    unresolvedThreads: false,
    needsMyReview: false,
  });
  assert.equal(mergedItem.state, "MERGED");
  assert.equal(mergedItem.mergeCommitOid, "abc123");
  assert.deepEqual(mergedItem.involvement, ["assignee"]);
  assert.deepEqual(mergedItem.deployments?.map((d) => d.status), ["unknown", "unknown", "unknown"]);
  assert.ok(mergedItem.deployments?.every((d) => d.description === "Deployment evidence not loaded"));
  assert.deepEqual(buildDashboard(data({ closed: { nodes: [node("author", { author: { login: "me" } })], pageInfo: { hasNextPage: false } } }), null).dashboard.closed[0].involvement, ["author"]);
  assert.deepEqual(buildDashboard(data({ closed: { nodes: [node("participant", { author: { login: "alice" } })], pageInfo: { hasNextPage: false } } }), null).dashboard.closed[0].involvement, ["participant"]);
});

test("closed searches dedupe and mark any truncated source or combined overflow", () => {
  const duplicate = node("duplicate", { updatedAt: "2026-01-03T00:00:00Z" });
  const other = node("other", { updatedAt: "2026-01-02T00:00:00Z" });
  const deduped = buildDashboard(data({
    closed: { nodes: [duplicate, other], pageInfo: { hasNextPage: false } },
    closedReviewed: { nodes: [node("duplicate", { title: "review duplicate" })], pageInfo: { hasNextPage: false } },
  }), null).dashboard;
  assert.deepEqual(deduped.closed.map((pr) => pr.id), ["duplicate", "other"]);
  assert.equal(deduped.closed[0].title, "t");
  assert.equal(deduped.closedTruncated, false);

  const overflow = Array.from({ length: 51 }, (_, i) => node(`pr-${i}`, { updatedAt: `2026-01-${String(31 - (i % 28)).padStart(2, "0")}T00:00:00Z` }));
  const truncated = buildDashboard(data({
    closed: { nodes: overflow, pageInfo: { hasNextPage: false } },
    closedReviewed: { nodes: [], pageInfo: { hasNextPage: false } },
  }), null).dashboard;
  assert.equal(truncated.closed.length, 50);
  assert.equal(truncated.closedTruncated, true);

  const pageTruncated = buildDashboard(data({ closed: { nodes: [duplicate], pageInfo: { hasNextPage: true } } }), null).dashboard;
  assert.equal(pageTruncated.closedTruncated, true);
});

test("partial closed searches retain prior entries only for the same viewer", () => {
  const previous = buildDashboard(data({ closed: { nodes: [node("old")], pageInfo: { hasNextPage: false } } }), null).dashboard;
  const partial = buildDashboard(data({
    closed: { nodes: [node("new")], pageInfo: { hasNextPage: false } },
    closedReviewed: null,
  }), previous);
  assert.equal(partial.partial, true);
  assert.deepEqual(new Set(partial.dashboard.closed.map((pr) => pr.id)), new Set(["new", "old"]));

  const nestedFailure = buildDashboard(data({
    closed: { nodes: [{ id: "incomplete", title: "partial" }], pageInfo: { hasNextPage: false } },
    closedReviewed: { nodes: [], pageInfo: { hasNextPage: false } },
  }), previous);
  assert.equal(nestedFailure.partial, true);
  assert.ok(nestedFailure.dashboard.closed.some((pr) => pr.id === "old"));

  const otherAccount = buildDashboard(data({
    viewer: { login: "bob" },
    authored: null,
    closed: null,
    closedReviewed: null,
  }), previous);
  assert.equal(otherAccount.dashboard.viewer?.login, "bob");
  assert.equal(otherAccount.dashboard.mine.length, 0);
  assert.equal(otherAccount.dashboard.closed.length, 0);
});

test("closed review search proves reviewer involvement beyond the bounded review history", () => {
  const pr = node("old-review", { author: { login: "alice" }, reviews: { nodes: [] } });
  const dashboard = buildDashboard(data({
    closed: { nodes: [pr], pageInfo: { hasNextPage: false } },
    closedReviewed: { nodes: [pr], pageInfo: { hasNextPage: false } },
  }), null).dashboard;
  assert.equal(dashboard.closed.length, 1);
  assert.deepEqual(dashboard.closed[0].involvement, ["reviewer"]);
});

test("partial closed nodes preserve previously loaded lifecycle fields", () => {
  const pr = node("same", { state: "MERGED", mergeCommit: { oid: "merge-sha" }, mergedAt: "2026-01-03T00:00:00Z" });
  const first = buildDashboard(data({ closed: { nodes: [pr], pageInfo: { hasNextPage: false } } }), null).dashboard;
  const partial = buildDashboard(data({ closed: { nodes: [{ id: "same", title: "partial" }], pageInfo: { hasNextPage: false } } }), first);
  assert.equal(partial.partial, true);
  assert.equal(partial.dashboard.closed[0].mergeCommitOid, "merge-sha");
  assert.equal(partial.dashboard.closed[0].state, "MERGED");
  const nestedError = buildDashboard(data({ closed: { nodes: [{ ...pr, mergeCommit: null }], pageInfo: { hasNextPage: false } } }), first, undefined, [{ path: ["closed", "nodes", 0, "mergeCommit"], message: "unavailable" }]);
  assert.equal(nestedError.partial, true);
  assert.equal(nestedError.dashboard.closed[0].mergeCommitOid, "merge-sha");
});

test("diff announces only new transitions", () => {
  const d0 = buildDashboard(data({ authored: { nodes: [node("a")] } }), null).dashboard;
  const d1 = buildDashboard(
    data({
      authored: { nodes: [node("a", { mergeable: "CONFLICTING", statusCheckRollup: { state: "FAILURE" } })] },
      review: { nodes: [node("r", { author: { login: "mira" }, timelineItems: { nodes: [{ createdAt: "t1", actor: { login: "mira" } }] } })] },
      merged: { nodes: [node("m")] },
    }),
    d0,
  ).dashboard;
  const seen = new Set<string>();
  const a1 = diffDashboards(d0, d1, seen);
  assert.deepEqual(a1.map((a) => a.kind).sort(), ["ci-failed", "conflict", "new-pr-merged", "review-requested"]);
  assert.ok(a1.every((a) => a.text.length <= 70));
  assert.equal(a1[a1.length - 1].attention, false);
  a1.forEach((a) => seen.add(a.id));
  assert.equal(diffDashboards(d1, d1, seen).length, 0);
  // restart: no prev, seen persisted
  assert.equal(diffDashboards(null, d1, seen).length, 0);
  // condition clears, then returns: announces again
  const d2 = buildDashboard(data({ authored: { nodes: [node("a")] } }), d1).dashboard;
  pruneSeen(d2, seen);
  assert.equal(seen.has("conflict:a"), false);
  assert.ok(diffDashboards(d2, d1, seen).some((a) => a.kind === "conflict"));
});

test("diff announces new comments by version", () => {
  const thread = (n: number) => ({
    totalCount: 1,
    nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: "mira" }, bodyText: "x", url: `u${n}`, path: "f" }] } }],
  });
  const d0 = buildDashboard(data({ authored: { nodes: [node("a", { reviewThreads: thread(1), comments: { totalCount: 1 } })] } }), null).dashboard;
  const d1 = buildDashboard(data({ authored: { nodes: [node("a", { reviewThreads: thread(2), comments: { totalCount: 2 } })] } }), d0).dashboard;
  const out = diffDashboards(d0, d1, new Set());
  assert.equal(out.filter((a) => a.kind === "comment").length, 1);
  assert.match(out[0].text, /mira commented/);
});

test("token resolution", async () => {
  const never = async () => {
    throw new Error("no gh");
  };
  assert.deepEqual(await resolveToken({ GITHUB_TOKEN: " abc " }, never), { token: "abc", source: "GITHUB_TOKEN" });
  const calls: { args: string[]; env: Record<string, string | undefined> }[] = [];
  const gh = async (args: string[], env: Record<string, string | undefined>) => {
    calls.push({ args, env });
    return "tok\n".trim();
  };
  const r = await resolveToken({ GH_TOKEN: "x", GITKEEP_GH_ACCOUNT: "bob" }, gh);
  assert.equal("token" in r && r.token, "tok");
  assert.deepEqual(calls[0].args.slice(-2), ["--user", "bob"]);
  assert.equal(calls[0].env.GH_TOKEN, undefined);
  await resolveToken({}, gh);
  assert.ok(!calls[1].args.includes("--user"));
  const bad = await resolveToken({}, never);
  assert.ok("error" in bad && bad.error === "no-token");
  const missing = await resolveToken({}, async () => {
    throw Object.assign(new Error("x"), { code: "ENOENT" });
  });
  assert.ok("error" in missing && missing.error === "gh-missing");
});

test("poller: fresh start is quiet, no-auth reports error, rate limit pauses", async () => {
  let saved: string[] = [];
  const payload = data({
    authored: { nodes: [node("a", { mergeable: "CONFLICTING" })] },
    review: { nodes: [node("r")] },
  });
  const poller = new PrPoller({
    saveSeen: (k) => void (saved = k),
    loadSeen: () => [],
    resolveToken: async () => ({ token: "t", source: "x" }),
    transport: async () => ({ status: 200, headers: {}, body: { data: payload } }),
  });
  const announced: unknown[][] = [];
  poller.on("announce", (a) => announced.push(a));
  const d = await poller.refresh();
  assert.equal(d.needsAttention.length, 2);
  assert.equal(announced.length, 1);
  assert.equal(announced[0].length, 1);
  assert.ok(saved.length >= 2);
  await poller.refresh();
  assert.equal(announced.length, 1);

  const noAuth = new PrPoller({ resolveToken: async () => ({ error: "no-token", message: "x" }) });
  const e = await noAuth.refresh();
  assert.equal(e.error?.code, "no-auth");
  assert.equal(e.error?.hint, "gh auth login");

  let n = 0;
  const limited = new PrPoller({
    resolveToken: async () => ({ token: "t", source: "x" }),
    transport: async () => (n++, { status: 403, headers: { "retry-after": "120" }, body: { errors: [{ message: "secondary rate limit" }] } }),
  });
  assert.equal((await limited.refresh()).error?.code, "rate-limited");
  await limited.refresh();
  assert.equal(n, 1);
});

test("demo dashboard is consistent", () => {
  const d = demoDashboard();
  assert.ok(d.needsAttention.length >= 4);
});

import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "../server/github/pr/classify.js";
import { buildDashboard, buildSearches } from "../server/github/pr/client.js";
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
  ...over,
});
const empty = { nodes: [] };
const data = (over: Record<string, unknown> = {}) => ({
  viewer: { login: "me" },
  authored: empty,
  review: empty,
  reviewed: empty,
  merged: empty,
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
  assert.match(buildSearches(["acme"], Date.UTC(2026, 0, 15)).merged, /org:acme.*merged:>=2026-01-01|merged:>=2026-01-01.*org:acme/);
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

import assert from "node:assert/strict";
import test from "node:test";
import { acknowledgePrActivity, observePrActivity, rebaselineDeploymentMapping, rebaselineRepositoryScope, trackedPrs, type PrActivityData } from "../server/github/pr/activity.js";
import { emptyDashboard, type PrDashboard, type PrItem } from "../server/github/pr/model.js";

const date = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
const flags = { conflict: false, ciFailed: false, changesRequested: false, approved: false, readyToMerge: false, unresolvedThreads: false, needsMyReview: false };
function pr(over: Partial<PrItem> = {}): PrItem {
  return { id: "p1", number: 1, repo: "owner/repo", title: "private title", url: "", author: "alice", role: "authored", isDraft: false,
    updatedAt: date(0), mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null, rollupState: "SUCCESS", commentCount: 0,
    threadCount: 0, unresolvedThreadCount: 0, latestThread: null, reviews: [], reviewRequests: [], requestedBy: null, mergedAt: null,
    flags: { ...flags }, activityEvents: [], ...over };
}
function dashboard(items: PrItem[], second: number): PrDashboard {
  return { ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(second), mine: items };
}

test("first observation is a quiet baseline and seen marks reopen only for relevant external changes", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  const first = dashboard([pr()], 1);
  assert.deepEqual(observePrActivity(data, marks, first), []);
  assert.equal(marks["owner/repo#1"], "baseline");
  assert.equal(first.mine[0].activityRevision, 0);
  const self = dashboard([pr({ activityEvents: [{ id: "own", updatedAt: date(2), author: "ALICE", mentionsViewer: false }] })], 3);
  assert.deepEqual(observePrActivity(data, marks, self), []);
  assert.equal(marks["owner/repo#1"], "baseline");
  const other = dashboard([pr({ activityEvents: [{ id: "own", updatedAt: date(2), author: "alice", mentionsViewer: false }, { id: "other", updatedAt: date(4), author: "bob", mentionsViewer: false }] })], 5);
  const announcements = observePrActivity(data, marks, other);
  assert.equal(announcements.length, 1);
  assert.equal(other.mine[0].activityRevision, 1);
  assert.deepEqual(other.mine[0].activitySummary, ["comment"]);
  assert.equal(marks["owner/repo#1"], undefined);
  assert.equal(acknowledgePrActivity(data, "alice", "owner/repo#1", 0), false, "stale displayed revisions cannot acknowledge a new update");
  assert.deepEqual(data.accounts.alice.items["owner/repo#1"].pending.map((event) => event.kind), ["comment"]);
  assert.equal(acknowledgePrActivity(data, "alice", "owner/repo#1", 1), true);
  assert.deepEqual(data.accounts.alice.items["owner/repo#1"].pending, []);
  assert.doesNotMatch(JSON.stringify(data), /private title|bob|\"own\"|\"other\"/);
});

test("own PR timeline changes only reopen for other actors and collect all comment updates", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  observePrActivity(data, marks, dashboard([pr()], 1));
  const events: NonNullable<PrItem["activityEvents"]> = [
    { id: "self-label", updatedAt: date(2), author: "alice", mentionsViewer: false, kind: "change", label: "labels" },
    { id: "other-label", updatedAt: date(3), author: "bob", mentionsViewer: false, kind: "change", label: "labels" },
    { id: "comment1", updatedAt: date(4), author: "bob", mentionsViewer: false },
    { id: "comment2", updatedAt: date(5), author: "carol", mentionsViewer: false },
  ];
  const current = dashboard([pr({ activityEvents: events })], 6);
  assert.equal(observePrActivity(data, marks, current).length, 1);
  assert.deepEqual(current.mine[0].activitySummary, ["labels", "comment", "comment"]);
  assert.equal(current.mine[0].activityRevision, 3);
});

test("CI failure creates an update, while recovery and a repeated poll do not", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  observePrActivity(data, marks, dashboard([pr()], 1));
  const fail = dashboard([pr({ rollupState: "FAILURE", flags: { ...flags, ciFailed: true } })], 2);
  assert.equal(observePrActivity(data, marks, fail)[0].kind, "ci-failed");
  marks["owner/repo#1"] = date(3);
  data.accounts.alice.items["owner/repo#1"].pending = [];
  assert.deepEqual(observePrActivity(data, marks, dashboard([pr()], 4)), []);
  assert.equal(marks["owner/repo#1"], date(3));
  assert.equal(observePrActivity(data, marks, dashboard([pr({ rollupState: "FAILURE", flags: { ...flags, ciFailed: true } })], 5)).length, 1);
});

test("re-including a repository baselines excluded history without clearing older unread updates", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  const item = (events: NonNullable<PrItem["activityEvents"]> = []) => pr({ repo: "owner/other", activityEvents: events });
  observePrActivity(data, marks, dashboard([item()], 1));
  const old = { id: "old", author: "bob", mentionsViewer: false, updatedAt: date(2) };
  observePrActivity(data, marks, dashboard([item([old])], 3));
  assert.equal(marks["owner/other#1"], undefined);
  rebaselineRepositoryScope(data, "alice", ["owner/repo"], null, date(5));
  const excluded = { id: "excluded", author: "bob", mentionsViewer: false, updatedAt: date(4) };
  const returned = dashboard([item([old, excluded])], 6);
  assert.deepEqual(observePrActivity(data, marks, returned), []);
  assert.equal(returned.mine[0].activityRevision, 1);
  assert.equal(marks["owner/other#1"], undefined, "the original unseen change stays unseen");
  const fresh = { id: "fresh", author: "bob", mentionsViewer: false, updatedAt: date(7) };
  assert.equal(observePrActivity(data, marks, dashboard([item([old, excluded, fresh])], 8)).length, 1);
});

test("merged PRs remain tracked until production and for a 30-day rollback window", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  observePrActivity(data, marks, dashboard([pr()], 1));
  const stage = (status: "pending" | "deployed", live: "included" | "not-included" | "unknown") => ({ environment: "prd" as const, status, description: "", url: null, updatedAt: date(4), reportedLive: { status: live, url: null, updatedAt: date(4), version: "sha" } });
  const closed = (deployment: ReturnType<typeof stage>) => ({ ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(5), closed: [pr({ role: "closed", state: "MERGED", mergedAt: date(2), mergeCommitOid: "sha", deployments: [deployment] })] });
  observePrActivity(data, marks, closed(stage("pending", "unknown")));
  assert.equal(trackedPrs(data, "alice", Date.parse(date(5)) + 365 * 86400_000).length, 1, "unreached production remains tracked");
  assert.equal(observePrActivity(data, marks, closed(stage("deployed", "included")))[0].kind, "deployment-reached");
  const rollback = closed(stage("deployed", "not-included"));
  rollback.fetchedAt = date(6);
  assert.equal(observePrActivity(data, marks, rollback)[0].kind, "deployment-rollback");
  assert.equal(trackedPrs(data, "alice", Date.parse(date(4)) + 30 * 86400_000).length, 1);
  assert.equal(trackedPrs(data, "alice", Date.parse(date(4)) + 30 * 86400_000 + 1).length, 0);
});

test("changing the production environment does not invent a rollback", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  const stage = (live: "included" | "not-included") => ({ environment: "prd" as const, status: "deployed" as const, description: "", url: null, updatedAt: date(2), reportedLive: { status: live, url: null, updatedAt: date(2), version: "sha" } });
  const closed = (live: "included" | "not-included", at: number) => ({ ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(at), closed: [pr({ role: "closed", state: "MERGED", mergedAt: date(1), mergeCommitOid: "sha", deployments: [stage(live)] })] });
  observePrActivity(data, marks, closed("included", 3));
  assert.ok(data.accounts.alice.items["owner/repo#1"].tracking?.productionAt);
  rebaselineDeploymentMapping(data, "alice", "owner/repo", ["prd"]);
  assert.equal(data.accounts.alice.items["owner/repo#1"].tracking?.productionAt, undefined);
  assert.deepEqual(observePrActivity(data, marks, closed("not-included", 4)), []);
});

test("other PRs only surface new mentions, and review requests remain actionable", () => {
  const data: PrActivityData = { accounts: {} };
  const marks: Record<string, string> = {};
  const other = pr({ author: "bob", role: "reviewed", activityEvents: [] });
  observePrActivity(data, marks, { ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(1), mentioned: [other] });
  const noMention = pr({ author: "bob", role: "reviewed", activityEvents: [{ id: "c1", author: "bob", mentionsViewer: false, updatedAt: date(2) }] });
  assert.deepEqual(observePrActivity(data, marks, { ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(3), mentioned: [noMention] }), []);
  const mention = pr({ author: "bob", role: "reviewed", activityEvents: [{ id: "c2", author: "bob", mentionsViewer: true, updatedAt: date(4) }] });
  assert.equal(observePrActivity(data, marks, { ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(5), mentioned: [mention] }).length, 1);
  const requested = pr({ id: "p2", number: 2, author: "bob", role: "review-requested", requestedBy: { login: "bob", at: date(6) }, flags: { ...flags, needsMyReview: true } });
  assert.equal(observePrActivity(data, marks, { ...emptyDashboard(), viewer: { login: "alice" }, fetchedAt: date(7), reviewRequests: [requested] })[0].kind, "review-requested");
});

import assert from "node:assert/strict";
import test from "node:test";
import { GithubError } from "../server/github/pr/client.js";
import { PrPoller } from "../server/github/pr/poller.js";
import type { PrDashboard } from "../server/github/pr/model.js";

const empty = { nodes: [], pageInfo: { hasNextPage: false } };
const payload = {
  viewer: { login: "me" }, authored: empty, review: empty, reviewed: empty, merged: empty,
  closed: { nodes: [{ id: "closed-1", number: 42, title: "Ship it", url: "https://github.com/o/r/pull/42", state: "MERGED", mergedAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z", mergeCommit: { oid: "a".repeat(40) }, repository: { nameWithOwner: "o/r" } }], pageInfo: { hasNextPage: false } },
  closedReviewed: empty,
};

test("poller publishes enriched closed PRs through the existing dashboard events", async () => {
  let calls = 0;
  const poller = new PrPoller({
    resolveToken: async () => ({ token: "token", source: "test" }),
    transport: async () => ({ status: 200, headers: {}, body: { data: payload } }),
    deploymentTracker: { enrich: async (token, dashboard) => {
      calls++;
      assert.equal(token, "token");
      assert.equal(dashboard.closed[0].number, 42);
      return { ...dashboard, closed: dashboard.closed.map((pr) => ({ ...pr, deployments: [{ environment: "dev", status: "deployed", description: "Reached dev", updatedAt: "2026-12-01T11:00:00Z", url: "https://github.com/o/r/deployments/1" }] })) };
    } },
  });
  const events: PrDashboard[] = [];
  poller.on("dashboard", (dashboard) => events.push(dashboard));
  const [first, concurrent] = await Promise.all([poller.refresh(), poller.refresh()]);
  assert.equal(first, concurrent);
  assert.equal(calls, 1);
  assert.equal(events[0].closed[0].deployments?.[0].status, "deployed");
  assert.equal(poller.latest, first);
});

test("deployment rate limits preserve the last dashboard and pause the whole poller", async () => {
  let calls = 0;
  let now = Date.UTC(2026, 11, 3);
  const poller = new PrPoller({
    now: () => now,
    resolveToken: async () => ({ token: "token", source: "test" }),
    transport: async () => ({ status: 200, headers: {}, body: { data: payload } }),
    deploymentTracker: { enrich: async (_token, dashboard) => {
      if (++calls > 1) throw new GithubError("rate-limited", "GitHub rate limit reached", now + 60_000);
      return dashboard;
    } },
  });
  const first = await poller.refresh();
  const limited = await poller.refresh();
  assert.equal(limited.closed, first.closed);
  assert.equal(limited.error?.code, "rate-limited");
  await poller.refresh();
  assert.equal(calls, 2);
  now += 60_001;
  await poller.refresh();
  assert.equal(calls, 3);
});

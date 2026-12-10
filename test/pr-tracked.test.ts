import assert from "node:assert/strict";
import test from "node:test";
import { fetchTrackedClosed } from "../server/github/pr/tracked.js";
import { GithubError, type Transport } from "../server/github/pr/client.js";

const tracked = [{ repo: "owner/repo", number: 42, mergeSha: "abc", mergedAt: "2026-01-01T00:00:00Z" }];
const node = { id: "p42", number: 42, title: "Only in memory", url: "https://github.com/owner/repo/pull/42", author: { login: "alice" },
  repository: { nameWithOwner: "owner/repo" }, state: "MERGED", createdAt: "2026-01-01T00:00:00Z", closedAt: "2026-01-02T00:00:00Z",
  mergedAt: "2026-01-02T00:00:00Z", mergedBy: { login: "bob" }, mergeCommit: { oid: "abc" }, baseRefName: "main", updatedAt: "2026-01-02T00:00:00Z",
  reviews: { nodes: [] }, assignees: { nodes: [] } };

test("retained PRs are read by validated repo and number without embedding names into the query", async () => {
  const transport: Transport = async (_token, query, variables) => {
    assert.match(query, /query RetainedPullRequests/);
    assert.doesNotMatch(query, /owner\/repo/);
    assert.equal(variables.o0, "owner");
    assert.equal(variables.p0, 42);
    return { status: 200, headers: {}, body: { data: { r0: { pullRequest: node } } } };
  };
  const result = await fetchTrackedClosed("token", tracked, { transport, viewer: "alice" });
  assert.equal(result.incomplete, false);
  assert.equal(result.items[0].number, 42);
  assert.deepEqual(result.items[0].involvement, ["author"]);
});

test("retained PR reads report incomplete data, reject invalid identifiers and propagate rate limits", async () => {
  let calls = 0;
  const invalid = await fetchTrackedClosed("token", [{ ...tracked[0], repo: "owner/repo/extra" }], { transport: async () => { calls++; throw new Error("must not run"); } });
  assert.equal(invalid.incomplete, true);
  assert.equal(calls, 0);
  const partial = await fetchTrackedClosed("token", tracked, { transport: async () => ({ status: 200, headers: {}, body: { data: { r0: null }, errors: [{ path: ["r0"] }] } }) });
  assert.equal(partial.incomplete, true);
  assert.deepEqual(partial.items, []);
  await assert.rejects(fetchTrackedClosed("token", tracked, { transport: async () => ({ status: 429, headers: {}, body: null }) }), (error: unknown) => error instanceof GithubError && error.code === "rate-limited");
});

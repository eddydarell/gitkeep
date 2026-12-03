import assert from "node:assert/strict";
import { test } from "node:test";
import { GRAVE_TTL_MS, chooseSlot, isExpired, legacyRecords, msLeft, parseGraveRecords, pruneGraves, recordFromAgent, type GraveRecord } from "../src/scene/world/graveRecords.js";
import { toPrDetail } from "../server/github/pr/detail.js";
import type { Agent } from "../src/types.js";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-03-02T09:00:00Z");
const agent = (overrides: Partial<Agent> = {}): Agent => ({
  id: "a1", name: "Orion", role: "Build", state: "working", sessionId: "ses_1", kind: "agent", color: "#fff", villageId: "v1", branch: "main",
  toolName: "bash", activity: "shell", model: { providerID: "anthropic", id: "sonnet" }, tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 1, cacheWrite: 0 },
  reportedCostUsd: 0.5, ...overrides,
});
const record = (slot: number, failedAt: number): GraveRecord => ({ id: `g${slot}`, villageId: "v1", slot, failedAt, agentName: "x", role: "", sessionId: "s" });

test("a grave record keeps neutral facts about the failed run", () => {
  const made = recordFromAgent(agent(), 3, T0, 1);
  assert.equal(made.slot, 3);
  assert.equal(made.model, "anthropic/sonnet");
  assert.equal(made.toolName, "bash");
  assert.equal(made.costUsd, 0.5);
  assert.equal(made.costKind, "reported");
  assert.equal(made.villageId, "v1");
  assert.equal(recordFromAgent(agent({ reportedCostUsd: undefined, estimatedCostUsd: 0.2 }), 0, T0, 2).costKind, "estimated");
  assert.equal("prompt" in made, false);
});

test("stones vanish after 24 hours", () => {
  const stone = record(0, T0);
  assert.equal(isExpired(stone, T0 + GRAVE_TTL_MS - 1), false);
  assert.equal(isExpired(stone, T0 + GRAVE_TTL_MS), true);
  assert.equal(msLeft(stone, T0 + 20 * HOUR), 4 * HOUR);
  assert.equal(msLeft(stone, T0 + 30 * HOUR), 0);
  const kept = pruneGraves([record(0, T0), record(1, T0 + 10 * HOUR), record(2, T0 + 23 * HOUR)], T0 + 25 * HOUR);
  assert.deepEqual(kept.map((item) => item.slot), [1, 2]);
});

test("a new stone takes a free slot, or replaces the oldest when all are taken", () => {
  assert.deepEqual(chooseSlot([record(0, T0), record(2, T0)], 4), { slot: 1 });
  const full = [record(0, T0 + 3 * HOUR), record(1, T0), record(2, T0 + HOUR)];
  const choice = chooseSlot(full, 3);
  assert.equal(choice.slot, 1);
  assert.equal(choice.evict?.id, "g1");
});

test("stored records parse tolerantly and old counts become day-long stones", () => {
  const parsed = parseGraveRecords(JSON.stringify({ v1: [record(0, T0), { nonsense: true }, { id: "x", slot: 1, failedAt: "no" }], v2: "bad" }));
  assert.equal(parsed.v1.length, 1);
  assert.equal(parsed.v2, undefined);
  assert.deepEqual(parseGraveRecords("not json"), {});
  const legacy = legacyRecords("v1", 20, T0, 8);
  assert.equal(legacy.length, 8);
  assert.ok(legacy.every((item) => item.legacy && item.failedAt === T0));
});

test("a pull request detail is normalised and trimmed", () => {
  const detail = toPrDetail("o/r", 7, {
    title: "Add cache", url: "https://github.com/o/r/pull/7", state: "OPEN", body: "x".repeat(9000), createdAt: "2026-03-01", updatedAt: "2026-03-02",
    additions: 10, deletions: 2, changedFiles: 80, baseRefName: "main", headRefName: "feat", author: { login: "me" }, labels: { nodes: [{ name: "bug" }] }, commits: { totalCount: 3 },
    files: { totalCount: 80, nodes: [{ path: "a.ts", additions: 5, deletions: 1, changeType: "MODIFIED" }] },
    reviews: { nodes: [{ author: { login: "bob" }, state: "APPROVED", submittedAt: "2026-03-02", bodyText: "lgtm" }, { author: null, state: "COMMENTED" }] },
    comments: { nodes: [{ author: null, createdAt: "2026-03-02", bodyText: "hi", url: "u" }] },
    statusCheckRollup: { contexts: { nodes: [
      { __typename: "CheckRun", name: "build", conclusion: "SUCCESS", status: "COMPLETED", detailsUrl: "d" },
      { __typename: "CheckRun", name: "lint", conclusion: null, status: "IN_PROGRESS" },
      { __typename: "StatusContext", context: "ci/x", state: "FAILURE", targetUrl: null },
    ] } },
  });
  assert.equal(detail.body.length, 6000);
  assert.equal(detail.filesTruncated, true);
  assert.deepEqual(detail.checks.map((check) => check.state), ["success", "pending", "failure"]);
  assert.equal(detail.reviews.length, 1);
  assert.equal(detail.comments[0].author, null);
  assert.deepEqual(detail.labels, ["bug"]);
});

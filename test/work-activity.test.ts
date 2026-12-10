import assert from "node:assert/strict";
import test from "node:test";
import { observeWorkSignal } from "../server/mcp/work-activity.js";
import type { Signal } from "../src/signalTypes.js";

function signal(revision: number, overrides: Partial<NonNullable<Signal["watch"]>> = {}): Signal {
  return { key: "azure-devops:org/project#1", source: "azure-devops", connectorId: "ado", kind: "task", severity: "next", title: "private ticket", reason: "Tracked", updatedAt: "2026-01-01T00:00:02.000Z", revision: String(revision),
    watch: { sourceRevision: revision, state: "Active", assignee: "hash1", comments: 0, changedBySelf: false, ...overrides } };
}

test("work revisions ignore self and irrelevant changes, and summarize verified external changes", () => {
  const first = observeWorkSignal(signal(1), undefined, false, undefined);
  assert.equal(first.signal.revision, "work:0");
  const self = observeWorkSignal(signal(2, { state: "Done", changedBySelf: true }), first.observation, true, 0);
  assert.deepEqual(self.updates, []);
  assert.equal(self.signal.revision, "work:0");
  const irrelevant = observeWorkSignal(signal(3, { state: "Done" }), self.observation, true, 0);
  assert.deepEqual(irrelevant.updates, []);
  const external = observeWorkSignal(signal(4, { state: "Active", assignee: "hash2", comments: 2 }), irrelevant.observation, true, 0);
  assert.deepEqual(external.updates, ["status", "assignee", "comment"]);
  assert.equal(external.signal.revision, "work:1");
  assert.deepEqual(external.signal.updateSummary, ["status", "assignee", "comment"]);
  assert.doesNotMatch(JSON.stringify(external.observation), /private ticket/);
});

test("verified history replays multiple revisions without announcing the user's own changes", () => {
  const first = observeWorkSignal(signal(1), undefined, false, undefined);
  const current = signal(4, { state: "Done", assignee: "hash2", comments: 1 });
  current.watch!.history = [
    { sourceRevision: 2, state: "Done", assignee: "hash1", comments: 0, changedBySelf: true },
    { sourceRevision: 3, state: "Done", assignee: "hash2", comments: 0, changedBySelf: false },
  ];
  const result = observeWorkSignal(current, first.observation, true, 0);
  assert.deepEqual(result.updates, ["assignee", "comment"]);
  assert.equal(result.observation?.sourceRevision, 4);
  assert.equal(result.incomplete, false);
});

test("bounded history makes progress across polls and clears the gap when complete", () => {
  const first = observeWorkSignal(signal(1), undefined, false, undefined);
  const partial = signal(4, { state: "Done", assignee: "hash2", comments: 1 });
  partial.watch!.history = [{ sourceRevision: 2, state: "Done", assignee: "hash1", comments: 0, changedBySelf: true }];
  partial.watch!.historyIncomplete = true;
  const second = observeWorkSignal(partial, first.observation, true, 0);
  assert.equal(second.observation?.sourceRevision, 2);
  assert.equal(second.incomplete, true);
  const complete = signal(4, { state: "Done", assignee: "hash2", comments: 1 });
  complete.watch!.history = [{ sourceRevision: 3, state: "Done", assignee: "hash2", comments: 0, changedBySelf: false }];
  const third = observeWorkSignal(complete, second.observation, true, 0);
  assert.deepEqual(third.updates, ["assignee", "comment"]);
  assert.equal(third.observation?.sourceRevision, 4);
  assert.equal(third.incomplete, false);
});

test("unattributed or skipped work revisions are explicitly incomplete, not invented updates", () => {
  const first = observeWorkSignal(signal(1), undefined, false, undefined);
  const gap = observeWorkSignal(signal(3, { state: "Done" }), first.observation, true, 0);
  assert.equal(gap.incomplete, true);
  assert.deepEqual(gap.updates, []);
  assert.equal(gap.observation?.sourceRevision, 1);
  const again = observeWorkSignal(signal(3, { state: "Done" }), gap.observation, true, 0);
  assert.equal(again.incomplete, true);
  const missingActor = observeWorkSignal(signal(2, { changedBySelf: null }), first.observation, true, 0);
  assert.equal(missingActor.incomplete, true);
});

test("new items are alerted only when their latest verified change is newer than the last poll and not yours", () => {
  const lastPoll = Date.parse("2026-01-01T00:00:01.000Z");
  assert.deepEqual(observeWorkSignal(signal(1), undefined, true, lastPoll).updates, ["new ticket"]);
  assert.deepEqual(observeWorkSignal(signal(1, { changedBySelf: true }), undefined, true, lastPoll).updates, []);
  assert.equal(observeWorkSignal(signal(1, { changedBySelf: null }), undefined, true, lastPoll).incomplete, true);
});

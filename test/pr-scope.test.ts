import assert from "node:assert/strict";
import test from "node:test";
import { filterPrRepositories, repositoriesInDashboard } from "../server/github/pr/scope.js";
import { DEMO_PRS } from "../src/demoPrs.js";

test("repository scope filters every PR list without mutating the source", () => {
  const source = structuredClone(DEMO_PRS);
  const candidates = repositoriesInDashboard(source);
  assert.ok(candidates.length > 0);
  const selected = candidates[0].toUpperCase();
  const filtered = filterPrRepositories(source, [selected]);
  for (const list of [filtered.mine, filtered.needsAttention, filtered.conflicts, filtered.withComments, filtered.reviewRequests, filtered.mentioned ?? [], filtered.reviewed, filtered.merged, filtered.closed]) {
    assert.ok(list.every((item) => item.repo.toLowerCase() === selected.toLowerCase()));
  }
  assert.deepEqual(source, DEMO_PRS);
  assert.equal(filterPrRepositories(source, null), source);
});

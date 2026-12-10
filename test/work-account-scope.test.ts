import assert from "node:assert/strict";
import test from "node:test";
import { migrateLegacyWorkKeys } from "../server/mcp/legacy-work-keys.js";
import { signalFor } from "../server/mcp/adapters/azureDevOps.js";
import type { SignalSeenData } from "../src/signalTypes.js";

test("the same work item is scoped independently to each configured connector", () => {
  const item = { id: 8, title: "Task", state: "Active" };
  const a = signalFor(item, "Shop", "org", "account-a", 0);
  const b = signalFor(item, "Shop", "org", "account-b", 0);
  assert.notEqual(a.key, b.key);
  assert.equal(a.url, b.url);
});

test("unambiguous legacy marks migrate without overwriting scoped state", () => {
  const old = "azure-devops:org/Shop#8";
  const current = "azure-devops:account-a@org/Shop#8";
  const seen: SignalSeenData = { initialized: {}, records: { [old]: { revision: "old", seenAt: null } }, observations: {} };
  const dismissed = { [old]: "old" };
  assert.deepEqual(migrateLegacyWorkKeys(seen, dismissed, [{ id: "account-a", organization: "org" }]), { seenChanged: true, dismissedChanged: true });
  assert.equal(seen.records[current].revision, "old");
  assert.equal(dismissed[current], "old");
  assert.equal(seen.records[old], undefined);
});

test("ambiguous legacy marks are preserved rather than assigned to the wrong account", () => {
  const old = "azure-devops:org/Shop#8";
  const seen: SignalSeenData = { initialized: {}, records: { [old]: { revision: "old", seenAt: null } } };
  const result = migrateLegacyWorkKeys(seen, {}, [{ id: "account-a", organization: "org" }, { id: "account-b", organization: "org" }]);
  assert.equal(result.seenChanged, false);
  assert.ok(seen.records[old]);
});

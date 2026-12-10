import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { PrSeenConflict, registerPrRoutes } from "../server/github/pr/routes.js";
import { emptyDashboard } from "../server/github/pr/model.js";

test("PR seen marks are account-scoped, import without overwriting and never call GitHub", async () => {
  const app = express();
  app.use(express.json());
  const records: Record<string, Record<string, string>> = {};
  const events: string[] = [];
  let refreshes = 0;
  registerPrRoutes(app, { latest: null, refresh: async () => { refreshes++; return emptyDashboard(); } }, {
    read: async (scope) => ({ ...(records[scope] ?? {}) }),
    update: async (scope, changes, onlyMissing, revision) => {
      if (revision === 7) throw new PrSeenConflict();
      const current = records[scope] ??= {};
      for (const [key, value] of Object.entries(changes)) {
        if (onlyMissing && current[key]) continue;
        if (value === null) delete current[key];
        else current[key] = value;
      }
      return { ...current };
    },
  }, (scope) => events.push(scope));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}`;
    const post = (path: string, value: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    const scope = "gitkeep:pr-seen:github:alice";
    const marked = await post("/api/prs/seen", { scope, key: "owner/repo#42", marked: true });
    assert.equal(marked.status, 200);
    const mark = (await marked.json() as Record<string, string>)["owner/repo#42"];
    assert.ok(Number.isFinite(Date.parse(mark)));
    const other = await fetch(`${url}/api/prs/seen?scope=${encodeURIComponent("gitkeep:pr-seen:github:bob")}`);
    assert.deepEqual(await other.json(), {});
    const imported = await post("/api/prs/seen/import", { scope, marks: { "owner/repo#42": "2020-01-01T00:00:00.000Z", "owner/repo#43": "2020-01-01T00:00:00.000Z" } });
    assert.equal((await imported.json() as Record<string, string>)["owner/repo#42"], mark);
    assert.equal((await post("/api/prs/seen", { scope, key: "owner/repo#42", marked: true, revision: 7 })).status, 409);
    assert.equal((await post("/api/prs/seen", { scope, key: "__proto__", marked: true })).status, 400);
    assert.equal((await post("/api/prs/seen/import", { scope, marks: { "owner/repo#1": "not a date" } })).status, 400);
    const unmarked = await post("/api/prs/seen", { scope, key: "owner/repo#42", marked: false });
    assert.equal((await unmarked.json() as Record<string, string>)["owner/repo#42"], undefined);
    assert.equal(refreshes, 0);
    assert.equal(events.length, 3);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("unseen open PRs are new and PRs waiting on the viewer need attention", async () => {
  const { prHighlight } = await import("../src/prSeen.js");
  const flags = { conflict: false, ciFailed: false, changesRequested: false, approved: false, readyToMerge: false, unresolvedThreads: false, needsMyReview: false };
  assert.deepEqual(prHighlight({ flags }, undefined, false), { isNew: true, attention: false });
  assert.deepEqual(prHighlight({ flags }, "baseline", false), { isNew: false, attention: false });
  assert.deepEqual(prHighlight({ flags }, undefined, false, false), { isNew: false, attention: false });
  assert.equal(prHighlight({ flags: { ...flags, needsMyReview: true } }, "2026-01-01T00:00:00Z", false).attention, true);
  assert.equal(prHighlight({ flags: { ...flags, ciFailed: true } }, undefined, true).attention, false);
});

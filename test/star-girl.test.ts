import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { DEMO_ANNOUNCEMENTS, DEMO_PRS } from "../src/demoPrs.js";
import type { Announcement, PrDashboard } from "../src/prTypes.js";
import { parseSeenPrs, prSeenKey, prSeenStorageKey } from "../src/prSeen.js";
import {
  AnnouncementQueue, BUBBLE_GAP, cleanLine, closedStateLabel, deploymentStages, evidenceUrl, nextAmbientDelay, parsePrEvent, pickAmbient, statusChips, tabCounts, tabItems,
} from "../src/starGirlLogic.js";

const empty: PrDashboard = { ...DEMO_PRS, needsAttention: [], mine: [], conflicts: [], withComments: [], reviewRequests: [], merged: [], closed: [] };
const [first, second, third] = DEMO_ANNOUNCEMENTS;

test("announcements are spoken one at a time, spaced apart", () => {
  const queue = new AnnouncementQueue();
  queue.push([{ ...first, attention: false }, { ...second, attention: false }]);
  assert.equal(queue.take(10)?.id, first.id);
  assert.equal(queue.take(10 + BUBBLE_GAP - 0.1), null);
  assert.equal(queue.take(10 + BUBBLE_GAP)?.id, second.id);
  assert.equal(queue.take(100), null);
});

test("attention news goes first and duplicates are dropped", () => {
  const queue = new AnnouncementQueue();
  const calm: Announcement = { ...first, id: "calm", attention: false };
  const loud: Announcement = { ...second, id: "loud", attention: true };
  assert.equal(queue.push([calm, loud, calm]), 2);
  assert.equal(queue.take(0)?.id, "loud");
  assert.equal(queue.push([loud]), 0);
  assert.equal(queue.take(BUBBLE_GAP)?.id, "calm");
  assert.equal(third.id.length > 0, true);
});

test("ambient lines fit the dashboard and avoid repeats", () => {
  const random = () => 0.3;
  assert.match(pickAmbient({ ...empty, error: { code: "no-auth", message: "x" } }, random), /gh auth login/);
  assert.equal(pickAmbient(empty, random), "All quiet on the review front");
  assert.match(pickAmbient(DEMO_PRS, random), /./);
  const lines = new Set<string>();
  let last: string | undefined;
  for (let index = 0; index < 20; index += 1) {
    const line = pickAmbient(DEMO_PRS, () => (index % 7) / 7, last);
    assert.notEqual(line, last);
    lines.add(line);
    last = line;
  }
  assert.ok(lines.size > 1);
  assert.match(pickAmbient(DEMO_PRS, () => 0, undefined), /waiting on you/);
  const delay = nextAmbientDelay(() => 0.5);
  assert.ok(delay >= 120 && delay <= 240);
});

test("tabs group the dashboard, with review requests under Needs you", () => {
  const needs = tabItems(DEMO_PRS, "needs");
  assert.equal(needs.length, new Set(needs.map((item) => item.id)).size);
  assert.ok(DEMO_PRS.reviewRequests.every((item) => needs.some((entry) => entry.id === item.id)));
  assert.deepEqual(tabCounts(null), { needs: 0, mine: 0, conflicts: 0, comments: 0, closed: 0 });
  assert.equal(tabItems(DEMO_PRS, "conflicts").length, DEMO_PRS.conflicts.length);
  assert.equal(tabItems(DEMO_PRS, "mine")[0].updatedAt >= tabItems(DEMO_PRS, "mine")[1].updatedAt, true);
});

test("seen PRs sort last in every tab without changing dashboard ordering or counts", () => {
  for (const tab of ["needs", "mine", "conflicts", "comments", "closed"] as const) {
    const original = tabItems(DEMO_PRS, tab);
    if (original.length < 2) continue;
    const seen = { [prSeenKey(original[0])]: "2026-01-02T03:04:05.000Z" };
    const sorted = tabItems(DEMO_PRS, tab, seen);
    assert.deepEqual(sorted.map((item) => item.id), [...original.slice(1), original[0]].map((item) => item.id));
    assert.deepEqual(tabItems(DEMO_PRS, tab), original);
    assert.equal(tabCounts(DEMO_PRS, seen)[tab], original.length - 1);
  }
  assert.equal(prSeenKey({ repo: "Owner/Repo", number: 12 }), "owner/repo#12");
  assert.equal(prSeenStorageKey("Alice", false), prSeenStorageKey("alice", false));
  assert.notEqual(prSeenStorageKey("alice", false), prSeenStorageKey("alice", true));
  assert.notEqual(prSeenStorageKey("alice", false), prSeenStorageKey("bob", false));
  assert.deepEqual(parseSeenPrs('{"a":"2026-01-02T03:04:05.000Z","b":"invalid"}'), { a: "2026-01-02T03:04:05.000Z" });
  assert.deepEqual(parseSeenPrs("not json"), {});
});

test("closed tab sorts by close time and deployment stages do not invent evidence", () => {
  const closed = tabItems(DEMO_PRS, "closed");
  assert.equal(closed.length, 4);
  assert.equal(tabCounts(DEMO_PRS).closed, 4);
  assert.equal(closed[0].id, DEMO_PRS.closed[0].id);
  assert.equal(closedStateLabel(closed[0]), "Merged");
  assert.equal(closedStateLabel(closed[3]), "Closed without merging");
  assert.deepEqual(deploymentStages({ ...closed[0], deployments: [closed[0].deployments![1]] }).map(({ environment, status }) => [environment, status]), [
    ["dev", "unknown"], ["qa", "deployed"], ["prd", "unknown"],
  ]);
  assert.deepEqual(deploymentStages({ ...closed[3], deployments: undefined }).map((stage) => stage.status), ["unknown", "unknown", "unknown"]);
  assert.deepEqual(deploymentStages(closed[3]).map((stage) => stage.status), ["not-applicable", "not-applicable", "not-applicable"]);
  assert.equal(closedStateLabel({ ...closed[0], state: "CLOSED" }), "Closed without merging");
  assert.equal(closedStateLabel({ ...closed[0], role: "closed", state: undefined, mergedAt: null }), "Closed status unknown");
});

test("deployment evidence links accept only absolute HTTP(S) URLs", () => {
  assert.equal(evidenceUrl("https://logs.example.com/run/42"), "https://logs.example.com/run/42");
  assert.equal(evidenceUrl("http://logs.example.com/run/42"), "http://logs.example.com/run/42");
  for (const url of ["javascript:alert(1)", " JAVASCRIPT:alert(1)", "data:text/html,hi", "/relative", "not a url", ""]) {
    assert.equal(evidenceUrl(url), null);
  }
  assert.equal(evidenceUrl(null), null);
});

test("closed details and non-blocking errors render accessible evidence", async () => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
  try {
    const { PrPanel, Row, ClosedDetails, ClosedScope } = await vite.ssrLoadModule("/src/components/PrPanel.tsx");
    const row = renderToStaticMarkup(createElement(Row, { item: DEMO_PRS.mine[0], closed: false, seenAt: "2026-01-02T03:04:05.000Z", onOpen: () => {}, onToggleSeen: () => {} }));
    assert.match(row, /Seen in the village/);
    assert.match(row, /dateTime="2026-01-02T03:04:05.000Z"/);
    assert.match(row, /Mark unseen/);
    const unseenRow = renderToStaticMarkup(createElement(Row, { item: DEMO_PRS.mine[0], closed: false, onOpen: () => {}, onToggleSeen: () => {} }));
    assert.match(unseenRow, /Mark seen/);
    const details = renderToStaticMarkup(createElement(ClosedDetails, { item: DEMO_PRS.closed[0] }));
    assert.match(details, /<details/);
    assert.match(details, /DEV<\/strong>.*Reached/);
    assert.match(details, /historical evidence/);
    assert.match(details, /View deployment evidence/);
    assert.match(details, /Evidence time:/);
    const liveDetails = renderToStaticMarkup(createElement(ClosedDetails, { item: { ...DEMO_PRS.closed[0], deployments: [{ ...DEMO_PRS.closed[0].deployments![0], reportedLive: { status: "included", version: "abc123", updatedAt: "2026-01-02T03:04:05.000Z", url: "https://example.test/deploy" } }] } }));
    assert.match(liveDetails, /Reported live: Included/);
    assert.match(liveDetails, /Reported version:.*abc123/);
    assert.match(liveDetails, /View reported live evidence/);
    assert.match(details, /Merge SHA:.*a1b2c3d4e5f6/);
    const unsafe = renderToStaticMarkup(createElement(ClosedDetails, { item: { ...DEMO_PRS.closed[0], deployments: [{ ...DEMO_PRS.closed[0].deployments![0], url: "javascript:alert(1)" }] } }));
    assert.doesNotMatch(unsafe, /href="javascript:/i);
    assert.match(unsafe, /Evidence link unavailable/);
    const failed = renderToStaticMarkup(createElement(ClosedDetails, { item: DEMO_PRS.closed[2] }));
    assert.match(failed, /QA<\/strong>.*Failed/);
    assert.match(failed, /PRD<\/strong>.*Unknown/);
    assert.match(failed, /<\/details><p class="pr-stage-note">No production deployment evidence available\.<\/p>/);
    const unmerged = renderToStaticMarkup(createElement(ClosedDetails, { item: DEMO_PRS.closed[3] }));
    assert.match(unmerged, /Closed without merging/);
    assert.match(unmerged, /Not applicable/);
    const scope = renderToStaticMarkup(createElement(ClosedScope, { dashboard: { ...empty, closedWindowDays: undefined, closedTruncated: true } }));
    assert.match(scope, /last 30 days/);
    assert.match(scope, /Results are capped/);
    assert.match(scope, /not that it is currently active/);
    const panel = renderToStaticMarkup(createElement(PrPanel, { dashboard: { ...DEMO_PRS, error: { code: "network", message: "Refresh failed" } }, onClose: () => {}, onRefresh: async () => {} }));
    assert.match(panel, /Refresh failed/);
    assert.match(panel, /may be incomplete or out of date/);
    assert.match(panel, /Cache the market stall inventory/);
    assert.match(panel, />Closed/);
    const { PrDetailView } = await vite.ssrLoadModule("/src/components/PrDetailView.tsx");
    const closedDetail = renderToStaticMarkup(createElement(PrDetailView, { item: { ...DEMO_PRS.closed[3], role: "closed", state: "CLOSED", mergedAt: null }, demo: true, onBack: () => {} }));
    assert.match(closedDetail, /pr-chip-bad\">Closed<\/span>/);
  } finally {
    await vite.close();
  }
});

test("status chips and speech cleaning", () => {
  const chips = statusChips(DEMO_PRS.withComments[0]).map((chip) => chip.key);
  assert.ok(chips.includes("changes") && chips.includes("threads"));
  assert.equal(cleanLine("Build failed 🚨  on   main"), "Build failed on main");
  assert.ok(cleanLine("x".repeat(300)).length <= 110);
});

test("SSE messages are parsed for both payload shapes", () => {
  assert.equal(parsePrEvent({ type: "prs", payload: DEMO_PRS })?.kind, "dashboard");
  assert.equal(parsePrEvent({ type: "pr.announce", payload: { announcements: [first] } })?.kind, "announce");
  assert.equal(parsePrEvent({ type: "pr.announce", announcements: [first] })?.kind, "announce");
  assert.equal(parsePrEvent({ type: "snapshot" }), null);
});

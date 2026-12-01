import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_ANNOUNCEMENTS, DEMO_PRS } from "../src/demoPrs.js";
import type { Announcement, PrDashboard } from "../src/prTypes.js";
import {
  AnnouncementQueue, BUBBLE_GAP, cleanLine, nextAmbientDelay, parsePrEvent, pickAmbient, statusChips, tabCounts, tabItems,
} from "../src/starGirlLogic.js";

const empty: PrDashboard = { ...DEMO_PRS, needsAttention: [], mine: [], conflicts: [], withComments: [], reviewRequests: [], merged: [] };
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
  assert.deepEqual(tabCounts(null), { needs: 0, mine: 0, conflicts: 0, comments: 0 });
  assert.equal(tabItems(DEMO_PRS, "conflicts").length, DEMO_PRS.conflicts.length);
  assert.equal(tabItems(DEMO_PRS, "mine")[0].updatedAt >= tabItems(DEMO_PRS, "mine")[1].updatedAt, true);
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

import assert from "node:assert/strict";
import test from "node:test";
import {
  activeQuestAgents, canonicalQuestStatus, groupByQuestStatus, issueNumberFromSessionTitle, issueStatusMap, matchesQuestSearch,
  NO_PROJECT_STATUS, questStatusTone,
} from "../src/questBoard.js";
import type { Agent, GitHubProjectItem } from "../src/types.js";

const item = (number: number, status?: string, repository = "heypim/app"): GitHubProjectItem => ({
  id: `item-${number}`, title: `Issue ${number}`, type: "issue", number, repository, ...(status ? { status } : {}),
});

test("quest issues group by project status in board order with color tones", () => {
  const groups = groupByQuestStatus(
    [{ n: 1, status: "In review" }, { n: 2, status: "Backlog" }, { n: 3, status: undefined }, { n: 4, status: "In progress" }, { n: 5, status: "Backlog" }],
    (entry) => entry.status,
  );
  assert.deepEqual(groups.map((group) => group.status), ["Backlog", "In progress", "In review", NO_PROJECT_STATUS]);
  assert.deepEqual(groups.map((group) => group.tone), ["backlog", "progress", "review", "none"]);
  assert.equal(groups[0].items.length, 2);
});

test("issue status lookup uses project board positions for matching repository issues", () => {
  const statuses = issueStatusMap({
    "me:1": [item(7, "In review"), item(8, "Backlog", "other/repo"), { ...item(9), type: "pullrequest", status: "Done" }],
    "me:2": [item(10)],
  }, "heypim/app");
  assert.equal(statuses.get(7), "In review");
  assert.equal(statuses.has(8), false);
  assert.equal(statuses.has(9), false);
  assert.equal(statuses.get(10), NO_PROJECT_STATUS);
  assert.equal(canonicalQuestStatus("in progress"), "In progress");
  assert.equal(questStatusTone("in progress"), "progress");
});

test("local quest search matches issue numbers, titles and labels case-insensitively", () => {
  const fields = ["#42", 42, "Fix Login Redirect", "bug auth"];
  assert.equal(matchesQuestSearch("", ...fields), true);
  assert.equal(matchesQuestSearch("  ", ...fields), true);
  assert.equal(matchesQuestSearch("#42", ...fields), true);
  assert.equal(matchesQuestSearch("login auth", ...fields), true);
  assert.equal(matchesQuestSearch("billing", ...fields), false);
});

test("active quest agents are matched to issue numbers from session titles", () => {
  assert.equal(issueNumberFromSessionTitle("GitHub #42: Fix the thing"), 42);
  assert.equal(issueNumberFromSessionTitle("Something else"), null);
  const agents: Agent[] = [
    { id: "a", name: "A", role: "Coding agent", state: "working", sessionId: "s1", sessionTitle: "GitHub #42: Fix", kind: "agent", color: "#fff" },
    { id: "b", name: "B", role: "Coding agent", state: "complete", sessionId: "s2", sessionTitle: "GitHub #43: Done", kind: "agent", color: "#fff" },
    { id: "c", name: "C", role: "Coding agent", state: "thinking", sessionId: "s3", kind: "agent", color: "#fff" },
  ];
  const active = activeQuestAgents(agents);
  assert.deepEqual([...active.keys()], [42]);
  assert.equal(active.get(42)?.sessionId, "s1");
});

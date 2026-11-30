import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_FACTS, SANTA_LINES, chatterLines, pickLine } from "../src/chatter.js";
import type { Agent } from "../src/types.js";
import { collectFacts, mostFrequent, type GitRunner } from "../server/facts.js";

const village = { name: "Emberfall", branch: "feat/santa", dirty: true };
const agent = (overrides: Partial<Agent> = {}): Agent => ({
  id: "a", sessionId: "a", name: "Aldric", role: "Coding agent", state: "working", kind: "agent", color: "#fff", ...overrides,
});

test("lines mention the repository's git facts", () => {
  const lines = chatterLines({ village, facts: DEMO_FACTS, agents: [] }).join("\n");
  assert.match(lines, /feat\/santa/);
  assert.match(lines, /uncommitted/);
  assert.match(lines, /1,284 commits/);
  assert.match(lines, /sleigh pathing/);
});

test("lines mention agent usage", () => {
  const busy = agent({ toolName: "edit", model: { providerID: "x", id: "claude-opus" }, tokens: { input: 1200, output: 300, reasoning: 0, cacheRead: 0, cacheWrite: 0 } });
  const lines = chatterLines({ village, facts: null, agents: [busy] }).join("\n");
  assert.match(lines, /edit tool/);
  assert.match(lines, /claude-opus/);
  assert.match(lines, /1\.5k tokens/);
});

test("an agent talks about itself when it is the one clicked", () => {
  const me = agent({ name: "Wren", toolName: "grep" });
  const lines = chatterLines({ village, facts: null, agents: [me] }, me);
  assert.ok(lines.some((line) => line.includes("I'm Wren")));
  assert.ok(lines.some((line) => line.includes("grep")));
});

test("there is always something to say, even without any data", () => {
  const lines = chatterLines({ village: { ...village, dirty: false }, facts: null, agents: [] });
  assert.ok(lines.length >= 4);
  assert.ok(lines.every((line) => line.length > 0 && line.length <= 150));
});

test("a line is never repeated back to back", () => {
  const lines = ["a", "b", "c"];
  for (let index = 0; index < 50; index += 1) assert.notEqual(pickLine(lines, "b"), "b");
  assert.equal(pickLine(["only"], "only"), "only");
  assert.equal(pickLine([]), null);
});

test("Santa has Christmas greetings", () => {
  assert.ok(SANTA_LINES.length >= 3);
  assert.ok(SANTA_LINES.some((line) => /Ho ho ho/.test(line)));
});

test("repository facts are read from git output", async () => {
  const run: GitRunner = async (args) => {
    const key = args.join(" ");
    if (key === "rev-list --count HEAD") return "42\n";
    if (key.startsWith("log -n 3000")) return "Eddy\nEddy\nAda\n";
    if (key.startsWith("log -1 --format=%s")) return "fix: thing\x1fEddy\x1f3 hours ago\n";
    if (key === "rev-list --max-parents=0 HEAD") return "abcdef1234567\n";
    if (key.startsWith("log -n 300")) return "src/a.ts\nsrc/b.ts\n\nsrc/a.ts\n";
    if (key.startsWith("branch")) return "main\nfeat/x\n";
    if (key.startsWith("rev-list --count --since")) return "2\n";
    if (key.startsWith("log -1 --format=%cr")) return "2 years ago\n";
    throw new Error(`unexpected git call: ${key}`);
  };
  const facts = await collectFacts(run);
  assert.deepEqual(facts, {
    commitCount: 42, branchCount: 2, commitsToday: 2,
    lastCommit: { subject: "fix: thing", author: "Eddy", ago: "3 hours ago" },
    topAuthor: { name: "Eddy", commits: 2 },
    hotFile: { path: "src/a.ts", changes: 2 },
    firstCommitAgo: "2 years ago",
  });
});

test("a repository with no commits has no facts", async () => {
  assert.equal(await collectFacts(async () => { throw new Error("not a repo"); }), null);
  assert.deepEqual(mostFrequent(["", " "]), undefined);
});

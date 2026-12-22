import assert from "node:assert/strict";
import test from "node:test";
import { activityForTool } from "../src/activity.js";
import { interpretEvent, latestOpenCodePrompt, parseTokens } from "../server/events.js";
import { UsageTracker, estimateCost, localDay, emptyTotals, type UsageStoreData } from "../server/usage.js";

const event = (type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type, data, ...extra });

test("tool names map to visible activities", () => {
  assert.equal(activityForTool("read"), "reading");
  assert.equal(activityForTool("grep"), "reading");
  assert.equal(activityForTool("apply_patch"), "editing");
  assert.equal(activityForTool("bash"), "shell");
  assert.equal(activityForTool("websearch"), "web");
  assert.equal(activityForTool("todowrite"), "todo");
  assert.equal(activityForTool("task"), "subagent");
  assert.equal(activityForTool("skill"), "skill");
  assert.equal(activityForTool("figma_get_screenshot"), "working");
  assert.equal(activityForTool(undefined), "working");
});

test("tool calls resolve their name from the input-started event by call id", () => {
  const calls = new Map<string, string>();
  const started = interpretEvent(event("session.tool.input.started", { sessionID: "s1", id: "call_1", name: "edit" }), calls)!;
  assert.equal(started.toolName, "edit");
  assert.equal(started.activity, "editing");
  assert.equal(started.state, "working");
  const called = interpretEvent(event("session.tool.called", { sessionID: "s1", id: "call_1", input: { filePath: "/secret.txt" } }), calls)!;
  assert.equal(called.toolName, "edit");
  assert.equal(called.summary, "tool input");
  assert.equal(called.content?.includes("/secret.txt"), true);
  const done = interpretEvent(event("session.tool.success", { sessionID: "s1", id: "call_1", content: [{ type: "text", text: "private output" }] }), calls)!;
  assert.equal(done.outcome, "success");
  assert.equal(done.summary, "tool output");
  assert.equal(done.content?.includes("private output"), true);
  assert.equal(calls.has("call_1"), false);
  const failed = interpretEvent(event("session.tool.failed", { sessionID: "s1", id: "call_2" }), calls)!;
  assert.equal(failed.outcome, "failure");
});

test("reasoning, writing, compaction and completion drive activity", () => {
  const calls = new Map<string, string>();
  assert.equal(interpretEvent(event("session.reasoning.started", { sessionID: "s" }), calls)!.activity, "thinking");
  assert.equal(interpretEvent(event("session.text.started", { sessionID: "s" }), calls)!.activity, "writing");
  assert.equal(interpretEvent(event("session.compaction.started", { sessionID: "s" }), calls)!.activity, "compacting");
  assert.equal(interpretEvent(event("session.skill.activated", { sessionID: "s" }), calls)!.activity, "skill");
  assert.equal(interpretEvent(event("permission.asked", { sessionID: "s" }), calls)!.activity, "permission");
  const idle = interpretEvent(event("session.idle", { sessionID: "s" }), calls)!;
  assert.equal(idle.state, "complete");
  assert.equal(idle.activity, "idle");
  assert.equal(interpretEvent(event("session.text.delta", { sessionID: "s", delta: "hello" }), calls), null);
  const output = interpretEvent(event("session.text.ended", { sessionID: "s", text: "Hello traveller" }), calls)!;
  assert.equal(output.summary, "agent output");
  assert.equal(output.content, "Hello traveller");
  const thought = interpretEvent(event("session.reasoning.ended", { sessionID: "s", text: "Consider the edge case." }), calls)!;
  assert.equal(thought.summary, "agent thinking");
  assert.equal(thought.content, "Consider the edge case.");
  const shell = interpretEvent(event("session.shell.started", { sessionID: "s", shell: { command: "npm test" } }), calls)!;
  assert.equal(shell.summary, "shell command");
  assert.equal(shell.content, "npm test");
  const shellOutput = interpretEvent(event("session.shell.ended", {
    sessionID: "s", shell: { command: "npm test", exit: 0 }, output: "OPENAI_API_KEY=0123456789abcdef0123456789abcdef",
  }), calls)!;
  assert.equal(shellOutput.summary, "shell output");
  assert.equal(shellOutput.content?.includes("0123456789abcdef0123456789abcdef"), false);
});

test("usage, model and parent session are extracted", () => {
  const calls = new Map<string, string>();
  const usage = interpretEvent(event("session.usage.updated", {
    sessionID: "s", cost: 0.42, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 70, write: 3 } },
  }), calls)!;
  assert.deepEqual(usage.usage, { tokens: { input: 100, output: 20, reasoning: 5, cacheRead: 70, cacheWrite: 3 }, costUsd: 0.42 });
  const created = interpretEvent(event("session.created", {
    sessionID: "child", parentID: "parent", agent: "explore", model: { providerID: "anthropic", id: "claude-sonnet" },
  }, { location: { directory: "/repo" } }), calls)!;
  assert.equal(created.parentSessionId, "parent");
  assert.equal(created.role, "explore");
  assert.deepEqual(created.model, { providerID: "anthropic", id: "claude-sonnet" });
  assert.equal(created.directory, "/repo");
  assert.equal(parseTokens({}), undefined);
});

test("OpenCode prompt lookup returns the latest user message and ignores empty prompts", () => {
  assert.deepEqual(latestOpenCodePrompt([
    { id: "u1", type: "user", text: "first prompt" },
    { id: "a1", type: "assistant", text: "response" },
    { id: "u2", type: "user", text: "latest prompt" },
  ]), { id: "u2", text: "latest prompt" });
  assert.equal(latestOpenCodePrompt([{ type: "user", text: "  " }]), undefined);
});

const fresh = (): UsageStoreData => ({ sessions: {}, daily: {} });
const price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const model = { providerID: "anthropic", id: "claude-sonnet" };

test("estimated cost is tokens times price with reasoning billed as output", () => {
  const cost = estimateCost({ input: 1_000_000, output: 100_000, reasoning: 50_000, cacheRead: 2_000_000, cacheWrite: 100_000 }, price);
  assert.ok(Math.abs(cost - (3 + 2.25 + 0.6 + 0.375)) < 1e-9);
});

test("reported and estimated costs are tracked separately and compared per day", () => {
  const data = fresh();
  const tracker = new UsageTracker(data);
  tracker.setPrices([{ key: "anthropic/claude-sonnet", price }]);
  const first = tracker.apply("s1", { input: 1000, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, 0.01, model);
  assert.equal(first, null, "first sight is a baseline, not credited to today");
  const delta = tracker.apply("s1", { input: 3000, output: 400, reasoning: 0, cacheRead: 10_000, cacheWrite: 0 }, 0.05, model)!;
  assert.ok(Math.abs(delta.reportedUsd - 0.04) < 1e-9, "reported delta comes from OpenCode");
  assert.ok(Math.abs(delta.estimatedUsd - estimateCost({ input: 2000, output: 300, reasoning: 0, cacheRead: 10_000, cacheWrite: 0 }, price)) < 1e-9);
  const summary = tracker.summary();
  assert.ok(Math.abs(summary.today.reportedUsd - 0.04) < 1e-9);
  assert.ok(summary.today.estimatedUsd > 0 && summary.today.estimatedUsd !== summary.today.reportedUsd);
  assert.equal(summary.today.tokens.input, 2000);
  const session = tracker.session("s1")!;
  assert.ok(session.estimatedUsd > estimateCost({ input: 1000, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, price));
  assert.ok(data.daily[localDay()], "daily bucket persisted in store data");
});

test("models without pricing are reported instead of silently estimated as zero", () => {
  const tracker = new UsageTracker(fresh());
  tracker.apply("s", { input: 10, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, 0, { providerID: "x", id: "mystery" });
  tracker.apply("s", { input: 20, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, 0, { providerID: "x", id: "mystery" });
  assert.deepEqual(tracker.summary().unpricedModels, ["x/mystery"]);
  assert.equal(tracker.summary().today.estimatedUsd, 0);
  assert.equal(emptyTotals().reportedUsd, 0);
});

test("token regressions never reduce totals", () => {
  const tracker = new UsageTracker(fresh());
  tracker.setPrices([{ key: "anthropic/claude-sonnet", price }]);
  tracker.apply("s", { input: 500, output: 50, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, 0.02, model);
  tracker.apply("s", { input: 100, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, 0.01, model);
  assert.equal(tracker.session("s")!.tokens.input, 500);
  assert.equal(tracker.session("s")!.reportedUsd, 0.02);
});

test("a session first seen before pricing is restated once a price arrives, without crediting today", () => {
  const data = fresh();
  const tracker = new UsageTracker(data);
  const tokens = { input: 1_000_000, output: 100_000, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
  tracker.apply("s", tokens, 1, model);
  assert.equal(tracker.session("s")!.estimatedUsd, 0);
  tracker.setPrices([{ key: "anthropic/claude-sonnet", price }]);
  tracker.apply("s", { ...tokens, input: 1_000_100 }, 1, model);
  assert.ok(Math.abs(tracker.session("s")!.estimatedUsd - estimateCost({ ...tokens, input: 1_000_100 }, price)) < 1e-9);
  assert.ok(Math.abs(tracker.summary().today.estimatedUsd - 100 * 3 / 1_000_000) < 1e-9, "only growth since the baseline is credited to today, not the history");
  tracker.apply("s", { ...tokens, input: 1_001_100 }, 1, model);
  assert.ok(tracker.summary().today.estimatedUsd > 100 * 3 / 1_000_000, "later growth keeps being credited");
});

test("estimates follow the model that produced the tokens when a session switches models", () => {
  const tracker = new UsageTracker(fresh());
  const cheap = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  tracker.setPrices([{ key: "anthropic/claude-sonnet", price }, { key: "anthropic/claude-haiku", price: cheap }]);
  const zero = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
  tracker.apply("s", zero, 0, model);
  tracker.apply("s", { ...zero, input: 1_000_000 }, 0, model);
  tracker.apply("s", { ...zero, input: 3_000_000 }, 0, { providerID: "anthropic", id: "claude-haiku" });
  assert.ok(Math.abs(tracker.session("s")!.estimatedUsd - (3 + 2)) < 1e-9, "1M tokens at the sonnet price plus 2M at the haiku price");
});

test("a question form raises attention for its session until answered", () => {
  const calls = new Map<string, string>();
  const asked = interpretEvent(event("form.created", { form: { id: "f", sessionID: "s", title: "Pick one", fields: [] } }), calls)!;
  assert.equal(asked.sessionId, "s");
  assert.equal(asked.state, "attention");
  assert.equal(asked.activity, "permission");
  assert.equal(interpretEvent(event("form.replied", { id: "f", sessionID: "s" }), calls)!.state, "working");
  assert.equal(interpretEvent(event("form.cancelled", { id: "f", sessionID: "s" }), calls)!.state, "working");
});

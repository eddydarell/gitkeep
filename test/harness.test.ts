import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, appendFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newAccum, sessionState, Tailer, activityForHarnessTool } from "../server/harness/tail.js";
import { reduceClaudeLine } from "../server/harness/claude.js";
import { reduceCodexLine } from "../server/harness/codex.js";
import { reduceCopilotCliLine, parseWorkspaceYaml } from "../server/harness/copilot-cli.js";
import { reduceVscodeChatLine, folderFromWorkspaceJson } from "../server/harness/copilot-vscode.js";
import { matchVillageDirectory } from "../server/harness/registry.js";

const j = (value: unknown) => JSON.stringify(value);

test("claude: model, usage counted once per message, tools and completion", () => {
  const acc = newAccum("s1");
  const base = { cwd: "/w/repo", timestamp: "2026-01-01T00:00:00.000Z", isSidechain: false };
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 };
  const output = reduceClaudeLine(acc, j({ ...base, type: "assistant", message: { id: "m1", model: "claude-sonnet-4", usage, content: [{ type: "text", text: "Agent reply" }] } }));
  assert.equal(output[0].summary, "agent output");
  assert.equal(output[0].content, "Agent reply");
  const events = reduceClaudeLine(acc, j({ ...base, type: "assistant", message: { id: "m1", model: "claude-sonnet-4", usage, content: [{ type: "tool_use", name: "Bash", input: {} }] } }));
  assert.equal(acc.cwd, "/w/repo");
  assert.deepEqual(acc.model, { providerID: "anthropic", id: "claude-sonnet-4" });
  assert.deepEqual(acc.tokens, { input: 10, output: 5, reasoning: 0, cacheRead: 2, cacheWrite: 1 });
  assert.equal(events[0].kind, "tool");
  assert.equal(acc.activity, "shell");
  const done = reduceClaudeLine(acc, j({ ...base, type: "assistant", message: { id: "m2", model: "claude-sonnet-4", usage, stop_reason: "end_turn", content: [] } }));
  assert.equal(done.at(-1)?.kind, "complete");
  assert.equal(acc.done, true);
  assert.equal(acc.tokens.input, 20);
});

test("claude: malformed lines are ignored", () => {
  const acc = newAccum("s");
  assert.deepEqual(reduceClaudeLine(acc, "{nope"), []);
  assert.deepEqual(reduceClaudeLine(acc, "[1]"), []);
  assert.deepEqual(reduceClaudeLine(acc, ""), []);
});

test("codex: meta, subagent parent, tools and cumulative tokens", () => {
  const acc = newAccum("c1");
  reduceCodexLine(acc, j({ timestamp: "2026-01-01T00:00:00Z", type: "session_meta", payload: { id: "c1", cwd: "/w/repo", source: { subagent: { thread_spawn: { parent_thread_id: "p1" } } } } }));
  reduceCodexLine(acc, j({ type: "turn_context", payload: { model: "gpt-5-codex" } }));
  const tool = reduceCodexLine(acc, j({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: "x" } }));
  reduceCodexLine(acc, j({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 7, reasoning_output_tokens: 3 } } } }));
  reduceCodexLine(acc, j({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 200, cached_input_tokens: 50, output_tokens: 9, reasoning_output_tokens: 4 } } } }));
  assert.equal(acc.cwd, "/w/repo");
  assert.equal(acc.parentSessionId, "p1");
  assert.deepEqual(acc.model, { providerID: "openai", id: "gpt-5-codex" });
  assert.equal(tool[0].toolName, "shell");
  assert.deepEqual(acc.tokens, { input: 150, output: 9, reasoning: 4, cacheRead: 50, cacheWrite: 0 });
  const done = reduceCodexLine(acc, j({ type: "event_msg", payload: { type: "task_complete" } }));
  assert.equal(done[0].kind, "complete");
});

test("harness reducers retain prompts, thinking, and agent/tool text", () => {
  const claude = newAccum("claude-1");
  const user = reduceClaudeLine(claude, j({
    type: "user", timestamp: "2026-01-01T00:00:00Z",
    message: { content: [{ type: "text", text: "keep this prompt private" }, { type: "tool_result", content: "command output" }] },
  }));
  assert.deepEqual(user.map((event) => event.summary), ["user prompt", "tool output"]);
  assert.equal(user[0].content, "keep this prompt private");
  const thinking = reduceClaudeLine(claude, j({
    type: "assistant", timestamp: "2026-01-01T00:00:01Z",
    message: { content: [{ type: "thinking", thinking: "Let me reason through this." }] },
  }));
  assert.equal(thinking[0].summary, "agent thinking");

  const codex = reduceCodexLine(newAccum("codex-1"), j({
    type: "response_item", timestamp: "2026-01-01T00:00:00Z",
    payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Codex reply" }] },
  }));
  assert.equal(codex[0].content, "Codex reply");
  const codexPrompt = reduceCodexLine(newAccum("codex-2"), j({
    type: "event_msg", timestamp: "2026-01-01T00:00:00Z",
    payload: { type: "user_message", message: "Codex prompt" },
  }));
  assert.equal(codexPrompt[0].summary, "user prompt");
});

test("copilot cli: only the final turn completes, usage accumulates", () => {
  const acc = newAccum("k1");
  reduceCopilotCliLine(acc, j({ type: "session.start", timestamp: "2026-01-01T00:00:00Z", data: { context: { cwd: "/w/repo" }, selectedModel: "claude-haiku-4.5" } }));
  reduceCopilotCliLine(acc, j({ type: "assistant.turn_start", data: {} }));
  reduceCopilotCliLine(acc, j({ type: "session.usage_record", data: { usage: { model: "claude-haiku-4.5", inputTokens: 10, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 3, reasoningTokens: 1 } } }));
  reduceCopilotCliLine(acc, j({ type: "assistant.message", data: { toolRequests: [{ name: "view" }] } }));
  const tool = reduceCopilotCliLine(acc, j({ type: "tool.execution_start", data: { toolName: "view" } }));
  assert.equal(tool[0].toolName, "view");
  assert.deepEqual(reduceCopilotCliLine(acc, j({ type: "assistant.turn_end", data: {} })), []);
  reduceCopilotCliLine(acc, j({ type: "assistant.turn_start", data: {} }));
  reduceCopilotCliLine(acc, j({ type: "assistant.message", data: { toolRequests: [] } }));
  assert.equal(reduceCopilotCliLine(acc, j({ type: "assistant.turn_end", data: {} }))[0].kind, "complete");
  assert.equal(acc.cwd, "/w/repo");
  assert.equal(acc.tokens.input, 10);
  assert.deepEqual(parseWorkspaceYaml("id: x\ncwd: /w/repo\nname: Fix the bug\n"), { title: "Fix the bug", cwd: "/w/repo" });
});

test("Copilot CLI records prompts, thinking and subagent responses", () => {
  const acc = newAccum("k2");
  assert.equal(reduceCopilotCliLine(acc, j({ type: "user.message", data: { content: "Copilot prompt" } }))[0].summary, "user prompt");
  assert.equal(reduceCopilotCliLine(acc, j({ type: "assistant.reasoning", data: { text: "Copilot thought" } }))[0].summary, "agent thinking");
  assert.equal(reduceCopilotCliLine(acc, j({ type: "subagent.completed", data: { output: "Child reply" } }))[0].summary, "subagent response");
});

test("vscode chat: title, model, tools, folder", () => {
  const acc = newAccum("v1");
  reduceVscodeChatLine(acc, j({ kind: 0, v: { requests: [] } }));
  reduceVscodeChatLine(acc, j({ kind: 1, k: ["customTitle"], v: "Add flag" }));
  const events = reduceVscodeChatLine(acc, j({ kind: 2, k: ["requests"], v: [{ timestamp: 1772612620990, modelId: "copilot/gpt-5.3-codex", response: [{ toolId: "copilot_readFile" }] }] }));
  assert.equal(acc.title, "Add flag");
  assert.deepEqual(acc.model, { providerID: "copilot", id: "gpt-5.3-codex" });
  assert.equal(events[0].toolName, "copilot_readFile");
  assert.equal(acc.activity, "reading");
  assert.equal(folderFromWorkspaceJson(j({ folder: "file:///Users/me/My%20Repo" })), "/Users/me/My Repo");
  assert.equal(folderFromWorkspaceJson(j({ folder: "vscode-remote://x" })), undefined);
});

test("VS Code chat records the request and its assistant thinking and response", () => {
  const acc = newAccum("v2");
  const events = reduceVscodeChatLine(acc, j({
    kind: 2, k: ["requests"], v: [{
      requestId: "request-1", timestamp: 1772612620990, message: "VS Code prompt",
      response: [{ kind: "markdownContent", value: "VS Code reply" }, { kind: "thinking", value: "VS Code thought" }],
      result: {},
    }],
  }));
  assert.deepEqual(events.map((event) => event.summary), ["user prompt", "agent output", "agent thinking", undefined]);
  assert.deepEqual(events.slice(0, 3).map((event) => event.content), ["VS Code prompt", "VS Code reply", "VS Code thought"]);
});

test("tool names fold into activities", () => {
  assert.equal(activityForHarnessTool("run_in_terminal"), "shell");
  assert.equal(activityForHarnessTool("copilot_applyPatch"), "editing");
  assert.equal(activityForHarnessTool("web_fetch"), "web");
  assert.equal(activityForHarnessTool(undefined), "working");
});

test("state is working only for recent writes", () => {
  assert.equal(sessionState({ done: false }, 1000, 5000), "working");
  assert.equal(sessionState({ done: true }, 1000, 5000), "complete");
  assert.equal(sessionState({ done: false }, 1000, 60_000), "idle");
});

test("villages match by root, subdirectory and worktree; deepest wins", () => {
  const dirs = [
    { villageId: "a", path: "/w/repo", branch: "main" },
    { villageId: "a", path: "/w/repo-wt", branch: "feat" },
    { villageId: "b", path: "/w/repo/packages/x" },
  ];
  assert.equal(matchVillageDirectory("/w/repo", dirs)?.villageId, "a");
  assert.equal(matchVillageDirectory("/w/repo-wt/src", dirs)?.branch, "feat");
  assert.equal(matchVillageDirectory("/w/repo/packages/x/y", dirs)?.villageId, "b");
  assert.equal(matchVillageDirectory("/w/repository", dirs), undefined);
  assert.equal(matchVillageDirectory("/elsewhere", dirs), undefined);
});

test("tailer: replays existing data silently, emits live activity, survives partial and bad lines", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitkeep-tail-"));
  await mkdir(dir, { recursive: true });
  const file = join(dir, "s1.jsonl");
  const line = (value: unknown) => `${j(value)}\n`;
  await writeFile(file, line({ cwd: "/w/repo", type: "user", timestamp: "2026-01-01T00:00:00Z" }));
  const tailer = new Tailer({
    harness: "claude",
    list: async () => [{ path: file, sessionId: "s1" }, { path: join(dir, "missing.jsonl"), sessionId: "gone" }],
    reduce: reduceClaudeLine,
  });
  const now = Date.now();
  const first = await tailer.poll(now);
  assert.deepEqual(first.map((record) => record.kind), ["spawn"]);
  assert.equal(first[0].cwd, "/w/repo");
  const partial = j({ cwd: "/w/repo", type: "assistant", message: { id: "m", model: "m1", content: [{ type: "tool_use", name: "Read" }] } });
  await appendFile(file, `garbage\n${partial.slice(0, 20)}`);
  assert.deepEqual(await tailer.poll(now), []);
  await appendFile(file, `${partial.slice(20)}\n`);
  const live = await tailer.poll(now);
  assert.deepEqual(live.map((record) => [record.kind, record.toolName]), [["tool", "Read"]]);
  const sessions = tailer.sessions(Date.now());
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].state, "working");
  assert.equal(sessions[0].toolName, "Read");
  const old = new Date(Date.now() - 3_600_000);
  await utimes(file, old, old);
  await tailer.poll(Date.now());
  assert.equal(tailer.sessions(Date.now()).length, 0);
});

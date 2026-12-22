import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Harness } from "./types.js";
import { detectDirectory, home, listDir } from "./files.js";
import { Tailer, addTokens, finishTurn, parseJson, parseTime, rec, str, num, startTool, touch, type TailAccum, type TailEvent, type TailFile } from "./tail.js";
import { safeLogContent } from "../privacy.js";

const MODEL = /^[\w./:@+-]{1,160}$/;

/** Reduces Copilot CLI events to activity and redacted assistant/tool details. */
export function reduceCopilotCliLine(acc: TailAccum, line: string): TailEvent[] {
  const entry = parseJson(line);
  if (!entry) return [];
  const type = str(entry.type) ?? "";
  const data = rec(entry.data);
  const ts = parseTime(entry.timestamp) ?? Date.now();
  if (entry.timestamp !== undefined) touch(acc, ts);
  const events: TailEvent[] = [];

  if (type === "session.start" || type === "session.resume") {
    const cwd = str(rec(data.context).cwd);
    if (cwd) acc.cwd = cwd;
    const model = str(data.selectedModel);
    if (model && MODEL.test(model)) acc.model = { providerID: "github-copilot", id: model };
  } else if (type === "user.message") {
    acc.done = false;
    const message = rec(data.message);
    const content = safeLogContent(str(data.content) ?? str(data.message) ?? str(message.text));
    if (content) events.push({ kind: "output", ts, summary: "user prompt", content });
  } else if (type === "assistant.turn_start") {
    acc.done = false;
    acc.scratch.hasTools = false;
  } else if (type === "assistant.message") {
    acc.scratch.hasTools = Array.isArray(data.toolRequests) && data.toolRequests.length > 0;
    const model = str(data.model);
    if (model && MODEL.test(model)) acc.model = { providerID: "github-copilot", id: model };
    const message = rec(data.message);
    const content = safeLogContent(str(data.content) ?? str(data.message) ?? str(message.text) ?? str(message.content));
    if (content) events.push({ kind: "output", ts, activity: "writing", summary: "agent output", content });
  } else if (type === "tool.execution_start") {
    events.push(startTool(acc, data.toolName, ts, data.arguments ?? data.input ?? data.command));
  } else if (type === "tool.execution_complete" || type === "tool.execution_end") {
    const content = safeLogContent(data.result ?? data.output);
    if (content) events.push({ kind: "output", ts, summary: "tool output", content });
  } else if (/^assistant\.(?:reasoning|thinking|thought)$/.test(type)) {
    const content = safeLogContent(data.thinking ?? data.reasoning ?? data.content ?? data.text);
    if (content) events.push({ kind: "output", ts, activity: "thinking", summary: "agent thinking", content });
  } else if (type === "subagent.started") {
    events.push(startTool(acc, "task", ts));
  } else if (/^subagent\.(?:message|output|complete|completed|finished)$/.test(type)) {
    const content = safeLogContent(data.response ?? data.output ?? data.result ?? data.message ?? data.text);
    if (content) events.push({ kind: "output", ts, summary: "subagent response", content });
  } else if (type === "session.usage_record") {
    const usage = rec(data.usage);
    addTokens(acc, { input: num(usage.inputTokens), output: num(usage.outputTokens), cacheRead: num(usage.cacheReadTokens), cacheWrite: num(usage.cacheWriteTokens), reasoning: num(usage.reasoningTokens) });
    const model = str(usage.model);
    if (model && MODEL.test(model)) acc.model = { providerID: "github-copilot", id: model };
  } else if (type === "assistant.turn_end") {
    // A turn that requested tools is followed by another turn; only the last one completes the task.
    if (acc.scratch.hasTools) acc.done = false;
    else events.push(finishTurn(acc, ts));
  } else if (type === "session.shutdown" || type === "abort") {
    finishTurn(acc, ts);
  }
  return events;
}

export function parseWorkspaceYaml(text: string): { title?: string; cwd?: string } {
  const field = (name: string) => text.match(new RegExp(`^${name}:\\s*(.+)$`, "m"))?.[1]?.trim().replace(/^["']|["']$/g, "");
  return { title: field("name")?.slice(0, 120), cwd: field("cwd") };
}

async function listCopilotFiles(): Promise<TailFile[]> {
  const root = join(home(), ".copilot", "session-state");
  const files: TailFile[] = [];
  for (const entry of await listDir(root)) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    files.push({
      path: join(dir, "events.jsonl"),
      sessionId: entry.name,
      loadMeta: async () => parseWorkspaceYaml(await readFile(join(dir, "workspace.yaml"), "utf8")),
    });
  }
  return files;
}

export function createCopilotCliHarness(): Harness {
  const tailer = new Tailer({ harness: "copilot-cli", list: listCopilotFiles, reduce: reduceCopilotCliLine });
  return {
    id: "copilot-cli",
    label: "Copilot CLI",
    capabilities: { permissions: false, dispatch: false },
    detect: () => detectDirectory(join(home(), ".copilot", "session-state"), "Reading ~/.copilot/session-state", "~/.copilot/session-state not found"),
    poll: (now) => tailer.poll(now),
    sessions: (now) => tailer.sessions(now),
  };
}

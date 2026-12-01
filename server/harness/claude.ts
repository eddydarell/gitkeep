import { join } from "node:path";
import type { Harness } from "./types.js";
import { detectDirectory, home, listDir } from "./files.js";
import { Tailer, addTokens, finishTurn, parseJson, parseTime, rec, str, num, startTool, touch, type TailAccum, type TailEvent, type TailFile } from "./tail.js";

/** Reduces one line of a Claude Code transcript. Prompt and output text are never read. */
export function reduceClaudeLine(acc: TailAccum, line: string): TailEvent[] {
  const entry = parseJson(line);
  if (!entry) return [];
  const ts = parseTime(entry.timestamp) ?? Date.now();
  const events: TailEvent[] = [];
  const cwd = str(entry.cwd);
  if (cwd) acc.cwd = cwd;
  const title = str(entry.aiTitle) ?? str(entry.customTitle) ?? (entry.type === "summary" ? str(entry.summary) : undefined);
  if (title) acc.title = title.slice(0, 120);
  if (entry.timestamp !== undefined) touch(acc, ts);

  if (entry.type === "assistant") {
    const message = rec(entry.message);
    const model = str(message.model);
    if (model && model !== "<synthetic>" && /^[\w./:@+-]{1,160}$/.test(model)) acc.model = { providerID: "anthropic", id: model };
    const usage = rec(message.usage);
    const messageId = str(message.id);
    if (Object.keys(usage).length && messageId) {
      // A message is written once per content block with identical usage; count it once.
      const previous = acc.scratch.lastUsage as { id: string; tokens: Parameters<typeof addTokens>[1] } | undefined;
      if (previous && previous.id === messageId) {
        addTokens(acc, { input: -(previous.tokens.input ?? 0), output: -(previous.tokens.output ?? 0), cacheRead: -(previous.tokens.cacheRead ?? 0), cacheWrite: -(previous.tokens.cacheWrite ?? 0) });
      }
      const tokens = { input: num(usage.input_tokens), output: num(usage.output_tokens), cacheRead: num(usage.cache_read_input_tokens), cacheWrite: num(usage.cache_creation_input_tokens) };
      addTokens(acc, tokens);
      acc.scratch.lastUsage = { id: messageId, tokens };
    }
    acc.done = false;
    const blocks = Array.isArray(message.content) ? message.content : [];
    for (const block of blocks) {
      const item = rec(block);
      if (item.type === "tool_use") events.push(startTool(acc, item.name, ts));
    }
    if (message.stop_reason === "end_turn" || message.stop_reason === "stop_sequence") events.push(finishTurn(acc, ts));
  } else if (entry.type === "user") {
    acc.done = false;
  } else if (entry.type === "system" && entry.subtype === "turn_duration") {
    events.push(finishTurn(acc, ts));
  }
  return events;
}

async function listClaudeFiles(): Promise<TailFile[]> {
  const root = join(home(), ".claude", "projects");
  const files: TailFile[] = [];
  for (const project of await listDir(root)) {
    if (!project.isDirectory()) continue;
    const dir = join(root, project.name);
    for (const entry of await listDir(dir)) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        files.push({ path: join(dir, entry.name), sessionId: entry.name.slice(0, -6) });
      } else if (entry.isDirectory()) {
        for (const sub of await listDir(join(dir, entry.name, "subagents"))) {
          if (sub.isFile() && sub.name.endsWith(".jsonl")) {
            files.push({ path: join(dir, entry.name, "subagents", sub.name), sessionId: sub.name.slice(0, -6), parentSessionId: entry.name });
          }
        }
      }
    }
  }
  return files;
}

export function createClaudeHarness(): Harness {
  const tailer = new Tailer({ harness: "claude", list: listClaudeFiles, reduce: reduceClaudeLine });
  return {
    id: "claude",
    label: "Claude Code",
    capabilities: { permissions: false, dispatch: false },
    detect: () => detectDirectory(join(home(), ".claude", "projects"), "Reading ~/.claude/projects", "~/.claude/projects not found"),
    poll: (now) => tailer.poll(now),
    sessions: (now) => tailer.sessions(now),
  };
}

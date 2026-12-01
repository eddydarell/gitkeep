import { join } from "node:path";
import type { Harness } from "./types.js";
import { detectDirectory, home, listDir } from "./files.js";
import { Tailer, addTokens, emptyTokens, finishTurn, parseJson, parseTime, rec, str, num, startTool, touch, type TailAccum, type TailEvent, type TailFile } from "./tail.js";

/** Reduces one line of a Codex rollout. Prompt, argument and output text are never read. */
export function reduceCodexLine(acc: TailAccum, line: string): TailEvent[] {
  const entry = parseJson(line);
  if (!entry) return [];
  const ts = parseTime(entry.timestamp) ?? Date.now();
  if (entry.timestamp !== undefined) touch(acc, ts);
  const payload = rec(entry.payload);
  const events: TailEvent[] = [];

  if (entry.type === "session_meta") {
    const cwd = str(payload.cwd);
    if (cwd) acc.cwd = cwd;
    const source = rec(payload.source);
    const spawn = rec(rec(source.subagent).thread_spawn);
    const parent = str(spawn.parent_thread_id);
    if (parent) acc.parentSessionId = parent;
    const role = str(payload.agent_role) ?? str(spawn.agent_role);
    if (role && /^[a-z0-9 _.-]{1,40}$/i.test(role)) acc.role = role;
  } else if (entry.type === "turn_context") {
    const cwd = str(payload.cwd);
    if (cwd) acc.cwd = cwd;
    const model = str(payload.model);
    if (model && /^[\w./:@+-]{1,160}$/.test(model)) acc.model = { providerID: "openai", id: model };
  } else if (entry.type === "response_item") {
    const kind = str(payload.type);
    if (kind === "function_call" || kind === "custom_tool_call") events.push(startTool(acc, payload.name, ts));
    else if (kind === "local_shell_call") events.push(startTool(acc, "shell", ts));
  } else if (entry.type === "event_msg") {
    const kind = str(payload.type);
    if (kind === "task_started" || kind === "turn_started" || kind === "user_message") acc.done = false;
    else if (kind === "task_complete" || kind === "turn_complete") events.push(finishTurn(acc, ts));
    else if (kind === "turn_aborted") finishTurn(acc, ts);
    else if (kind === "token_count") {
      const total = rec(rec(payload.info).total_token_usage);
      if (Object.keys(total).length) {
        const cached = num(total.cached_input_tokens);
        // Totals are cumulative; replace rather than add.
        acc.tokens = emptyTokens();
        addTokens(acc, { input: Math.max(0, num(total.input_tokens) - cached), output: num(total.output_tokens), reasoning: num(total.reasoning_output_tokens), cacheRead: cached });
      }
    }
  }
  return events;
}

async function listCodexFiles(): Promise<TailFile[]> {
  const root = join(home(), ".codex", "sessions");
  const files: TailFile[] = [];
  const now = new Date();
  // Only today's and yesterday's folders can hold sessions active within the recency window.
  const days = [now, new Date(now.getTime() - 86_400_000)].map((day) =>
    join(root, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")));
  for (const dir of days) {
    for (const entry of await listDir(dir)) {
      const match = entry.name.match(/^rollout-.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
      if (entry.isFile() && match) files.push({ path: join(dir, entry.name), sessionId: match[1] });
    }
  }
  return files;
}

export function createCodexHarness(): Harness {
  const tailer = new Tailer({ harness: "codex", list: listCodexFiles, reduce: reduceCodexLine });
  return {
    id: "codex",
    label: "Codex",
    capabilities: { permissions: false, dispatch: false },
    detect: () => detectDirectory(join(home(), ".codex", "sessions"), "Reading ~/.codex/sessions", "~/.codex/sessions not found"),
    poll: (now) => tailer.poll(now),
    sessions: (now) => tailer.sessions(now),
  };
}

import { open, stat } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import type { AgentActivity, AgentState, HarnessId, ModelIdentity, TokenCounts } from "../../src/types.js";
import { activityForTool } from "../../src/activity.js";
import { safeLogContent, safeToolName } from "../privacy.js";
import type { ActivityRecord, HarnessSession } from "./types.js";

export const WORKING_WINDOW_MS = 20_000;
export const RECENT_WINDOW_MS = 10 * 60_000;
const MAX_FULL_READ = 8 * 1024 * 1024;
const TAIL_READ = 1024 * 1024;
const HEAD_READ = 64 * 1024;

export const emptyTokens = (): TokenCounts => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });

/** What a line reducer accumulates about one session. Only ids, names and counts: never prompt or output text. */
export interface TailAccum {
  sessionId: string;
  cwd?: string;
  title?: string;
  model?: ModelIdentity;
  tokens: TokenCounts;
  parentSessionId?: string;
  role?: string;
  toolName?: string;
  activity?: AgentActivity;
  /** The last turn has finished. */
  done: boolean;
  /** Epoch milliseconds of the newest timestamped line. */
  lastEventAt: number;
  /** Free slot for adapter bookkeeping. */
  scratch: Record<string, unknown>;
}

export interface TailEvent {
  kind: "tool" | "complete" | "output";
  ts: number;
  toolName?: string;
  activity?: AgentActivity;
  summary?: string;
  content?: string;
}

export type Reducer = (acc: TailAccum, line: string) => TailEvent[];

export interface TailFile {
  path: string;
  sessionId: string;
  parentSessionId?: string;
  cwd?: string;
  /** Loaded once when the file is first seen, for data that lives outside the log (titles, workspace folders). */
  loadMeta?: () => Promise<{ title?: string; cwd?: string }>;
}

export const newAccum = (sessionId: string): TailAccum => ({
  sessionId, tokens: emptyTokens(), done: false, lastEventAt: 0, scratch: {},
});

export function parseJson(line: string): Record<string, unknown> | null {
  if (!line || line.length > 4_000_000) return null;
  try {
    const value = JSON.parse(line);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export const rec = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
export const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
export const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function parseTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? undefined : ms;
  }
  return undefined;
}

export function touch(acc: TailAccum, ts: number | undefined) {
  if (ts !== undefined && ts > acc.lastEventAt) acc.lastEventAt = ts;
}

/** Folds provider-specific tool names (read_file, copilot_applyPatch, run_in_terminal...) into the shared activity vocabulary. */
export function activityForHarnessTool(name: string | undefined): AgentActivity {
  if (!name) return "working";
  const snake = name.replace(/^copilot_/, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  const direct = activityForTool(snake);
  if (direct !== "working") return direct;
  if (/web|fetch|browse/.test(snake)) return "web";
  if (/terminal|bash|shell|exec|command/.test(snake)) return "shell";
  if (/patch|replace|edit|write|create|insert|delete|rename/.test(snake)) return "editing";
  if (/read|view|list|find|grep|glob|search|open/.test(snake)) return "reading";
  if (/task|agent/.test(snake)) return "subagent";
  if (/todo|plan/.test(snake)) return "todo";
  return "working";
}

/** Records a tool call on the session and returns the matching event. */
export function startTool(acc: TailAccum, rawName: unknown, ts: number, rawInput?: unknown): TailEvent {
  const name = safeToolName(rawName);
  const activity = activityForHarnessTool(name);
  const content = safeLogContent(rawInput);
  acc.done = false;
  acc.toolName = name;
  acc.activity = activity;
  return {
    kind: "tool", ts, toolName: name, activity, content,
    ...(content ? { summary: activity === "shell" ? "shell command" : "tool input" } : {}),
  };
}

export function finishTurn(acc: TailAccum, ts: number): TailEvent {
  acc.done = true;
  acc.toolName = undefined;
  acc.activity = "idle";
  return { kind: "complete", ts };
}

export function addTokens(acc: TailAccum, add: Partial<TokenCounts>) {
  acc.tokens = {
    input: acc.tokens.input + (add.input ?? 0),
    output: acc.tokens.output + (add.output ?? 0),
    reasoning: acc.tokens.reasoning + (add.reasoning ?? 0),
    cacheRead: acc.tokens.cacheRead + (add.cacheRead ?? 0),
    cacheWrite: acc.tokens.cacheWrite + (add.cacheWrite ?? 0),
  };
}

export function sessionState(acc: Pick<TailAccum, "done">, lastWriteAt: number, now: number): AgentState {
  if (now - lastWriteAt >= WORKING_WINDOW_MS) return "idle";
  return acc.done ? "complete" : "working";
}

interface FileState {
  file: TailFile;
  offset: number;
  remainder: string;
  decoder: StringDecoder;
  acc: TailAccum;
  mtimeMs: number;
  spawned: boolean;
}

export interface TailerOptions {
  harness: HarnessId;
  list: () => Promise<TailFile[]>;
  reduce: Reducer;
  label?: string;
  recentMs?: number;
}

/**
 * Follows append-only session logs. Each poll reads only the bytes added since the last one, hands
 * complete lines to the reducer, and never throws: missing directories and malformed lines are skipped.
 */
export class Tailer {
  private states = new Map<string, FileState>();
  private firstPoll = true;
  /** Stale files seen but not read; if one is written again its history is replayed silently. */
  private stale = new Map<string, number>();
  private readonly recentMs: number;

  constructor(private readonly options: TailerOptions) {
    this.recentMs = options.recentMs ?? RECENT_WINDOW_MS;
  }

  async poll(now = Date.now()): Promise<ActivityRecord[]> {
    const records: ActivityRecord[] = [];
    let files: TailFile[] = [];
    try { files = await this.options.list(); } catch { files = []; }
    const seen = new Set<string>();
    const replay = this.firstPoll;
    for (const file of files) {
      try {
        seen.add(file.path);
        const info = await stat(file.path);
        let state = this.states.get(file.path);
        let silent = replay;
        if (!state) {
          if (now - info.mtimeMs > this.recentMs) {
            this.stale.set(file.path, info.mtimeMs);
            continue;
          }
          if (this.stale.has(file.path)) { silent = true; this.stale.delete(file.path); }
          const meta = await file.loadMeta?.().catch(() => undefined);
          const acc = newAccum(file.sessionId);
          acc.parentSessionId = file.parentSessionId;
          acc.cwd = file.cwd ?? meta?.cwd;
          acc.title = meta?.title;
          state = { file, offset: 0, remainder: "", decoder: new StringDecoder("utf8"), acc, mtimeMs: info.mtimeMs, spawned: false };
          this.states.set(file.path, state);
        }
        if (info.size < state.offset) { state.offset = 0; state.remainder = ""; state.decoder = new StringDecoder("utf8"); }
        state.mtimeMs = info.mtimeMs;
        if (info.size > state.offset) {
          const events = await this.readNew(state, info.size);
          if (!silent) records.push(...events.map((event) => this.record(state, event)));
        }
        if (!state.spawned) {
          state.spawned = true;
          if (!silent || now - info.mtimeMs <= this.recentMs) {
            records.push({ harness: this.options.harness, sessionId: state.acc.sessionId, cwd: state.acc.cwd ?? "", kind: "spawn", ts: state.acc.lastEventAt || info.mtimeMs });
          }
        }
      } catch {
        // unreadable or vanished file: ignore until the next poll
      }
    }
    for (const key of [...this.states.keys()]) if (!seen.has(key)) this.states.delete(key);
    for (const key of [...this.stale.keys()]) if (!seen.has(key)) this.stale.delete(key);
    this.firstPoll = false;
    return records;
  }

  sessions(now = Date.now()): HarnessSession[] {
    const result: HarnessSession[] = [];
    for (const state of this.states.values()) {
      const lastWrite = state.mtimeMs;
      if (now - lastWrite > this.recentMs) continue;
      const { acc } = state;
      const current = sessionState(acc, lastWrite, now);
      const running = current === "working";
      result.push({
        harness: this.options.harness,
        sessionId: acc.sessionId,
        cwd: acc.cwd ?? "",
        title: acc.title,
        model: acc.model,
        tokens: acc.tokens.input || acc.tokens.output || acc.tokens.cacheRead || acc.tokens.cacheWrite ? { ...acc.tokens } : undefined,
        state: current,
        toolName: running ? acc.toolName : undefined,
        activity: running ? acc.activity ?? "working" : "idle",
        parentSessionId: acc.parentSessionId,
        role: acc.role,
        lastActivityAt: lastWrite,
      });
    }
    return result;
  }

  private record(state: FileState, event: TailEvent): ActivityRecord {
    return {
      harness: this.options.harness, sessionId: state.acc.sessionId, cwd: state.acc.cwd ?? "",
      kind: event.kind, ts: event.ts, toolName: event.toolName, parentSessionId: state.acc.parentSessionId, activity: event.activity,
      summary: event.summary, content: event.content,
    };
  }

  private async readNew(state: FileState, size: number): Promise<TailEvent[]> {
    const handle = await open(state.file.path, "r");
    const events: TailEvent[] = [];
    try {
      const feed = (text: string) => {
        const lines = (state.remainder + text).split("\n");
        state.remainder = lines.pop() ?? "";
        for (const line of lines) {
          try { events.push(...this.options.reduce(state.acc, line)); } catch { /* malformed line */ }
        }
      };
      if (state.offset === 0 && size > MAX_FULL_READ) {
        // Huge log: take the leading lines (session metadata) and the newest megabyte.
        const head = Buffer.alloc(HEAD_READ);
        const headRead = await handle.read(head, 0, HEAD_READ, 0);
        const headText = head.toString("utf8", 0, headRead.bytesRead);
        const lastNewline = headText.lastIndexOf("\n");
        if (lastNewline > 0) feed(headText.slice(0, lastNewline + 1));
        state.remainder = "";
        const start = size - TAIL_READ;
        const window = Buffer.alloc(TAIL_READ);
        const read = await handle.read(window, 0, TAIL_READ, start);
        const newline = window.indexOf(10);
        const skip = newline >= 0 ? newline + 1 : read.bytesRead;
        state.decoder = new StringDecoder("utf8");
        feed(state.decoder.write(window.subarray(skip, read.bytesRead)));
        state.offset = start + read.bytesRead;
        return events;
      }
      const buffer = Buffer.alloc(size - state.offset);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, state.offset);
      state.offset += bytesRead;
      feed(state.decoder.write(buffer.subarray(0, bytesRead)));
    } finally {
      await handle.close();
    }
    return events;
  }
}

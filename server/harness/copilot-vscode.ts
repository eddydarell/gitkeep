import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Harness } from "./types.js";
import { detectDirectory, listDir, vscodeUserDirectory } from "./files.js";
import { Tailer, finishTurn, parseJson, parseTime, rec, str, startTool, touch, type TailAccum, type TailEvent, type TailFile } from "./tail.js";
import { safeLogContent } from "../privacy.js";

function responseText(value: unknown, kinds = /markdown|text|message/i): string | undefined {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((item) => {
    const part = rec(item);
    const kind = str(part.kind) ?? str(part.type) ?? "";
    const text = typeof part.value === "string" ? part.value : typeof part.text === "string" ? part.text : undefined;
    return text && kinds.test(kind) ? [text] : [];
  }).join("\n") || undefined;
}

function requestText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  const request = rec(value);
  return str(request.text) ?? str(request.value) ?? str(request.message);
}

/**
 * Reduces one line of a VS Code chat session log (a JSON patch stream: kind 0 snapshot, 1 set, 2 append).
 * Prompts, assistant text and thinking are read only from their corresponding request fields.
 */
export function reduceVscodeChatLine(acc: TailAccum, line: string): TailEvent[] {
  const entry = parseJson(line);
  if (!entry) return [];
  const events: TailEvent[] = [];
  const path = Array.isArray(entry.k) ? entry.k : [];
  const kind = entry.kind;
  let ts = Date.now();

  if (kind === 1 && path[0] === "customTitle" && typeof entry.v === "string") {
    acc.title = entry.v.slice(0, 120);
    return events;
  }
  const requests = kind === 0 ? rec(entry.v).requests : kind === 2 && path.length === 1 && path[0] === "requests" ? entry.v : undefined;
  if (Array.isArray(requests)) {
    for (const [requestIndex, item] of requests.entries()) {
      const request = rec(item);
      ts = parseTime(request.timestamp) ?? ts;
      touch(acc, ts);
      const model = str(request.modelId);
      if (model && /^[\w./:@+-]{1,160}$/.test(model)) {
        const [provider, ...rest] = model.includes("/") ? model.split("/") : ["copilot", model];
        acc.model = { providerID: provider, id: rest.join("/") || model };
      }
      if (kind === 2) acc.done = false;
      const response = Array.isArray(request.response) ? request.response : [];
      const tools = new Set([...JSON.stringify(response).matchAll(/"toolId":"([^"]{1,60})"/g)].map((match) => match[1]));
      const requestKey = str(request.requestId) ?? String(request.timestamp ?? requestIndex);
      const loggedPrompts = acc.scratch.vscodeLoggedPrompts instanceof Set ? acc.scratch.vscodeLoggedPrompts as Set<string> : new Set<string>();
      if (!loggedPrompts.has(requestKey)) {
        const content = safeLogContent(requestText(request.message));
        if (content) events.push({ kind: "output", ts, summary: "user prompt", content });
        loggedPrompts.add(requestKey);
        acc.scratch.vscodeLoggedPrompts = loggedPrompts;
      }
      const loggedTools = acc.scratch.vscodeLoggedTools instanceof Set ? acc.scratch.vscodeLoggedTools as Set<string> : new Set<string>();
      for (const tool of tools) {
        const toolKey = `${requestKey}:${tool}`;
        if (requestKey && loggedTools.has(toolKey)) continue;
        const detail = response.map(rec).find((part) => part.toolId === tool);
        events.push(startTool(acc, tool, ts, detail?.arguments ?? detail?.input ?? detail?.command));
        if (requestKey) loggedTools.add(toolKey);
      }
      acc.scratch.vscodeLoggedTools = loggedTools;
      if (request.result && kind === 2) {
        const logged = acc.scratch.vscodeLoggedResponses instanceof Set ? acc.scratch.vscodeLoggedResponses as Set<string> : new Set<string>();
        if (requestKey && !logged.has(requestKey)) {
          const content = safeLogContent(responseText(request.response));
          if (content) events.push({ kind: "output", ts, activity: "writing", summary: "agent output", content });
          logged.add(requestKey);
          acc.scratch.vscodeLoggedResponses = logged;
        }
        const thoughts = acc.scratch.vscodeLoggedThoughts instanceof Set ? acc.scratch.vscodeLoggedThoughts as Set<string> : new Set<string>();
        if (requestKey && !thoughts.has(requestKey)) {
          const content = safeLogContent(responseText(request.response, /thinking|reasoning/i));
          if (content) events.push({ kind: "output", ts, activity: "thinking", summary: "agent thinking", content });
          thoughts.add(requestKey);
          acc.scratch.vscodeLoggedThoughts = thoughts;
        }
        events.push(finishTurn(acc, ts));
      }
    }
  } else if (kind === 1 && path[0] === "requests" && path.at(-1) === "result") {
    events.push(finishTurn(acc, ts));
  } else if (kind === 2 || kind === 1) {
    // Streaming response parts for the newest request: surface tool ids.
    if (path[0] === "requests") {
      acc.done = false;
      for (const match of line.matchAll(/"toolId":"([^"]{1,60})"/g)) events.push(startTool(acc, match[1], ts));
    }
  }
  return events;
}

export function folderFromWorkspaceJson(text: string): string | undefined {
  const folder = str(rec(parseJson(text)).folder);
  if (!folder?.startsWith("file://")) return undefined;
  try { return fileURLToPath(folder); } catch { return undefined; }
}

async function listVscodeFiles(): Promise<TailFile[]> {
  const root = join(vscodeUserDirectory(), "workspaceStorage");
  const files: TailFile[] = [];
  for (const workspace of await listDir(root)) {
    if (!workspace.isDirectory()) continue;
    const dir = join(root, workspace.name);
    const sessions = await listDir(join(dir, "chatSessions"));
    for (const entry of sessions) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      files.push({
        path: join(dir, "chatSessions", entry.name),
        sessionId: entry.name.slice(0, -6),
        loadMeta: async () => ({ cwd: folderFromWorkspaceJson(await readFile(join(dir, "workspace.json"), "utf8")) }),
      });
    }
  }
  return files;
}

export function createCopilotVscodeHarness(): Harness {
  const tailer = new Tailer({ harness: "copilot-vscode", list: listVscodeFiles, reduce: reduceVscodeChatLine });
  return {
    id: "copilot-vscode",
    label: "VS Code Copilot Chat",
    capabilities: { permissions: false, dispatch: false },
    detect: () => detectDirectory(join(vscodeUserDirectory(), "workspaceStorage"), "Reading VS Code chat sessions", "VS Code workspace storage not found"),
    poll: (now) => tailer.poll(now),
    sessions: (now) => tailer.sessions(now),
  };
}

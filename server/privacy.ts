import type { Agent } from "../src/types.js";

const SECRET_NAMES = "(?:password|passwd|passphrase|secret(?:[_ -]?access[_ -]?key)?|api[_ -]?key|client[_ -]?secret|access[_ -]?key(?:[_ -]?id)?|access[_ -]?token|refresh[_ -]?token|authorization|auth|private[_ -]?key|credential|credentials|cookie|token)";
const SECRET_FIELD = new RegExp(`(?:^|[_-])${SECRET_NAMES}(?:$|[_-])`, "i");
const SECRET_ASSIGNMENT = new RegExp(`(^|[^A-Za-z0-9])(${SECRET_NAMES}\\s*[:=]\\s*)(?:"[^"]*"|'[^']*'|[^\\s,;&}]+)`, "gi");
const SECRET_OPTION = new RegExp(`(--?${SECRET_NAMES}(?:=|\\s+))(?:"[^"]*"|'[^']*'|[^\\s]+)`, "gi");
const KNOWN_SECRET = /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test|proj)_[A-Za-z0-9]{16,}|gsk_[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g;
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi;
const MAX_LOG_CONTENT = 12_000;

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    if (depth < 8 && /^\s*[\[{]/.test(value)) {
      try { return JSON.stringify(scrubValue(JSON.parse(value), depth + 1)); } catch { /* retain scrubbed text */ }
    }
    return redactLogText(value);
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => scrubValue(item, depth + 1));
  if (value && typeof value === "object" && depth < 8) {
    return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [
      key,
      SECRET_FIELD.test(key) ? "[REDACTED]" : scrubValue(item, depth + 1),
    ]));
  }
  return value;
}

function redactLogText(value: string) {
  return value
    .replace(PRIVATE_KEY, "[REDACTED PRIVATE KEY]")
    .replace(/(\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/-]{8,}={0,2}/gi, "$1[REDACTED]")
    .replace(/(\bhttps?:\/\/[^/\s:@]+:)[^@\s]+(@)/gi, "$1[REDACTED]$2")
    .replace(SECRET_OPTION, "$1[REDACTED]")
    .replace(SECRET_ASSIGNMENT, "$1$2[REDACTED]")
    .replace(KNOWN_SECRET, "[REDACTED]");
}

/** Redacts likely credentials and bounds text before it is kept in the local Chronicle. */
export function safeLogContent(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === "string") {
    text = scrubValue(value) as string;
  } else {
    try { text = JSON.stringify(scrubValue(value)); } catch { return undefined; }
  }
  if (!text) return undefined;
  return text.length > MAX_LOG_CONTENT ? `${text.slice(0, MAX_LOG_CONTENT - 16)}\n… [truncated]` : text;
}

export function safeToolName(value: unknown): string | undefined {
  const tool = typeof value === "string" ? value : "";
  return /^[a-z0-9_.-]{1,40}$/i.test(tool) ? tool : undefined;
}

export function reconciledAgentState(running: boolean | undefined, permission: boolean, previous?: Agent["state"]): Agent["state"] {
  return permission ? "attention" : running === undefined ? previous ?? "complete" : running ? "working" : "complete";
}

export function stateForEvent(type: string): Agent["state"] | null {
  if (type.includes("permission.asked") || type.includes("form.created")) return "attention";
  if (type.includes("execution.started") || type.includes("tool.called") ||
      type.includes("tool.input.started") || type.includes("skill.activated") || type.includes("permission.replied") ||
      type.includes("form.replied") || type.includes("form.cancelled")) return "working";
  if (type.includes("execution.succeeded") || type.includes("execution.failed") ||
      type.includes("execution.interrupted") || type.includes("session.idle")) return "complete";
  if (type.includes("tool.success") || type.includes("tool.failed")) return "working";
  if (type.includes("step.started") || type.includes("reasoning.started")) return "thinking";
  return null;
}

export function safeEventSummary(type: string): string {
  return type.replace(/^session\./, "").replaceAll(".", " ").slice(0, 100);
}

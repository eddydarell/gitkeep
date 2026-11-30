import type { Agent, AgentActivity } from "./types.js";

const READING = new Set(["read", "grep", "glob", "list", "ls", "find", "codesearch", "lsp", "view", "search", "open"]);
const EDITING = new Set(["edit", "write", "patch", "apply_patch", "applypatch", "multiedit", "create", "delete", "move"]);
const SHELL = new Set(["bash", "shell", "command", "exec", "run", "terminal", "pty"]);
const WEB = new Set(["webfetch", "websearch", "fetch", "browse", "browser", "web", "http"]);
const TODO = new Set(["todowrite", "todoread", "todo", "plan"]);
const SUBAGENT = new Set(["task", "subagent", "agent", "delegate"]);

/** Maps a (validated) tool name to what the agent is visibly doing. Only names are used, never arguments. */
export function activityForTool(toolName: string | undefined): AgentActivity {
  if (!toolName) return "working";
  const lower = toolName.toLowerCase();
  const last = lower.split(/[.]/).at(-1) ?? lower;
  if (/(?:^|[._-])skill$/.test(lower) || last === "skill") return "skill";
  if (SUBAGENT.has(last)) return "subagent";
  if (TODO.has(last)) return "todo";
  if (SHELL.has(last)) return "shell";
  if (WEB.has(last)) return "web";
  if (EDITING.has(last)) return "editing";
  if (READING.has(last)) return "reading";
  return "working";
}

export function activityForAgent(agent: Pick<Agent, "state" | "permission" | "activity" | "toolName">): AgentActivity {
  if (agent.permission || agent.state === "attention") return "permission";
  if (agent.state === "thinking") return agent.activity && agent.activity !== "idle" && agent.activity !== "working" ? agent.activity : "thinking";
  if (agent.state === "working") {
    if (agent.activity && agent.activity !== "idle") return agent.activity;
    return activityForTool(agent.toolName);
  }
  return "idle";
}

import type { Agent, HarnessId } from "./types.js";

export const HARNESS_LABELS: Record<HarnessId, string> = {
  opencode: "OpenCode",
  claude: "Claude Code",
  codex: "Codex",
  "copilot-cli": "Copilot CLI",
  "copilot-vscode": "VS Code Copilot Chat",
};

export const HARNESS_COLORS: Record<HarnessId, string> = {
  opencode: "#8eaa77",
  claude: "#d9825b",
  codex: "#6fa8dc",
  "copilot-cli": "#a58bd6",
  "copilot-vscode": "#5a9bd5",
};

export const HARNESS_BADGES: Record<HarnessId, string> = {
  opencode: "OC",
  claude: "CC",
  codex: "CX",
  "copilot-cli": "CP",
  "copilot-vscode": "VS",
};

/** Agents without a harness predate multi-harness support and come from OpenCode. */
export const harnessOf = (agent: Pick<Agent, "harness">): HarnessId => agent.harness ?? "opencode";

export function harnessBadge(agent: Pick<Agent, "harness">) {
  const id = harnessOf(agent);
  return { id, label: HARNESS_LABELS[id], short: HARNESS_BADGES[id], color: HARNESS_COLORS[id] };
}

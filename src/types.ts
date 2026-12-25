export type AgentState = "thinking" | "working" | "idle" | "attention" | "complete";
export type EntityKind = "agent" | "villager" | "pet";

export type AgentActivity =
  | "idle"
  | "thinking"
  | "writing"
  | "reading"
  | "editing"
  | "shell"
  | "web"
  | "todo"
  | "skill"
  | "subagent"
  | "compacting"
  | "working"
  | "permission"
  | "sleeping";

export interface TokenCounts {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelIdentity {
  providerID: string;
  id: string;
}

/** A selectable OpenCode model for a quest session. */
export interface OpenCodeModelOption {
  providerID: string;
  id: string;
  name: string;
}

export interface AgentQuestionField {
  key: string;
  type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  title?: string;
  description?: string;
  required?: boolean;
  placeholder?: string;
  format?: "email" | "uri" | "date" | "date-time";
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  options?: Array<{ value: string; label: string; description?: string }>;
  custom?: boolean;
  default?: string | number | boolean | string[];
  url?: string;
}

export interface AgentQuestion {
  formId: string;
  title: string;
  fields: AgentQuestionField[];
}

export interface GitRemote {
  name: string;
  url: string;
  repository: string | null;
}

export interface Village {
  id: string;
  name: string;
  path: string;
  branch: string;
  remote: string | null;
  remotes?: GitRemote[];
  githubRemote?: string;
  dirty: boolean;
  demo?: boolean;
}

export type HarnessId = "opencode" | "claude" | "codex" | "copilot-cli" | "copilot-vscode";

export interface HarnessCapabilities {
  /** Permission requests can be answered from Gitkeep. */
  permissions: boolean;
  /** Quests can be dispatched to this harness. */
  dispatch: boolean;
}

export interface HarnessInfo {
  id: HarnessId;
  label: string;
  found: boolean;
  enabled: boolean;
  capabilities: HarnessCapabilities;
  detail?: string;
}

export interface Agent {
  id: string;
  /** Which coding-agent harness this session belongs to; absent means OpenCode. */
  harness?: HarnessId;
  name: string;
  role: string;
  state: AgentState;
  sessionId: string;
  villageId?: string;
  /** Display-only realm name for universal-mode nameplates. */
  realmName?: string;
  /** Whether the agent is visiting from another or unknown realm. */
  foreign?: boolean;
  location?: string;
  branch?: string;
  inputTokens?: number;
  outputTokens?: number;
  tokens?: TokenCounts;
  /** Cost reported by OpenCode for this session. Never mixed with the estimate. */
  reportedCostUsd?: number;
  /** Cost estimated by Gitkeep from token counts and model pricing. */
  estimatedCostUsd?: number;
  model?: ModelIdentity;
  parentSessionId?: string;
  /** The session's title as its harness names it. */
  sessionTitle?: string;
  activity?: AgentActivity;
  lastOutcome?: "success" | "failure";
  lastOutcomeAt?: number;
  toolName?: string;
  permission?: {
    requestId: string;
    action: string;
    resources: string[];
    message?: string;
  };
  question?: AgentQuestion;
  kind: EntityKind;
  color: string;
  routine?: string;
}

export interface ChronicleEntry {
  id: string;
  at: string;
  sessionId?: string;
  parentSessionId?: string;
  agentName: string;
  state: string;
  toolName?: string;
  activity?: AgentActivity;
  villageId: string;
  summary: string;
  /** Locally stored output or tool details, with best-effort credential redaction. */
  content?: string;
}

export interface UsageTotals {
  tokens: TokenCounts;
  reportedUsd: number;
  estimatedUsd: number;
}

export interface UsageSummary {
  /** Totals observed by Gitkeep since the given date, bucketed by local day. */
  today: UsageTotals;
  allTime: UsageTotals;
  trackingSince?: string;
  /** Models for which no pricing was available, so estimates exclude them. */
  unpricedModels: string[];
}

export interface SetupStatus {
  opencode: "connected" | "stopped" | "error" | "unknown";
  opencodeUrl?: string;
  gh: "available" | "unauthenticated" | "missing" | "unknown";
  notificationsEnabled?: boolean;
  message?: string;
  harnesses?: HarnessInfo[];
}

export interface Snapshot {
  mode: "demo" | "live";
  universalMode?: boolean;
  setup: SetupStatus;
  villages: Village[];
  agents: Agent[];
  chronicle: ChronicleEntry[];
  usage?: UsageSummary;
  harnesses?: HarnessInfo[];
  playbackDelayMs: number;
}

export interface GitHubIssue {
  number: number;
  title: string;
  body: string;
  state: string;
  url: string;
  labels: string[];
}

export interface GitHubProject {
  id: string;
  number: number;
  title: string;
  url: string;
  owner: string;
}

export interface GitHubProjectItem {
  id: string;
  title: string;
  type: string;
  number?: number;
  repository?: string;
  url?: string;
  body?: string;
  status?: string;
}

export interface Worktree {
  path: string;
  branch: string;
  dirty: boolean;
}

/** Facts read from a repository's git history, used for villager chatter. */
export interface RepoFacts {
  commitCount: number;
  branchCount: number;
  commitsToday: number;
  lastCommit?: { subject: string; author: string; ago: string };
  /** Most active author among the recent commits. */
  topAuthor?: { name: string; commits: number };
  firstCommitAgo?: string;
  /** The file touched by the most recent commits. */
  hotFile?: { path: string; changes: number };
}

/** One commit of a repository's history, as read from `git log`. */
export interface GitCommit {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  /** Branch, tag and HEAD decorations such as "HEAD -> main" or "tag: v1.0". */
  refs: string[];
  subject: string;
}

export interface CommitFile {
  path: string;
  /** git status letter: A added, M modified, D deleted, T type changed. */
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface CommitDetailPayload {
  commit: GitCommit & { committer: string; committedAt: string; body: string };
  files: CommitFile[];
  totals: { files: number; additions: number; deletions: number };
  truncated: boolean;
}

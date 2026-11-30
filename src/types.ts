export type AgentState = "thinking" | "working" | "idle" | "attention" | "complete";
export type EntityKind = "agent" | "villager" | "pet";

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

export interface Agent {
  id: string;
  name: string;
  role: string;
  state: AgentState;
  sessionId: string;
  villageId?: string;
  location?: string;
  branch?: string;
  inputTokens?: number;
  outputTokens?: number;
  reportedCostUsd?: number;
  toolName?: string;
  permission?: {
    requestId: string;
    action: string;
    resources: string[];
    message?: string;
  };
  kind: EntityKind;
  color: string;
  routine?: string;
}

export interface ChronicleEntry {
  id: string;
  at: string;
  sessionId?: string;
  agentName: string;
  state: string;
  toolName?: string;
  villageId: string;
  summary: string;
}

export interface SetupStatus {
  opencode: "connected" | "stopped" | "error" | "unknown";
  opencodeUrl?: string;
  gh: "available" | "unauthenticated" | "missing" | "unknown";
  notificationsEnabled?: boolean;
  message?: string;
}

export interface Snapshot {
  mode: "demo" | "live";
  setup: SetupStatus;
  villages: Village[];
  agents: Agent[];
  chronicle: ChronicleEntry[];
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
}

export interface Worktree {
  path: string;
  branch: string;
  dirty: boolean;
}

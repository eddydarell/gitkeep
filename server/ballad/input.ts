import type { Agent, ChronicleEntry, RepoFacts } from "../../src/types.js";

export interface BalladSession {
  title: string;
  agent: string;
  harness: string;
  outcome: "success" | "failure" | "ongoing";
}

export interface BalladInput {
  realm: string;
  window: { since: number; until: number };
  sessions: BalladSession[];
  counts: {
    sessionsFinished: number;
    failures: number;
    raidsRepelled: number;
    filesChanged: number;
    tools: Record<string, number>;
  };
  commits: string[];
  facts?: { commitsToday: number; commitCount: number };
}

const clean = (value: string | undefined, max: number) => (value ?? "").replace(/[\r\n\t`*_#<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"]);

export interface BalladInputOptions {
  realm?: string;
  commitSubjects?: string[];
  harness?: string;
  now?: number;
}

/** Builds the only data that may reach a language model: names, counts and commit subjects. */
export function buildBalladInput(
  entries: ChronicleEntry[],
  agents: Agent[],
  facts: RepoFacts | null | undefined,
  sinceTs: number,
  options: BalladInputOptions = {},
): BalladInput {
  const until = options.now ?? Date.now();
  const recent = entries.filter((entry) => {
    const at = Date.parse(entry.at);
    return Number.isFinite(at) && at >= sinceTs && at <= until;
  });
  const bySession = new Map<string, ChronicleEntry[]>();
  recent.forEach((entry) => {
    if (!entry.sessionId) return;
    bySession.set(entry.sessionId, [...(bySession.get(entry.sessionId) ?? []), entry]);
  });
  const tools: Record<string, number> = {};
  let failures = 0;
  let raids = 0;
  let files = 0;
  recent.forEach((entry) => {
    if (entry.toolName) {
      const kind = entry.activity && entry.activity !== "working" && entry.activity !== "idle" ? entry.activity : entry.toolName.toLowerCase();
      tools[kind] = (tools[kind] ?? 0) + 1;
      if (EDIT_TOOLS.has(entry.toolName.toLowerCase()) && /success|complete/.test(entry.summary)) files += 1;
    }
    if (/fail|error/i.test(entry.summary)) failures += 1;
    if (/raid.*(repel|defeat)|repel/i.test(entry.summary)) raids += 1;
  });

  const sessions: BalladSession[] = [];
  const seen = new Set<string>();
  const consider = (sessionId: string, agent: Agent | undefined, list: ChronicleEntry[]) => {
    if (seen.has(sessionId) || sessions.length >= 12) return;
    seen.add(sessionId);
    const last = list.at(-1);
    const failed = agent?.lastOutcome === "failure" || list.some((e) => /fail/i.test(e.summary));
    const finished = agent ? agent.state === "complete" || agent.state === "idle" : list.some((e) => e.state === "complete");
    sessions.push({
      title: clean(agent?.role || undefined, 60) || "a quest",
      agent: clean(agent?.name ?? last?.agentName, 40) || "an agent",
      harness: options.harness ?? "OpenCode",
      outcome: failed ? "failure" : finished ? "success" : "ongoing",
    });
  };
  bySession.forEach((list, id) => consider(id, agents.find((a) => a.sessionId === id), list));

  return {
    realm: clean(options.realm, 60) || "the realm",
    window: { since: sinceTs, until },
    sessions,
    counts: {
      sessionsFinished: sessions.filter((s) => s.outcome !== "ongoing").length,
      failures,
      raidsRepelled: raids,
      filesChanged: files,
      tools,
    },
    commits: (options.commitSubjects ?? []).map((s) => clean(s, 80)).filter(Boolean).slice(0, 8),
    ...(facts ? { facts: { commitsToday: facts.commitsToday, commitCount: facts.commitCount } } : {}),
  };
}

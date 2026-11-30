import type { Agent, RepoFacts, UsageSummary, Village } from "./types";
import { formatTokens, formatUsd, rollup, shortModel, totalTokens } from "./format";

export interface ChatterInput {
  village: Pick<Village, "name" | "branch" | "dirty">;
  facts?: RepoFacts | null;
  /** Everyone in the realm; only the agents are used for usage lines. */
  agents: Agent[];
  usage?: UsageSummary;
}

const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function gitLines({ village, facts }: ChatterInput): string[] {
  const lines = [
    village.dirty
      ? `We're on ${village.branch} and there are uncommitted changes. Scandalous!`
      : `We're on ${village.branch}, and the working tree is spotless.`,
  ];
  if (!facts) return lines;
  lines.push(`${facts.commitCount.toLocaleString()} commits in ${village.name}. ${facts.commitCount > 500 ? "A proper old keep." : "Still a young realm."}`);
  if (facts.branchCount > 1) lines.push(`${plural(facts.branchCount, "branch")} around here. Mind which one you stand on.`);
  if (facts.lastCommit) {
    const { subject, author, ago } = facts.lastCommit;
    lines.push(`Last commit: “${clip(subject, 58)}” by ${author}${ago ? `, ${ago}` : ""}.`);
  }
  if (facts.topAuthor && facts.topAuthor.commits > 1) lines.push(`${facts.topAuthor.name} wrote the most recent commits here (${facts.topAuthor.commits}).`);
  if (facts.firstCommitAgo) lines.push(`The very first commit landed ${facts.firstCommitAgo}.`);
  if (facts.hotFile) lines.push(`${facts.hotFile.path} has changed ${facts.hotFile.changes} times lately. Restless file.`);
  lines.push(facts.commitsToday > 0
    ? `${plural(facts.commitsToday, "commit")} landed today already.`
    : "Not a single commit today. Quiet in the scriptorium.");
  return lines;
}

function usageLines({ agents, usage }: ChatterInput): string[] {
  const party = agents.filter((agent) => agent.kind === "agent");
  const lines: string[] = [];
  if (party.length) {
    const working = party.filter((agent) => agent.state === "working" || agent.state === "thinking").length;
    lines.push(`${plural(party.length, "agent")} in the village, ${working} hard at work.`);
    const waiting = party.filter((agent) => agent.state === "attention");
    if (waiting.length) lines.push(`${waiting[0].name} is waiting for someone to approve a permission.`);
    const busy = party.find((agent) => agent.toolName);
    if (busy) lines.push(`${busy.name} is running the ${busy.toolName} tool right now.`);
    const models = new Map<string, number>();
    party.forEach((agent) => {
      const model = shortModel(agent.model);
      if (model) models.set(model, (models.get(model) ?? 0) + 1);
    });
    const topModel = [...models].sort((a, b) => b[1] - a[1])[0];
    if (topModel) lines.push(`Most of our agents run on ${topModel[0]}.`);
    const costs = rollup(party);
    if (costs.hasTokens) lines.push(`The agents have burned ${formatTokens(totalTokens(costs.tokens))} tokens in this realm.`);
  } else {
    lines.push("No agents in the village yet. Start an OpenCode session and one will walk out of the guildhall.");
  }
  if (usage) {
    const today = usage.today.reportedUsd || usage.today.estimatedUsd;
    if (today > 0) lines.push(`Today's tab for the whole kingdom: ${formatUsd(today)}.`);
    if (totalTokens(usage.today.tokens) > 0) lines.push(`${formatTokens(totalTokens(usage.today.tokens))} tokens spent today across every realm.`);
  }
  return lines;
}

function selfLines(who: Agent): string[] {
  if (who.kind !== "agent") return [];
  const lines = [`I'm ${who.name}, ${who.role.toLowerCase()}.`];
  const tokens = who.tokens ? totalTokens(who.tokens) : (who.inputTokens ?? 0) + (who.outputTokens ?? 0);
  if (tokens > 0) lines.push(`I've gone through ${formatTokens(tokens)} tokens so far.`);
  const cost = who.reportedCostUsd ?? who.estimatedCostUsd;
  if (cost !== undefined && cost > 0) lines.push(`My session has cost ${formatUsd(cost)}.`);
  if (who.toolName) lines.push(`Busy with the ${who.toolName} tool. Don't mind me.`);
  const model = shortModel(who.model);
  if (model) lines.push(`I think with ${model}.`);
  return lines;
}

const VILLAGE_LINES = [
  "Merge conflicts? Not on my watch.",
  "Lovely weather for a rebase.",
  "I never force-push. Well. Hardly ever.",
  "Have you tried turning the keep off and on again?",
  "Rumour has it the dragon hates failing tests.",
];

export const SANTA_LINES = [
  "Ho ho ho! Merry Christmas!",
  "Everyone on the nice list gets a green build!",
  "Ho ho ho! Have you been merging nicely?",
  "I checked the list twice. No failing tests!",
  "Presents for everyone! Ho ho ho!",
];

/** Everything a character in this realm might say. Facts about the repository and agent usage come first. */
export function chatterLines(input: ChatterInput, who?: Agent): string[] {
  const lines = [...(who ? selfLines(who) : []), ...gitLines(input), ...usageLines(input)];
  if (lines.length < 6) lines.push(...VILLAGE_LINES);
  return lines;
}

/** A random line that differs from the previous one when there is a choice. */
export function pickLine(lines: string[], previous?: string, random: () => number = Math.random): string | null {
  if (!lines.length) return null;
  const pool = lines.length > 1 ? lines.filter((line) => line !== previous) : lines;
  return pool[Math.floor(random() * pool.length) % pool.length];
}

/** Stand-in facts for the demo realm, which has no repository on disk. */
export const DEMO_FACTS: RepoFacts = {
  commitCount: 1284,
  branchCount: 6,
  commitsToday: 3,
  lastCommit: { subject: "fix: sleigh pathing near the well", author: "Eddy", ago: "3 hours ago" },
  topAuthor: { name: "Eddy", commits: 41 },
  firstCommitAgo: "2 years ago",
  hotFile: { path: "src/scene/VillageScene.ts", changes: 27 },
};

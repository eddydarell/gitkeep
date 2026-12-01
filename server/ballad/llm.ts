import type { BalladInput } from "./input.js";

export const MAX_LINES = 10;
export const MAX_LINE_LENGTH = 60;

/** Only names, counts and commit subjects are serialised into the prompt. */
export function buildPrompt(input: BalladInput): string {
  const data = {
    realm: input.realm,
    sessions: input.sessions.map((s) => ({ title: s.title, agent: s.agent, harness: s.harness, outcome: s.outcome })),
    sessionsFinished: input.counts.sessionsFinished,
    failures: input.counts.failures,
    raidsRepelled: input.counts.raidsRepelled,
    filesChanged: input.counts.filesChanged,
    tools: input.counts.tools,
    commits: input.commits,
  };
  return [
    "You are a whimsical medieval bard. Write a short folk ballad about the recent adventures of software agents in a fantasy realm.",
    `Write 6 to 8 short lines, each at most ${MAX_LINE_LENGTH} characters, with rhymes.`,
    "Plain text only: no markdown, no numbering, no title, no quotes, no explanations.",
    "Use only the facts below; do not invent code.",
    "Facts (JSON):",
    JSON.stringify(data),
  ].join("\n");
}

/** Cleans model output into at most 10 short plain lines. */
export function parseBalladLines(text: string): string[] {
  const lines = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```[\s\S]*?```/g, "")
    .split(/\r?\n/)
    .map((line) => line
      .replace(/^\s*(?:[-*•>]+|\d+[.)])\s+/, "")
      .replace(/^#+\s*/, "")
      .replace(/[*_`~]+/g, "")
      .replace(/["“”]/g, "").replace(/^['‘]+|['’]+$/g, "")
      .replace(/\s+/g, " ")
      .trim())
    .filter((line) => line && !/^(here(?:'s| is)|sure|ballad|verse|chorus)\b.*:$/i.test(line));
  return lines.slice(0, MAX_LINES).map((line) => {
    if (line.length <= MAX_LINE_LENGTH) return line;
    const cut = line.slice(0, MAX_LINE_LENGTH);
    const space = cut.lastIndexOf(" ");
    return (space > 30 ? cut.slice(0, space) : cut).trimEnd();
  });
}

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RepoFacts } from "../src/types.js";

const execFileAsync = promisify(execFile);

export type GitRunner = (args: string[]) => Promise<string>;

/** The most common entry in a list of lines, with how often it appears. */
export function mostFrequent(lines: string[]): { value: string; count: number } | undefined {
  const counts = new Map<string, number>();
  lines.forEach((line) => {
    const value = line.trim();
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  });
  let best: { value: string; count: number } | undefined;
  counts.forEach((count, value) => {
    if (!best || count > best.count) best = { value, count };
  });
  return best;
}

const toCount = (text: string) => {
  const value = Number.parseInt(text.trim(), 10);
  return Number.isFinite(value) && value >= 0 ? value : 0;
};

/** Reads a handful of interesting facts from a repository. Anything git cannot answer is left out. */
export async function collectFacts(run: GitRunner): Promise<RepoFacts | null> {
  const [count, authors, last, roots, files, branches, today] = await Promise.allSettled([
    run(["rev-list", "--count", "HEAD"]),
    run(["log", "-n", "3000", "--format=%an"]),
    run(["log", "-1", "--format=%s%x1f%an%x1f%cr"]),
    run(["rev-list", "--max-parents=0", "HEAD"]),
    run(["log", "-n", "300", "--since=60.days", "--name-only", "--format="]),
    run(["branch", "--format=%(refname:short)"]),
    run(["rev-list", "--count", "--since=midnight", "HEAD"]),
  ]);
  const value = (result: PromiseSettledResult<string>) => (result.status === "fulfilled" ? result.value : "");
  const commitCount = toCount(value(count));
  if (commitCount === 0) return null;

  const facts: RepoFacts = {
    commitCount,
    branchCount: value(branches).split("\n").filter((line) => line.trim()).length,
    commitsToday: toCount(value(today)),
  };
  const [subject, author, ago] = value(last).trim().split("\x1f");
  if (subject && author) facts.lastCommit = { subject, author, ago: ago ?? "" };
  const top = mostFrequent(value(authors).split("\n"));
  if (top) facts.topAuthor = { name: top.value, commits: top.count };
  const hot = mostFrequent(value(files).split("\n"));
  if (hot && hot.count > 1) facts.hotFile = { path: hot.value, changes: hot.count };

  const firstSha = value(roots).trim().split("\n").filter(Boolean).pop();
  if (firstSha && /^[0-9a-f]{7,64}$/i.test(firstSha)) {
    const firstAgo = await run(["log", "-1", "--format=%cr", firstSha]).catch(() => "");
    if (firstAgo.trim()) facts.firstCommitAgo = firstAgo.trim();
  }
  return facts;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; facts: RepoFacts | null }>();

/** Facts for a checkout on disk, cached for a minute so clicking around never hammers git. */
export async function collectRepoFacts(path: string): Promise<RepoFacts | null> {
  const cached = cache.get(path);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.facts;
  const run: GitRunner = async (args) => (await execFileAsync("git", args, { cwd: path, timeout: 8000, maxBuffer: 2_000_000 })).stdout;
  const facts = await collectFacts(run).catch(() => null);
  cache.set(path, { at: Date.now(), facts });
  return facts;
}

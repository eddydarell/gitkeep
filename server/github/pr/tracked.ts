import { CLOSED_FIELDS, failureOf, fetchTransport, GithubError, toPrItem, type Transport } from "./client.js";
import type { TrackedPr } from "./activity.js";
import type { PrItem } from "./model.js";

/** Re-read retained merged PRs without storing their titles or bodies on disk. */
export async function fetchTrackedClosed(token: string, tracked: TrackedPr[], options: { transport?: Transport; now?: number; viewer?: string } = {}): Promise<{ items: PrItem[]; incomplete: boolean }> {
  const transport = options.transport ?? fetchTransport;
  const now = options.now ?? Date.now();
  const items: PrItem[] = [];
  let incomplete = tracked.length > 100;
  const limited = tracked.slice(0, 100);
  for (let start = 0; start < limited.length; start += 20) {
    const batch = limited.slice(start, start + 20);
    const vars: Record<string, string | number> = {};
    const declarations: string[] = [];
    const fields: string[] = [];
    batch.forEach((item, index) => {
      const parts = item.repo.split("/");
      if (parts.length !== 2 || parts.some((part) => !/^[\w.-]{1,100}$/.test(part)) || !Number.isSafeInteger(item.number) || item.number < 1) { incomplete = true; return; }
      vars[`o${index}`] = parts[0]; vars[`n${index}`] = parts[1]; vars[`p${index}`] = item.number;
      declarations.push(`$o${index}: String!`, `$n${index}: String!`, `$p${index}: Int!`);
      fields.push(`r${index}: repository(owner: $o${index}, name: $n${index}) { pullRequest(number: $p${index}) { ${CLOSED_FIELDS} } }`);
    });
    if (!fields.length) continue;
    try {
      const response = await transport(token, `query RetainedPullRequests(${declarations.join(", ")}) { ${fields.join(" ")} }`, vars, 10_000);
      const failure = failureOf(response, now);
      if (failure) throw failure;
      const errors = Array.isArray(response.body?.errors) ? response.body.errors : [];
      for (let index = 0; index < batch.length; index += 1) {
        if (!(`o${index}` in vars)) continue;
        if (errors.some((error: { path?: unknown }) => !Array.isArray(error.path) || error.path[0] === `r${index}`)) { incomplete = true; continue; }
        const node = response.body?.data?.[`r${index}`]?.pullRequest;
        const complete = node && ["state", "createdAt", "closedAt", "mergedAt", "mergedBy", "mergeCommit", "baseRefName", "reviews", "assignees", "author", "repository"].every((field) => Object.prototype.hasOwnProperty.call(node, field)) && Array.isArray(node.reviews?.nodes) && Array.isArray(node.assignees?.nodes);
        if (!complete) { incomplete = true; continue; }
        const item = toPrItem(node, "closed", undefined, options.viewer);
        if (!item || item.repo.toLowerCase() !== batch[index].repo.toLowerCase() || item.number !== batch[index].number || item.state !== "MERGED" || !item.mergeCommitOid) { incomplete = true; continue; }
        items.push(item);
      }
    } catch (error) {
      if (error instanceof GithubError && error.code === "rate-limited") throw error;
      incomplete = true;
    }
  }
  return { items, incomplete };
}

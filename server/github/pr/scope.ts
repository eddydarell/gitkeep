import type { PrDashboard, PrItem } from "./model.js";

/** Filter before deployment checks, activity tracking and publication; null means all repositories. */
export function filterPrRepositories(dashboard: PrDashboard, repositories: string[] | null): PrDashboard {
  if (!repositories) return dashboard;
  const allowed = new Set(repositories.map((repo) => repo.toLowerCase()));
  const keep = (items: PrItem[]) => items.filter((item) => allowed.has(item.repo.toLowerCase()));
  return { ...dashboard, mine: keep(dashboard.mine), needsAttention: keep(dashboard.needsAttention), conflicts: keep(dashboard.conflicts),
    withComments: keep(dashboard.withComments), reviewRequests: keep(dashboard.reviewRequests), mentioned: keep(dashboard.mentioned ?? []),
    reviewed: keep(dashboard.reviewed), merged: keep(dashboard.merged), closed: keep(dashboard.closed) };
}

/** Repositories represented by the current bounded PR searches, not necessarily every accessible repository. */
export function repositoriesInDashboard(dashboard: PrDashboard): string[] {
  const names = new Map<string, string>();
  for (const item of [...dashboard.mine, ...dashboard.reviewRequests, ...(dashboard.mentioned ?? []), ...dashboard.reviewed, ...dashboard.merged, ...dashboard.closed]) {
    if (/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(item.repo)) names.set(item.repo.toLowerCase(), item.repo);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

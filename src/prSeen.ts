import type { PrItem } from "./prTypes";

export type SeenPrs = Record<string, string>;

/** Stable across dashboard tabs and refreshes, without changing anything on GitHub. */
export function prSeenKey(item: Pick<PrItem, "repo" | "number">): string {
  return `${item.repo.toLowerCase()}#${item.number}`;
}

export function activitySummaryText(kinds: string[]): string {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => count === 1 ? kind : `${count} ${kind === "comment" ? "comments" : kind === "mention" ? "mentions" : kind}`).join(", ");
}

export function prSeenStorageKey(viewer: string | undefined, demo: boolean): string {
  return `gitkeep:pr-seen:${demo ? "demo" : `github:${(viewer ?? "unknown").toLowerCase()}`}`;
}

export function parseSeenPrs(value: string | null): SeenPrs {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, date]) => typeof date === "string" && (date === "baseline" || Number.isFinite(Date.parse(date)))));
  } catch {
    return {};
  }
}

export interface PrHighlight {
  /** Not seen in the village yet: a new PR, or one with updates since it was last seen. */
  isNew: boolean;
  /** Waiting on the viewer: a review request, conflicts, failing checks, requested changes or open threads. */
  attention: boolean;
}

export function prHighlight(item: Pick<PrItem, "flags">, seenAt: string | undefined, closed: boolean, seenReady = true): PrHighlight {
  if (closed) return { isNew: false, attention: false };
  const f = item.flags;
  return {
    isNew: seenReady && !seenAt,
    attention: f.conflict || f.ciFailed || f.changesRequested || f.unresolvedThreads || f.needsMyReview,
  };
}

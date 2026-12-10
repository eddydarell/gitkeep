import type { Announcement, DeploymentEnvironment, PrDashboard, PrDeployment, PrItem } from "./prTypes";
import { prSeenKey, type SeenPrs } from "./prSeen";

export type PrTab = "needs" | "mine" | "conflicts" | "comments" | "closed";

export const PR_TABS: ReadonlyArray<{ key: PrTab; label: string }> = [
  { key: "needs", label: "Needs you" },
  { key: "mine", label: "My PRs" },
  { key: "conflicts", label: "Conflicts" },
  { key: "comments", label: "Comments" },
  { key: "closed", label: "Closed" },
];

/** Seconds between two speech bubbles. */
export const BUBBLE_GAP = 6;
export const MAX_QUEUE = 8;

const byRecent = (a: PrItem, b: PrItem) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

function tabItemsByRecency(dashboard: PrDashboard | null, tab: PrTab): PrItem[] {
  if (!dashboard) return [];
  switch (tab) {
    case "needs": {
      const seen = new Set<string>();
      return [...dashboard.reviewRequests, ...dashboard.needsAttention, ...(dashboard.mentioned ?? [])].filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      }).sort(byRecent);
    }
    case "mine": return [...dashboard.mine].sort(byRecent);
    case "conflicts": return [...dashboard.conflicts].sort(byRecent);
    case "comments": return [...dashboard.withComments].sort(byRecent);
    case "closed": return [...(dashboard.closed ?? [])].sort((a, b) => {
      const time = (item: PrItem) => Date.parse(item.closedAt ?? item.mergedAt ?? item.updatedAt) || 0;
      return time(b) - time(a);
    });
  }
}

/** The PRs shown under a tab; "Needs you" also carries review requests, without duplicates. */
export function tabItems(dashboard: PrDashboard | null, tab: PrTab, seenPrs: SeenPrs = {}): PrItem[] {
  return tabItemsByRecency(dashboard, tab).sort((a, b) => Number(Boolean(seenPrs[prSeenKey(a)])) - Number(Boolean(seenPrs[prSeenKey(b)])));
}

export function tabCounts(dashboard: PrDashboard | null, seen: SeenPrs = {}): Record<PrTab, number> {
  const count = (tab: PrTab) => tabItems(dashboard, tab).filter((item) => !seen[prSeenKey(item)]).length;
  return { needs: count("needs"), mine: count("mine"), conflicts: count("conflicts"), comments: count("comments"), closed: count("closed") };
}

/** Deployment logs may be off-site, but must never become executable or relative links. */
export function evidenceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Return all stages without inferring deployment success from a merge or another stage. */
export function deploymentStages(item: PrItem): PrDeployment[] {
  const environments: DeploymentEnvironment[] = ["dev", "qa", "prd"];
  return environments.map((environment) => item.deployments?.find((stage) => stage.environment === environment) ?? {
    environment, status: "unknown", description: "No deployment evidence available.", url: null, updatedAt: null,
  });
}

export function closedStateLabel(item: PrItem): string {
  if (item.state === "MERGED") return "Merged";
  if (item.state === "CLOSED") return "Closed without merging";
  if (item.mergedAt || item.role === "merged") return "Merged";
  return "Closed status unknown";
}

/** How many PRs are waiting on the viewer. */
export function waitingCount(dashboard: PrDashboard | null): number {
  return tabItems(dashboard, "needs").length;
}

/** Status chips for a PR row, in display order. */
export function statusChips(item: PrItem): Array<{ key: string; label: string; tone: "bad" | "warn" | "good" | "dim" }> {
  const chips: Array<{ key: string; label: string; tone: "bad" | "warn" | "good" | "dim" }> = [];
  if (item.isDraft) chips.push({ key: "draft", label: "Draft", tone: "dim" });
  if (item.flags.ciFailed) chips.push({ key: "ci", label: "CI failed", tone: "bad" });
  if (item.flags.conflict) chips.push({ key: "conflict", label: "Conflict", tone: "bad" });
  if (item.flags.changesRequested) chips.push({ key: "changes", label: "Changes requested", tone: "warn" });
  if (item.flags.approved) chips.push({ key: "approved", label: "Approved", tone: "good" });
  if (item.unresolvedThreadCount > 0) {
    chips.push({ key: "threads", label: `${item.unresolvedThreadCount} unresolved thread${item.unresolvedThreadCount === 1 ? "" : "s"}`, tone: "warn" });
  }
  if (item.flags.needsMyReview) chips.push({ key: "review", label: "Review requested", tone: "warn" });
  return chips;
}

export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  const units: Array<[number, string]> = [[31536000, "y"], [2592000, "mo"], [86400, "d"], [3600, "h"], [60, "m"]];
  for (const [size, label] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${label} ago`;
  return "just now";
}

/** Emoji-free, short text for a speech bubble. */
export function cleanLine(text: string, max = 110): string {
  const plain = text.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

/**
 * Holds announcements until she may speak: one at a time, at least BUBBLE_GAP seconds apart.
 * Attention items jump ahead of plain news; already-seen ids are dropped.
 */
export class AnnouncementQueue {
  private items: Announcement[] = [];
  private readonly seen = new Set<string>();
  private readyAt = 0;

  push(list: Announcement[]): number {
    let added = 0;
    for (const item of list) {
      if (this.seen.has(item.id)) continue;
      this.seen.add(item.id);
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value as string);
      this.items.push(item);
      added += 1;
    }
    this.items.sort((a, b) => Number(b.attention) - Number(a.attention));
    if (this.items.length > MAX_QUEUE) this.items.length = MAX_QUEUE;
    return added;
  }

  get length() {
    return this.items.length;
  }

  /** The next announcement to speak at `now` (seconds), or null while she must wait. */
  take(now: number): Announcement | null {
    if (now < this.readyAt || !this.items.length) return null;
    this.readyAt = now + BUBBLE_GAP;
    return this.items.shift() ?? null;
  }

  /** Earliest time she may speak again. */
  get nextSlot() {
    return this.readyAt;
  }

  /** Marks the voice as busy until `until` (ambient lines use this). */
  hold(until: number) {
    this.readyAt = Math.max(this.readyAt, until);
  }
}

/** Seconds until the next idle line (2 to 4 minutes). */
export function nextAmbientDelay(random: () => number): number {
  return 120 + random() * 120;
}

/** An idle line that fits the dashboard; never repeats `last` when there is a choice. */
export function pickAmbient(dashboard: PrDashboard | null, random: () => number, last?: string): string {
  const pool: string[] = [];
  const error = dashboard?.error;
  if (error?.code === "no-auth") {
    pool.push("No GitHub sign-in yet: run gh auth login");
  } else if (error) {
    pool.push("I cannot reach GitHub right now");
  } else if (!dashboard) {
    pool.push("Fetching the latest PR news");
  } else {
    const waiting = waitingCount(dashboard);
    const conflicts = dashboard.conflicts.length;
    if (waiting > 0) pool.push(`${waiting} PR${waiting === 1 ? " is" : "s are"} waiting on you`);
    if (conflicts > 0) pool.push(`${conflicts} PR${conflicts === 1 ? " has" : "s have"} merge conflicts`);
    if (dashboard.withComments.length > 0) pool.push(`${dashboard.withComments.length} with open comments to answer`);
    if (waiting === 0 && conflicts === 0) pool.push("All quiet on the review front");
    if (dashboard.mine.length > 0) pool.push(`You have ${dashboard.mine.length} open PR${dashboard.mine.length === 1 ? "" : "s"}`);
  }
  const choices = pool.length > 1 ? pool.filter((line) => line !== last) : pool;
  return choices[Math.floor(random() * choices.length) % choices.length];
}

export type PrEvent = { kind: "dashboard"; dashboard: PrDashboard } | { kind: "announce"; announcements: Announcement[] };

/** Reads an SSE message; the payload may sit under `payload`/`data` or be the message itself. */
export function parsePrEvent(message: { type?: string; [key: string]: unknown }): PrEvent | null {
  const body = (message.payload ?? message.data ?? message) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return null;
  if (message.type === "prs") return Array.isArray(body.needsAttention) ? { kind: "dashboard", dashboard: body as unknown as PrDashboard } : null;
  if (message.type === "pr.announce") {
    const list = Array.isArray(body) ? body : body.announcements;
    return Array.isArray(list) ? { kind: "announce", announcements: list as Announcement[] } : null;
  }
  return null;
}

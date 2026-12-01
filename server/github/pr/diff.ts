import type { Announcement, AnnouncementKind, PrDashboard, PrItem } from "./model.js";

const MAX_TEXT = 70;
const clip = (s: string): string => (s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT - 1)}…`);
const short = (pr: PrItem): string => `${pr.repo.split("/").pop() ?? pr.repo}#${pr.number}`;
const lc = (v: string | null): string => v ?? "someone";

/** Kinds whose key has no version. Their keys are pruned once the condition clears, so a recurrence announces again. */
const STATE_KINDS: AnnouncementKind[] = ["conflict", "ci-failed", "changes-requested", "approved"];

const make = (kind: AnnouncementKind, pr: PrItem, version: string, text: string): Announcement => ({
  id: `${kind}:${pr.id}${version ? `:${version}` : ""}`,
  kind,
  attention: kind !== "approved" && kind !== "new-pr-merged",
  pr,
  text: clip(text),
});

const commentVersion = (pr: PrItem): string => `${pr.commentCount}:${pr.latestThread?.url ?? ""}`;

function conditions(pr: PrItem, prev: PrItem | undefined, seen: ReadonlySet<string>): Announcement[] {
  const out: Announcement[] = [];
  const f = pr.flags;
  if (pr.role === "review-requested") {
    if (f.needsMyReview) {
      const v = pr.requestedBy?.at ?? "";
      const who = pr.requestedBy?.login ?? pr.author;
      out.push(make("review-requested", pr, v, `${lc(who)} wants your review on ${short(pr)}`));
    }
    return out.filter((a) => !seen.has(a.id));
  }
  if (pr.role !== "authored") return [];
  if (f.conflict) out.push(make("conflict", pr, "", `${short(pr)} has a merge conflict`));
  if (f.ciFailed) out.push(make("ci-failed", pr, "", `CI failed on ${short(pr)}`));
  if (f.changesRequested) out.push(make("changes-requested", pr, "", `Changes requested on ${short(pr)}`));
  if (f.approved) out.push(make("approved", pr, "", `${short(pr)} is approved${f.readyToMerge ? ", ready to merge" : ""}`));
  const v = commentVersion(pr);
  const commentNew = prev
    ? commentVersion(prev) !== v && (pr.commentCount > prev.commentCount || pr.latestThread?.url !== prev.latestThread?.url)
    : f.unresolvedThreads;
  if (commentNew && (pr.commentCount > 0 || f.unresolvedThreads)) {
    const who = pr.latestThread?.author;
    out.push(make("comment", pr, v, who ? `${who} commented on ${short(pr)}` : `New comments on ${short(pr)}`));
  }
  return out.filter((a) => !seen.has(a.id));
}

/**
 * New announcements of `next` against the previous snapshot and the persisted `seen` keys.
 * Pure: the caller adds the returned ids to `seen`. Attention items come first.
 */
export function diffDashboards(
  prev: PrDashboard | null,
  next: PrDashboard,
  seen: ReadonlySet<string>,
): Announcement[] {
  const prevMine = new Map((prev?.mine ?? []).map((p) => [p.id, p]));
  const out: Announcement[] = [];
  for (const pr of next.reviewRequests) out.push(...conditions(pr, undefined, seen));
  for (const pr of next.mine) out.push(...conditions(pr, prevMine.get(pr.id), seen));
  const prevMerged = new Set((prev?.merged ?? []).map((p) => p.id));
  for (const pr of next.merged) {
    if (prev && prevMerged.has(pr.id)) continue;
    const a = make("new-pr-merged", pr, "", `${short(pr)} was merged`);
    if (!seen.has(a.id)) out.push(a);
  }
  // Stable: attention first, original order inside each group.
  return [...out.filter((a) => a.attention), ...out.filter((a) => !a.attention)];
}

/** Drops state-kind keys whose condition no longer holds, and bounds the set size. */
export function pruneSeen(next: PrDashboard, seen: Set<string>, max = 2000): void {
  const live = new Set<string>();
  for (const pr of next.mine) {
    if (pr.flags.conflict) live.add(`conflict:${pr.id}`);
    if (pr.flags.ciFailed) live.add(`ci-failed:${pr.id}`);
    if (pr.flags.changesRequested) live.add(`changes-requested:${pr.id}`);
    if (pr.flags.approved) live.add(`approved:${pr.id}`);
  }
  const open = new Set([...next.mine, ...next.reviewRequests, ...next.merged].map((p) => p.id));
  for (const key of [...seen]) {
    const [kind, id] = key.split(":", 2) as [AnnouncementKind, string];
    if (STATE_KINDS.includes(kind) && open.has(id) && !live.has(key)) seen.delete(key);
  }
  for (const key of seen) {
    if (seen.size <= max) break;
    seen.delete(key);
  }
}

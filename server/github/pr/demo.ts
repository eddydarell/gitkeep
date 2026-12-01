import { classify } from "./classify.js";
import type { Announcement, AnnouncementKind, PrDashboard, PrItem, PrRole } from "./model.js";

function pr(n: number, repo: string, title: string, role: PrRole, over: Partial<PrItem> = {}): PrItem {
  const base: PrItem = {
    id: `PR_demo_${n}`,
    number: n,
    title,
    url: `https://github.com/${repo}/pull/${n}`,
    repo,
    author: role === "authored" || role === "merged" ? "you" : "mira",
    role,
    isDraft: false,
    updatedAt: new Date(Date.now() - n * 3_600_000).toISOString(),
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: null,
    rollupState: "SUCCESS",
    commentCount: 0,
    threadCount: 0,
    unresolvedThreadCount: 0,
    latestThread: null,
    reviews: [],
    reviewRequests: [],
    requestedBy: role === "review-requested" ? { login: "mira", at: new Date().toISOString() } : null,
    mergedAt: role === "merged" ? new Date(Date.now() - 86_400_000).toISOString() : null,
    flags: null as never,
    ...over,
  };
  base.flags = classify(base);
  return base;
}

export function demoDashboard(): PrDashboard {
  const mine = [
    pr(101, "acme/village", "Add night watch patrols", "authored", { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }),
    pr(102, "acme/village", "Fix well bucket animation", "authored", { rollupState: "FAILURE" }),
    pr(103, "acme/api", "Cache owner lookups", "authored", {
      reviewDecision: "CHANGES_REQUESTED",
      commentCount: 3,
      threadCount: 2,
      unresolvedThreadCount: 2,
      latestThread: { author: "mira", bodyText: "Can we avoid the extra query here?", url: "https://github.com/acme/api/pull/103#r1", path: "src/cache.ts" },
    }),
    pr(104, "acme/api", "Bump express", "authored", { reviewDecision: "APPROVED" }),
  ];
  const reviewRequests = [pr(201, "acme/web", "Redesign settings page", "review-requested")];
  const merged = [pr(90, "acme/api", "Add health endpoint", "merged")];
  const all = [...reviewRequests, ...mine];
  return {
    viewer: { login: "you" },
    fetchedAt: new Date().toISOString(),
    needsAttention: all.filter((p) => p.flags.conflict || p.flags.ciFailed || p.flags.changesRequested || p.flags.unresolvedThreads || p.flags.needsMyReview),
    mine,
    conflicts: mine.filter((p) => p.flags.conflict),
    withComments: mine.filter((p) => p.flags.unresolvedThreads),
    reviewRequests,
    reviewed: [],
    merged,
  };
}

/** A scripted sequence for the demo realm, in the order the village should react. */
export function demoAnnouncements(d: PrDashboard = demoDashboard()): Announcement[] {
  const a = (kind: AnnouncementKind, p: PrItem, text: string, attention = true): Announcement => ({
    id: `demo:${kind}:${p.id}`,
    kind,
    attention,
    pr: p,
    text,
  });
  return [
    a("review-requested", d.reviewRequests[0], "mira wants your review on web#201"),
    a("conflict", d.mine[0], "village#101 has a merge conflict"),
    a("ci-failed", d.mine[1], "CI failed on village#102"),
    a("comment", d.mine[2], "mira commented on api#103"),
    a("changes-requested", d.mine[2], "Changes requested on api#103"),
    a("approved", d.mine[3], "api#104 is approved, ready to merge", false),
    a("new-pr-merged", d.merged[0], "api#90 was merged", false),
  ];
}

/** Emits the scripted announcements one by one. Returns a cancel function. */
export function playDemo(emit: (a: Announcement[]) => void, gapMs = 8_000): () => void {
  const list = demoAnnouncements();
  let i = 0;
  const t = setInterval(() => {
    emit([list[i % list.length]]);
    i++;
  }, gapMs);
  t.unref?.();
  return () => clearInterval(t);
}

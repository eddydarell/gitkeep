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
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const merged = [pr(90, "acme/api", "Add health endpoint", "merged", {
    state: "MERGED", createdAt: ago(120), closedAt: ago(90), mergedAt: ago(90), mergedBy: "mira", baseRefName: "main", mergeCommitOid: "a1b2c3d4e5f6", involvement: ["author"],
    deployments: (["dev", "qa", "prd"] as const).map((environment, index) => ({ environment, status: "deployed" as const, description: `A successful ${environment.toUpperCase()} deployment contained this merge commit (historical evidence).`, url: `https://github.com/acme/api/actions/runs/${100 + index}`, updatedAt: ago(80 - index * 10), source: "Demo workflow", version: "a1b2c3d4e5f6" })),
  })];
  const awaitingQa = pr(89, "acme/web", "Improve settings search", "merged", {
    state: "MERGED", createdAt: ago(130), closedAt: ago(89), mergedAt: ago(89), mergedBy: "you", baseRefName: "main", mergeCommitOid: "b2c3d4e5f6a1", involvement: ["reviewer"],
    deployments: [
      { environment: "dev", status: "deployed", description: "A successful DEV deployment contained this merge commit (historical evidence).", url: "https://github.com/acme/web/actions/runs/201", updatedAt: ago(80) },
      { environment: "qa", status: "pending", description: "QA promotion is awaiting approval.", url: "https://github.com/acme/web/actions/runs/202", updatedAt: ago(70), source: "Demo workflow" },
      { environment: "prd", status: "unknown", description: "No production deployment evidence available.", url: null, updatedAt: null },
    ],
  });
  const failedPromotion = pr(88, "acme/village", "Improve patrol scheduling", "merged", {
    state: "MERGED", createdAt: ago(140), closedAt: ago(88), mergedAt: ago(88), mergedBy: "mira", baseRefName: "main", mergeCommitOid: "c3d4e5f6a1b2", involvement: ["author", "assignee"],
    deployments: [
      { environment: "dev", status: "deployed", description: "A successful DEV deployment contained this merge commit (historical evidence).", url: "https://github.com/acme/village/actions/runs/301", updatedAt: ago(80) },
      { environment: "qa", status: "failed", description: "QA promotion failed.", url: "https://github.com/acme/village/actions/runs/302", updatedAt: ago(70), source: "Demo workflow" },
      { environment: "prd", status: "unknown", description: "No production deployment evidence available.", url: null, updatedAt: null },
    ],
  });
  const closedUnmerged = pr(87, "acme/web", "Explore a different settings layout", "closed", {
    state: "CLOSED", createdAt: ago(150), closedAt: ago(87), mergedAt: null, baseRefName: "main", mergeCommitOid: null, involvement: ["participant"],
    deployments: (["dev", "qa", "prd"] as const).map((environment) => ({ environment, status: "not-applicable" as const, description: "Closed without merging.", url: null, updatedAt: null })),
  });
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
    closed: [...merged, awaitingQa, failedPromotion, closedUnmerged],
    closedWindowDays: 30,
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

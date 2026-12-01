import type { Announcement, PrDashboard, PrItem } from "./prTypes";

const minutes = (count: number) => new Date(Date.now() - count * 60_000).toISOString();

function item(number: number, repo: string, title: string, author: string, role: PrItem["role"], ago: number, patch: Omit<Partial<PrItem>, "flags"> & { flags?: Partial<PrItem["flags"]> } = {}): PrItem {
  const { flags, ...rest } = patch;
  return {
    id: `demo/${repo}#${number}`, number, title, url: `https://github.com/${repo}/pull/${number}`, repo, author, role, isDraft: false,
    updatedAt: minutes(ago), mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null, rollupState: "SUCCESS", commentCount: 0,
    threadCount: 0, unresolvedThreadCount: 0, latestThread: null, reviews: [], reviewRequests: [], requestedBy: null, mergedAt: null,
    flags: { conflict: false, ciFailed: false, changesRequested: false, approved: false, readyToMerge: false, unresolvedThreads: false, needsMyReview: false, ...flags },
    ...rest,
  };
}

const review = item(412, "emberfall/village-api", "Cache the market stall inventory", "mira", "review-requested", 35, {
  flags: { needsMyReview: true }, requestedBy: { login: "mira", at: minutes(35) }, reviewRequests: ["demo"],
});
const review2 = item(98, "emberfall/watchtower", "Fix beacon retry loop", "toren", "review-requested", 140, {
  flags: { needsMyReview: true }, requestedBy: { login: "toren", at: minutes(140) }, reviewRequests: ["demo"],
});
const conflict = item(377, "emberfall/village-api", "Add guild ledger endpoint", "demo", "authored", 300, {
  mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", flags: { conflict: true },
});
const failing = item(381, "emberfall/forge", "Upgrade anvil physics", "demo", "authored", 90, {
  rollupState: "FAILURE", flags: { ciFailed: true },
});
const commented = item(390, "emberfall/chapel-ui", "Stained glass theme tokens", "demo", "authored", 55, {
  commentCount: 5, threadCount: 3, unresolvedThreadCount: 2, reviewDecision: "CHANGES_REQUESTED",
  flags: { unresolvedThreads: true, changesRequested: true },
  latestThread: { author: "brann", bodyText: "Could we reuse the existing palette here?", url: "https://github.com/emberfall/chapel-ui/pull/390", path: "src/theme.ts" },
});
const approved = item(402, "emberfall/forge", "Document the bellows API", "demo", "authored", 20, {
  reviewDecision: "APPROVED", flags: { approved: true, readyToMerge: true },
});
const draft = item(405, "emberfall/watchtower", "Spike: lantern scheduling", "demo", "authored", 600, { isDraft: true });
const merged = item(371, "emberfall/village-api", "Trim startup logging", "demo", "merged", 1500, { mergedAt: minutes(1500) });

export const DEMO_PRS: PrDashboard = {
  viewer: { login: "demo" },
  fetchedAt: new Date().toISOString(),
  needsAttention: [review, review2, conflict, failing, commented],
  mine: [conflict, failing, commented, approved, draft],
  conflicts: [conflict],
  withComments: [commented],
  reviewRequests: [review, review2],
  reviewed: [],
  merged: [merged],
};

const note = (id: string, kind: Announcement["kind"], attention: boolean, pr: PrItem, text: string): Announcement => ({ id, kind, attention, pr, text });

/** A scripted loop of news for the demo realm. */
export const DEMO_ANNOUNCEMENTS: Announcement[] = [
  note("demo-1", "review-requested", true, review, "Mira asked you to review Cache the market stall inventory"),
  note("demo-2", "ci-failed", true, failing, "CI failed on Upgrade anvil physics"),
  note("demo-3", "approved", false, approved, "Document the bellows API was approved"),
  note("demo-4", "comment", true, commented, "Brann left a comment on Stained glass theme tokens"),
  note("demo-5", "conflict", true, conflict, "Add guild ledger endpoint now has merge conflicts"),
  note("demo-6", "new-pr-merged", false, merged, "Trim startup logging was merged"),
];

/** Interval for the demo script, in ms (25 to 40 seconds). */
export const demoAnnounceDelay = (random: () => number = Math.random) => 25_000 + random() * 15_000;

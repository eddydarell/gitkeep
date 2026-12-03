import type { Mergeable, PrFlags, ReviewDecision, RollupState, PrRole } from "./model.js";

export interface ClassifyInput {
  role: PrRole;
  isDraft: boolean;
  mergeable: Mergeable;
  mergeStateStatus: string;
  reviewDecision: ReviewDecision;
  rollupState: RollupState;
  unresolvedThreadCount: number;
  /** Last mergeable value that was not UNKNOWN. */
  lastKnownMergeable?: Mergeable;
}

/** GitHub computes mergeable lazily. UNKNOWN falls back to the last known value. */
export function effectiveMergeable(mergeable: Mergeable, last?: Mergeable): Mergeable {
  return mergeable === "UNKNOWN" ? (last ?? "UNKNOWN") : mergeable;
}

export function classify(pr: ClassifyInput): PrFlags {
  const open = pr.role !== "merged" && pr.role !== "closed";
  const mine = pr.role === "authored";
  const mergeable = effectiveMergeable(pr.mergeable, pr.lastKnownMergeable);
  const conflict = open && mine && (mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY");
  const ciFailed = open && mine && (pr.rollupState === "FAILURE" || pr.rollupState === "ERROR");
  const changesRequested = open && mine && pr.reviewDecision === "CHANGES_REQUESTED";
  const approved = open && mine && pr.reviewDecision === "APPROVED";
  const readyToMerge =
    approved && !pr.isDraft && !conflict && !ciFailed && pr.rollupState !== "PENDING" && pr.rollupState !== "EXPECTED";
  return {
    conflict,
    ciFailed,
    changesRequested,
    approved,
    readyToMerge,
    unresolvedThreads: open && mine && pr.unresolvedThreadCount > 0,
    needsMyReview: pr.role === "review-requested" && !pr.isDraft,
  };
}

export const needsAttention = (f: PrFlags): boolean =>
  f.conflict || f.ciFailed || f.changesRequested || f.unresolvedThreads || f.needsMyReview;

export type Mergeable = "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
export type RollupState = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED" | null;
export type PrRole = "authored" | "review-requested" | "reviewed" | "merged" | "closed";

export interface PrThreadComment {
  author: string | null;
  bodyText: string;
  url: string;
  path: string | null;
}

export interface PrFlags {
  conflict: boolean;
  ciFailed: boolean;
  changesRequested: boolean;
  approved: boolean;
  readyToMerge: boolean;
  unresolvedThreads: boolean;
  needsMyReview: boolean;
}

export type DeploymentEnvironment = "dev" | "qa" | "prd";
export interface PrDeployment {
  environment: DeploymentEnvironment;
  status: "deployed" | "pending" | "running" | "failed" | "unknown" | "not-applicable";
  description: string;
  url: string | null;
  updatedAt: string | null;
  version?: string | null;
  source?: string;
}

export interface PrItem {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  author: string | null;
  role: PrRole;
  isDraft: boolean;
  updatedAt: string;
  mergeable: Mergeable;
  mergeStateStatus: string;
  reviewDecision: ReviewDecision;
  rollupState: RollupState;
  commentCount: number;
  threadCount: number;
  unresolvedThreadCount: number;
  /** Latest comment of the newest unresolved thread. */
  latestThread: PrThreadComment | null;
  reviews: { author: string; state: string }[];
  reviewRequests: string[];
  /** Who asked me to review, and when. Only for review-requested items. */
  requestedBy: { login: string | null; at: string } | null;
  mergedAt: string | null;
  state?: "OPEN" | "CLOSED" | "MERGED";
  createdAt?: string | null;
  closedAt?: string | null;
  mergedBy?: string | null;
  mergeCommitOid?: string | null;
  baseRefName?: string | null;
  involvement?: ("author" | "reviewer" | "assignee" | "participant")[];
  deployments?: PrDeployment[];
  flags: PrFlags;
}

export interface PrViewer {
  login: string;
}

export interface PrDashboardError {
  code: "no-auth" | "bad-token" | "rate-limited" | "network" | "graphql" | "unknown";
  message: string;
  hint?: string;
  retryAt?: number;
}

export interface PrDashboard {
  viewer: PrViewer | null;
  fetchedAt: string;
  needsAttention: PrItem[];
  mine: PrItem[];
  conflicts: PrItem[];
  withComments: PrItem[];
  reviewRequests: PrItem[];
  reviewed: PrItem[];
  merged: PrItem[];
  closed: PrItem[];
  closedWindowDays?: number;
  closedTruncated?: boolean;
  error?: PrDashboardError;
}

export type AnnouncementKind =
  | "review-requested"
  | "conflict"
  | "comment"
  | "changes-requested"
  | "approved"
  | "ci-failed"
  | "new-pr-merged";

export interface Announcement {
  id: string;
  kind: AnnouncementKind;
  attention: boolean;
  pr: PrItem;
  text: string;
}

export const emptyDashboard = (error?: PrDashboardError, viewer: PrViewer | null = null): PrDashboard => ({
  viewer,
  fetchedAt: new Date().toISOString(),
  needsAttention: [],
  mine: [],
  conflicts: [],
  withComments: [],
  reviewRequests: [],
  reviewed: [],
  merged: [],
  closed: [],
  ...(error ? { error } : {}),
});

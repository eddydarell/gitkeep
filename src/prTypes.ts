// Mirrors server/github/pr/model.ts; keep the two in step.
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
  /** Inferred from the latest successful deployment record, not a runtime health check. */
  reportedLive?: { status: "included" | "not-included" | "unknown" | "not-applicable"; url: string | null; updatedAt: string | null; version: string | null };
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
  /** Recent comment identities, with mention detection performed in memory. */
  activityEvents?: { id: string; updatedAt: string; author: string | null; mentionsViewer: boolean; kind?: "comment" | "change"; label?: string }[];
  activityIncomplete?: boolean;
  activityRevision?: number;
  activitySummary?: string[];
  activitySummaryTruncated?: boolean;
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
  mentioned?: PrItem[];
  mentionsTruncated?: boolean;
  resultsTruncated?: boolean;
  reviewed: PrItem[];
  merged: PrItem[];
  closed: PrItem[];
  closedWindowDays?: number;
  closedTruncated?: boolean;
  trackingIncomplete?: boolean;
  error?: PrDashboardError;
}

export type AnnouncementKind =
  | "review-requested"
  | "conflict"
  | "comment"
  | "changes-requested"
  | "approved"
  | "ci-failed"
  | "new-pr-merged"
  | "deployment-failed"
  | "deployment-reached"
  | "deployment-rollback";

export interface Announcement {
  id: string;
  kind: AnnouncementKind;
  attention: boolean;
  pr: PrItem;
  text: string;
}


/** More than the dashboard carries, fetched when a pull request is opened. */
export interface PrDetail {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  author: string | null;
  body: string;
  baseRef: string;
  headRef: string;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  commitCount: number;
  labels: string[];
  files: Array<{ path: string; additions: number; deletions: number; changeType: string }>;
  filesTruncated: boolean;
  checks: Array<{ name: string; state: "success" | "failure" | "pending" | "neutral"; url: string | null }>;
  reviews: Array<{ author: string; state: string; at: string | null; body: string }>;
  comments: Array<{ author: string | null; at: string; body: string; url: string }>;
}

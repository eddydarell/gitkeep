import { classify, needsAttention } from "./classify.js";
import type { Mergeable, PrDashboard, PrItem, PrRole, PrThreadComment, ReviewDecision, RollupState } from "./model.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PR_FIELDS = `
  id number title url isDraft updatedAt
  mergeable mergeStateStatus reviewDecision
  latestOpinionatedReviews(first: 10) { nodes { state author { login } } }
  author { login }
  repository { nameWithOwner }
  comments { totalCount }
  reviewThreads(first: 50) {
    totalCount
    nodes { isResolved comments(first: 1) { nodes { author { login } bodyText url path } } }
  }
  reviewRequests(first: 20) {
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } }
  }
  latestCommit: commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
`;

const REVIEW_FIELDS = `
  ${PR_FIELDS}
  timelineItems(last: 10, itemTypes: [REVIEW_REQUESTED_EVENT]) {
    nodes { ... on ReviewRequestedEvent { createdAt actor { login } requestedReviewer { __typename ... on User { login } } } }
  }
`;

const MERGED_FIELDS = `
  id number title url updatedAt isDraft
  author { login }
  repository { nameWithOwner }
  mergedAt
`;

const CLOSED_FIELDS = `
  id number title url isDraft updatedAt
  author { login }
  repository { nameWithOwner }
  state createdAt closedAt mergedAt mergedBy { login }
  mergeCommit { oid }
  baseRefName
  reviews(last: 30) { nodes { author { login } state } }
  assignees(first: 100) { nodes { login } }
`;

export const DASHBOARD_QUERY = `
  query Dashboard($authored: String!, $review: String!, $reviewed: String!, $merged: String!, $closed: String!, $closedReviewed: String!) {
    viewer { login }
    authored: search(type: ISSUE, query: $authored, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
    review: search(type: ISSUE, query: $review, first: 50) { nodes { ... on PullRequest { ${REVIEW_FIELDS} } } }
    reviewed: search(type: ISSUE, query: $reviewed, first: 20) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
    merged: search(type: ISSUE, query: $merged, first: 30) { nodes { ... on PullRequest { ${MERGED_FIELDS} } } }
    closed: search(type: ISSUE, query: $closed, first: 50) {
      pageInfo { hasNextPage }
      nodes { ... on PullRequest { ${CLOSED_FIELDS} } }
    }
    closedReviewed: search(type: ISSUE, query: $closedReviewed, first: 50) {
      pageInfo { hasNextPage }
      nodes { ... on PullRequest { ${CLOSED_FIELDS} } }
    }
    rateLimit { cost remaining resetAt }
  }
`;

export function parseOrgs(value?: string | string[]): string[] {
  const list = Array.isArray(value) ? value : (value ?? "").split(",");
  return list.map((s) => s.trim()).filter(Boolean);
}

export function buildSearches(orgs: string[], now = Date.now(), mergedDays = 14) {
  const where = orgs.map((o) => `org:${o}`).join(" ");
  const since = new Date(now - mergedDays * 86_400_000).toISOString().slice(0, 10);
  const closedSince = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10);
  const q = (s: string) => `${s} ${where}`.replace(/\s+/g, " ").trim();
  return {
    authored: q("is:pr is:open author:@me archived:false sort:updated-desc"),
    review: q("is:pr is:open review-requested:@me archived:false sort:updated-desc"),
    reviewed: q("is:pr is:open reviewed-by:@me -author:@me -review-requested:@me archived:false sort:updated-desc"),
    merged: q(`is:pr is:merged author:@me merged:>=${since} sort:updated-desc`),
    closed: q(`is:pr is:closed involves:@me closed:>=${closedSince} sort:updated-desc`),
    closedReviewed: q(`is:pr is:closed reviewed-by:@me closed:>=${closedSince} sort:updated-desc`),
  };
}

export interface GraphqlResponse {
  status: number;
  headers: Record<string, string>;
  body: Json | null;
}
export type Transport = (token: string, query: string, variables: Json, timeoutMs?: number) => Promise<GraphqlResponse>;

export const fetchTransport: Transport = async (token, query, variables, timeoutMs = 30_000) => {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${token}`, "content-type": "application/json", "user-agent": "gitkeep" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  let body: Json | null = null;
  try {
    body = (await res.json()) as Json;
  } catch {
    body = null;
  }
  return { status: res.status, headers, body };
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const reviewerName = (r: Json | null | undefined): string | null => (r ? (r.login ?? r.slug ?? null) : null);

function parseThreads(pr: Json): { total: number; unresolved: number; latest: PrThreadComment | null } {
  const nodes: Json[] = (pr.reviewThreads?.nodes ?? []).filter(Boolean);
  const open = nodes.filter((t) => t.isResolved === false);
  const last = open[open.length - 1]?.comments?.nodes?.[0] as Json | undefined;
  return {
    total: pr.reviewThreads?.totalCount ?? nodes.length,
    unresolved: open.length,
    latest: last
      ? { author: last.author?.login ?? null, bodyText: str(last.bodyText).slice(0, 300), url: str(last.url), path: last.path ?? null }
      : null,
  };
}

const CLOSED_DEPLOYMENT_ENVS = ["dev", "qa", "prd"] as const;

function closedDeployments(state: unknown): NonNullable<PrItem["deployments"]> {
  const notApplicable = state === "CLOSED";
  return CLOSED_DEPLOYMENT_ENVS.map((environment) => ({
    environment,
    status: notApplicable ? "not-applicable" : "unknown",
    description: notApplicable ? "Not applicable: pull request was closed without merging" : "Deployment evidence not loaded",
    url: null,
    updatedAt: null,
  }));
}

function closedInvolvement(pr: Json, viewerLogin?: string): NonNullable<PrItem["involvement"]> {
  if (!viewerLogin) return ["participant"];
  const roles: NonNullable<PrItem["involvement"]> = [];
  if (pr.author?.login?.toLowerCase() === viewerLogin.toLowerCase()) roles.push("author");
  if ((pr.reviews?.nodes ?? []).some((review: Json) => review?.author?.login?.toLowerCase() === viewerLogin.toLowerCase())) {
    roles.push("reviewer");
  }
  if ((pr.assignees?.nodes ?? []).some((assignee: Json) => assignee?.login?.toLowerCase() === viewerLogin.toLowerCase())) {
    roles.push("assignee");
  }
  return roles.length ? roles : ["participant"];
}

/** Normalizes one GraphQL pull request. Returns null for nodes without an id. */
export function toPrItem(pr: Json | null, role: PrRole, lastKnown?: Mergeable, viewerLogin?: string): PrItem | null {
  if (!pr || typeof pr.id !== "string") return null;
  const threads = parseThreads(pr);
  const mergeable = (pr.mergeable ?? "UNKNOWN") as Mergeable;
  const reviewDecision = (pr.reviewDecision ?? null) as ReviewDecision;
  const latestCommit = pr.latestCommit?.nodes?.[0]?.commit;
  // Keep the old flat shape readable for callers/tests while querying GitHub's Commit.statusCheckRollup field.
  const rollupState = (latestCommit?.statusCheckRollup?.state ?? pr.statusCheckRollup?.state ?? null) as RollupState;
  const events: Json[] = (pr.timelineItems?.nodes ?? []).filter((n: Json | null) => n?.createdAt);
  const last = events[events.length - 1];
  const item: PrItem = {
    id: pr.id,
    number: pr.number ?? 0,
    title: str(pr.title),
    url: str(pr.url),
    repo: pr.repository?.nameWithOwner ?? "",
    author: pr.author?.login ?? null,
    role,
    isDraft: !!pr.isDraft,
    updatedAt: str(pr.updatedAt),
    mergeable,
    mergeStateStatus: str(pr.mergeStateStatus),
    reviewDecision,
    rollupState,
    commentCount: pr.comments?.totalCount ?? 0,
    threadCount: threads.total,
    unresolvedThreadCount: threads.unresolved,
    latestThread: threads.latest,
    reviews: (((role === "closed" ? pr.reviews?.nodes : null) ?? pr.latestOpinionatedReviews?.nodes ?? []) as Json[])
      .filter((n) => n?.author?.login)
      .map((n) => ({ author: n.author.login as string, state: str(n.state) })),
    reviewRequests: ((pr.reviewRequests?.nodes ?? []) as Json[])
      .map((n) => reviewerName(n?.requestedReviewer))
      .filter((n): n is string => !!n),
    requestedBy: last ? { login: last.actor?.login ?? null, at: last.createdAt } : null,
    mergedAt: pr.mergedAt ?? null,
    ...(role === "closed"
      ? {
          state: pr.state ?? undefined,
          createdAt: pr.createdAt ?? null,
          closedAt: pr.closedAt ?? null,
          mergedBy: pr.mergedBy?.login ?? null,
          mergeCommitOid: pr.mergeCommit?.oid ?? null,
          baseRefName: pr.baseRefName ?? null,
          involvement: closedInvolvement(pr, viewerLogin),
          deployments: closedDeployments(pr.state),
        }
      : {}),
    flags: null as never,
  };
  item.flags = classify({ ...item, lastKnownMergeable: lastKnown });
  // Keep the last known value visible when GitHub has not computed it yet.
  if (mergeable === "UNKNOWN" && lastKnown) item.mergeable = lastKnown;
  return item;
}

export interface BuildResult {
  dashboard: PrDashboard;
  /** True when some list was missing from a partial response. */
  partial: boolean;
}

/** Builds the dashboard from a GraphQL `data` object. Missing lists retain data only for the same viewer. */
export function buildDashboard(
  data: Json,
  previous: PrDashboard | null,
  now = new Date().toISOString(),
  errors: Json[] = [],
): BuildResult {
  const viewerLogin = typeof data?.viewer?.login === "string" ? data.viewer.login : null;
  const sameViewer = !!viewerLogin && viewerLogin.toLowerCase() === previous?.viewer?.login.toLowerCase();
  const safePrevious = sameViewer ? previous : null;
  const known = new Map<string, Mergeable>();
  for (const p of safePrevious?.mine ?? []) if (p.mergeable !== "UNKNOWN") known.set(p.id, p.mergeable);

  let partial = errors.length > 0;
  const list = (alias: string, role: PrRole, fallback: PrItem[]): PrItem[] => {
    const nodes = data?.[alias]?.nodes;
    if (!Array.isArray(nodes)) {
      partial = true;
      return fallback;
    }
    return nodes.map((n: Json) => toPrItem(n, role, known.get(n?.id), viewerLogin ?? undefined)).filter((p): p is PrItem => !!p);
  };

  const mine = list("authored", "authored", safePrevious?.mine ?? []);
  const reviewRequests = list("review", "review-requested", safePrevious?.reviewRequests ?? []);
  const reviewed = list("reviewed", "reviewed", safePrevious?.reviewed ?? []);
  const merged = list("merged", "merged", safePrevious?.merged ?? []);

  const completeClosedNode = (node: Json) =>
    ["state", "createdAt", "closedAt", "mergedAt", "mergedBy", "mergeCommit", "baseRefName", "reviews", "assignees"].every((field) =>
      Object.prototype.hasOwnProperty.call(node ?? {}, field),
    ) && Array.isArray(node?.reviews?.nodes) && Array.isArray(node?.assignees?.nodes);
  const closedAliases = ["closed", "closedReviewed"] as const;
  const closedHasErrors = errors.some((error) => closedAliases.includes(error?.path?.[0]));
  const closedLists = closedAliases.map((alias) => {
    const result = data?.[alias];
    const nodes = result?.nodes;
    if (!Array.isArray(nodes) || typeof result?.pageInfo?.hasNextPage !== "boolean") {
      partial = true;
      return { alias, nodes: [] as Json[], hasNextPage: false, complete: false };
    }
    const complete = nodes.every(completeClosedNode);
    if (!complete) partial = true;
    return { alias, nodes, hasNextPage: result.pageInfo.hasNextPage, complete };
  });
  if (closedHasErrors) partial = true;

  const closedById = new Map<string, PrItem>();
  const freshClosed: PrItem[] = [];
  const previousClosed = new Map((safePrevious?.closed ?? []).map((item) => [item.id, item]));
  for (const { alias, nodes } of closedLists) {
    for (const node of nodes) {
      const prior = previousClosed.get(node?.id);
      const nodeUncertain = !completeClosedNode(node) || errors.some((error) => error?.path?.[0] === alias);
      const item = (nodeUncertain && prior ? { ...prior } : toPrItem(node, "closed", known.get(node?.id), viewerLogin ?? undefined));
      if (!item) continue;
      const existing = closedById.get(item.id);
      const entry = existing ?? item;
      // The search proves involvement even when that review is outside the returned history page.
      if (alias === "closedReviewed" && !entry.involvement?.includes("reviewer")) {
        entry.involvement = [...(entry.involvement ?? []).filter((role) => role !== "participant"), "reviewer"];
      }
      if (!existing) {
        closedById.set(item.id, entry);
        freshClosed.push(entry);
      }
    }
  }
  const sortedFresh = freshClosed.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const freshTruncated = closedLists.some((list) => list.hasNextPage) || sortedFresh.length > 50;
  const closedPartial = closedHasErrors || closedLists.some((list) => !list.complete);
  if (closedPartial && safePrevious) {
    for (const old of safePrevious.closed) if (!closedById.has(old.id)) closedById.set(old.id, old);
  }
  const closed = [...closedById.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50);
  const closedTruncated = freshTruncated || closedById.size > 50 || (closedPartial && !!safePrevious?.closedTruncated);

  const needs = [...reviewRequests, ...mine].filter((p) => needsAttention(p.flags));
  const dashboard: PrDashboard = {
    viewer: viewerLogin ? { login: viewerLogin } : null,
    fetchedAt: now,
    needsAttention: needs,
    mine,
    conflicts: mine.filter((p) => p.flags.conflict),
    withComments: mine.filter((p) => p.flags.unresolvedThreads),
    reviewRequests,
    reviewed,
    merged,
    closed,
    closedWindowDays: 30,
    closedTruncated,
  };
  return { dashboard, partial };
}

export class GithubError extends Error {
  constructor(
    public code: "bad-token" | "rate-limited" | "network" | "graphql" | "unknown",
    message: string,
    public retryAt?: number,
  ) {
    super(message);
  }
}

/** Classifies a failed response. Returns null when the response carries usable data. */
export function failureOf(res: GraphqlResponse, now = Date.now()): GithubError | null {
  const errors: Json[] = Array.isArray(res.body?.errors) ? res.body!.errors : [];
  const msgs = errors.map((e) => str(e?.message)).join("; ");
  const retryAfter = Number(res.headers["retry-after"]);
  const reset = Number(res.headers["x-ratelimit-reset"]);
  const limited =
    res.headers["x-ratelimit-remaining"] === "0" ||
    errors.some((e) => e?.type === "RATE_LIMITED") ||
    /rate limit/i.test(msgs) ||
    res.status === 429;
  if (limited) {
    const at =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? now + retryAfter * 1000
        : Number.isFinite(reset) && reset > 0
          ? reset * 1000
          : now + 60_000;
    return new GithubError("rate-limited", "GitHub rate limit reached", at);
  }
  if (res.status === 401) return new GithubError("bad-token", "GitHub rejected the token");
  if (res.status >= 500) return new GithubError("network", `GitHub answered ${res.status}`);
  if (res.status >= 400) return new GithubError("unknown", `GitHub answered ${res.status}: ${msgs}`.trim());
  if (!res.body?.data) return new GithubError("graphql", msgs || "empty GraphQL response");
  return null;
}

/** One GraphQL request for the four lists. Throws GithubError on failure; partial data is returned. */
export async function fetchDashboard(
  token: string,
  opts: { orgs?: string[]; previous?: PrDashboard | null; transport?: Transport; now?: number } = {},
): Promise<BuildResult & { rateLimit: { cost: number; remaining: number; resetAt: string } | null }> {
  const transport = opts.transport ?? fetchTransport;
  const now = opts.now ?? Date.now();
  let res: GraphqlResponse;
  try {
    res = await transport(token, DASHBOARD_QUERY, buildSearches(opts.orgs ?? [], now));
  } catch (e) {
    throw new GithubError("network", (e as Error).message || "network error");
  }
  const failure = failureOf(res, now);
  if (failure) throw failure;
  const built = buildDashboard(
    res.body!.data,
    opts.previous ?? null,
    new Date(now).toISOString(),
    Array.isArray(res.body!.errors) ? res.body!.errors : [],
  );
  return { ...built, rateLimit: res.body!.data.rateLimit ?? null };
}

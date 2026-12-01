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
  statusCheckRollup { state }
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

export const DASHBOARD_QUERY = `
  query Dashboard($authored: String!, $review: String!, $reviewed: String!, $merged: String!) {
    viewer { login }
    authored: search(type: ISSUE, query: $authored, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
    review: search(type: ISSUE, query: $review, first: 50) { nodes { ... on PullRequest { ${REVIEW_FIELDS} } } }
    reviewed: search(type: ISSUE, query: $reviewed, first: 20) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
    merged: search(type: ISSUE, query: $merged, first: 30) { nodes { ... on PullRequest { ${MERGED_FIELDS} } } }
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
  const q = (s: string) => `${s} ${where}`.replace(/\s+/g, " ").trim();
  return {
    authored: q("is:pr is:open author:@me archived:false sort:updated-desc"),
    review: q("is:pr is:open review-requested:@me archived:false sort:updated-desc"),
    reviewed: q("is:pr is:open reviewed-by:@me -author:@me -review-requested:@me archived:false sort:updated-desc"),
    merged: q(`is:pr is:merged author:@me merged:>=${since} sort:updated-desc`),
  };
}

export interface GraphqlResponse {
  status: number;
  headers: Record<string, string>;
  body: Json | null;
}
export type Transport = (token: string, query: string, variables: Json) => Promise<GraphqlResponse>;

export const fetchTransport: Transport = async (token, query, variables) => {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${token}`, "content-type": "application/json", "user-agent": "gitkeep" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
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

/** Normalizes one GraphQL pull request. Returns null for nodes without an id. */
export function toPrItem(pr: Json | null, role: PrRole, lastKnown?: Mergeable): PrItem | null {
  if (!pr || typeof pr.id !== "string") return null;
  const threads = parseThreads(pr);
  const mergeable = (pr.mergeable ?? "UNKNOWN") as Mergeable;
  const reviewDecision = (pr.reviewDecision ?? null) as ReviewDecision;
  const rollupState = (pr.statusCheckRollup?.state ?? null) as RollupState;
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
    reviews: ((pr.latestOpinionatedReviews?.nodes ?? []) as Json[])
      .filter((n) => n?.author?.login)
      .map((n) => ({ author: n.author.login as string, state: str(n.state) })),
    reviewRequests: ((pr.reviewRequests?.nodes ?? []) as Json[])
      .map((n) => reviewerName(n?.requestedReviewer))
      .filter((n): n is string => !!n),
    requestedBy: last ? { login: last.actor?.login ?? null, at: last.createdAt } : null,
    mergedAt: pr.mergedAt ?? null,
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

/** Builds the dashboard from a GraphQL `data` object. Lists that are missing fall back to `previous`. */
export function buildDashboard(
  data: Json,
  previous: PrDashboard | null,
  now = new Date().toISOString(),
): BuildResult {
  const known = new Map<string, Mergeable>();
  for (const p of previous?.mine ?? []) if (p.mergeable !== "UNKNOWN") known.set(p.id, p.mergeable);

  let partial = false;
  const list = (alias: string, role: PrRole, fallback: PrItem[]): PrItem[] => {
    const nodes = data?.[alias]?.nodes;
    if (!Array.isArray(nodes)) {
      partial = true;
      return fallback;
    }
    return nodes.map((n: Json) => toPrItem(n, role, known.get(n?.id))).filter((p): p is PrItem => !!p);
  };

  const mine = list("authored", "authored", previous?.mine ?? []);
  const reviewRequests = list("review", "review-requested", previous?.reviewRequests ?? []);
  const reviewed = list("reviewed", "reviewed", previous?.reviewed ?? []);
  const merged = list("merged", "merged", previous?.merged ?? []);

  const needs = [...reviewRequests, ...mine].filter((p) => needsAttention(p.flags));
  const dashboard: PrDashboard = {
    viewer: data?.viewer?.login ? { login: data.viewer.login } : (previous?.viewer ?? null),
    fetchedAt: now,
    needsAttention: needs,
    mine,
    conflicts: mine.filter((p) => p.flags.conflict),
    withComments: mine.filter((p) => p.flags.unresolvedThreads),
    reviewRequests,
    reviewed,
    merged,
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
  const built = buildDashboard(res.body!.data, opts.previous ?? null, new Date(now).toISOString());
  return { ...built, rateLimit: res.body!.data.rateLimit ?? null };
}

import { failureOf, fetchTransport, GithubError, type Transport } from "./client.js";
import type { PrDetail } from "../../../src/prTypes.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const DETAIL_QUERY = `
  query Detail($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        title url state isDraft body createdAt updatedAt mergedAt additions deletions changedFiles
        baseRefName headRefName
        author { login }
        labels(first: 10) { nodes { name } }
        commits { totalCount }
        files(first: 60) { totalCount nodes { path additions deletions changeType } }
        reviews(last: 10) { nodes { author { login } state submittedAt bodyText } }
        comments(last: 8) { nodes { author { login } createdAt bodyText url } }
        statusCheckRollup {
          contexts(first: 40) {
            nodes {
              __typename
              ... on CheckRun { name conclusion status detailsUrl }
              ... on StatusContext { context state targetUrl }
            }
          }
        }
      }
    }
  }
`;

const str = (value: unknown) => (typeof value === "string" ? value : "");
const clip = (value: unknown, max: number) => str(value).slice(0, max);

function checkState(node: Json): PrDetail["checks"][number]["state"] {
  if (node.__typename === "StatusContext") {
    return node.state === "SUCCESS" ? "success" : node.state === "PENDING" || node.state === "EXPECTED" ? "pending" : "failure";
  }
  if (node.status && node.status !== "COMPLETED") return "pending";
  if (node.conclusion === "SUCCESS") return "success";
  if (node.conclusion === "NEUTRAL" || node.conclusion === "SKIPPED") return "neutral";
  return "failure";
}

export function toPrDetail(repo: string, number: number, pr: Json): PrDetail {
  const files: Json[] = (pr.files?.nodes ?? []).filter(Boolean);
  return {
    repo, number, title: str(pr.title), url: str(pr.url), state: pr.state === "MERGED" || pr.state === "CLOSED" ? pr.state : "OPEN",
    isDraft: !!pr.isDraft, author: pr.author?.login ?? null, body: clip(pr.body, 6000), baseRef: str(pr.baseRefName), headRef: str(pr.headRefName),
    createdAt: str(pr.createdAt), updatedAt: str(pr.updatedAt), mergedAt: pr.mergedAt ?? null,
    additions: pr.additions ?? 0, deletions: pr.deletions ?? 0, changedFiles: pr.changedFiles ?? files.length, commitCount: pr.commits?.totalCount ?? 0,
    labels: ((pr.labels?.nodes ?? []) as Json[]).map((node) => str(node?.name)).filter(Boolean),
    files: files.map((file) => ({ path: str(file.path), additions: file.additions ?? 0, deletions: file.deletions ?? 0, changeType: str(file.changeType) })),
    filesTruncated: (pr.files?.totalCount ?? files.length) > files.length,
    checks: ((pr.statusCheckRollup?.contexts?.nodes ?? []) as Json[]).filter(Boolean).map((node) => ({
      name: str(node.name ?? node.context), state: checkState(node), url: str(node.detailsUrl ?? node.targetUrl) || null,
    })),
    reviews: ((pr.reviews?.nodes ?? []) as Json[]).filter((node) => node?.author?.login).map((node) => ({
      author: node.author.login as string, state: str(node.state), at: node.submittedAt ?? null, body: clip(node.bodyText, 600),
    })),
    comments: ((pr.comments?.nodes ?? []) as Json[]).filter(Boolean).map((node) => ({
      author: node.author?.login ?? null, at: str(node.createdAt), body: clip(node.bodyText, 600), url: str(node.url),
    })),
  };
}

/** One pull request in full. Throws GithubError when GitHub refuses or the pull request cannot be found. */
export async function fetchPrDetail(token: string, repo: string, number: number, transport: Transport = fetchTransport): Promise<PrDetail> {
  const [owner, name] = repo.split("/");
  let response;
  try {
    response = await transport(token, DETAIL_QUERY, { owner, name, number });
  } catch (error) {
    throw new GithubError("network", (error as Error).message || "network error");
  }
  const failure = failureOf(response);
  if (failure) throw failure;
  const pr = response.body?.data?.repository?.pullRequest;
  if (!pr) throw new GithubError("unknown", "That pull request was not found");
  return toPrDetail(repo, number, pr);
}

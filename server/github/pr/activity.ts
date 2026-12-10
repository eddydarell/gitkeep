import { createHash } from "node:crypto";
import type { Announcement, AnnouncementKind, DeploymentEnvironment, PrDashboard, PrItem } from "./model.js";

interface StageSnapshot {
  status?: string;
  attempt?: string;
  live?: string;
}

export interface PrActivityRecord {
  revision: number;
  observedAt: string;
  comments: Record<string, string>;
  reviews: Record<string, string>;
  ciFailed: boolean | null;
  requestedAt: string | null;
  requested: boolean;
  state: string | null;
  stages: Partial<Record<DeploymentEnvironment, StageSnapshot>>;
  pending: { revision: number; kind: string }[];
  pendingTruncated?: boolean;
  tracking?: { repo: string; number: number; mergeSha: string; mergedAt: string; productionAt?: string };
  rebaseline?: boolean;
  rebaselineStages?: DeploymentEnvironment[];
}

export interface PrActivityData {
  accounts: Record<string, { baselineAt: string; defaultRepoBaselineAt?: string; repoBaselines?: Record<string, string>; items: Record<string, PrActivityRecord> }>;
}

export type TrackedPr = NonNullable<PrActivityRecord["tracking"]>;

/** Newly included repositories establish a fresh baseline rather than replaying excluded history. */
export function rebaselineRepositoryScope(data: PrActivityData, viewer: string, previous: string[] | null, next: string[] | null, now: string): void {
  const account = data.accounts[viewer.toLowerCase()];
  if (!account || !previous) return;
  const old = new Set(previous.map((repo) => repo.toLowerCase()));
  const added = next ? next.map((repo) => repo.toLowerCase()).filter((repo) => !old.has(repo)) : null;
  if (next === null) account.defaultRepoBaselineAt = now;
  account.repoBaselines ??= {};
  if (added) for (const repo of added) account.repoBaselines[repo] = now;
  for (const [key, record] of Object.entries(account.items)) {
    const repo = key.slice(0, key.lastIndexOf("#"));
    if (added ? added.includes(repo) : !old.has(repo)) {
      record.rebaseline = true;
      account.repoBaselines[repo] = now;
    }
  }
}

/** A mapping change must not look like a deployment or rollback in the new environment. */
export function rebaselineDeploymentMapping(data: PrActivityData, viewer: string, repo: string, changed: DeploymentEnvironment[]): void {
  const items = data.accounts[viewer.toLowerCase()]?.items ?? {};
  const prefix = `${repo.toLowerCase()}#`;
  for (const [key, record] of Object.entries(items)) {
    if (!key.startsWith(prefix)) continue;
    record.rebaselineStages = [...new Set([...(record.rebaselineStages ?? []), ...changed])];
    if (changed.includes("prd") && record.tracking) delete record.tracking.productionAt;
  }
}

/** Retain a merged PR until production, then continue looking for rollbacks for 30 days. */
export function trackedPrs(data: PrActivityData, viewer: string, now: number): TrackedPr[] {
  const items = data.accounts[viewer.toLowerCase()]?.items ?? {};
  return Object.values(items).flatMap((record) => {
    const tracked = record.tracking;
    if (!tracked) return [];
    const reached = tracked.productionAt ? Date.parse(tracked.productionAt) : NaN;
    if (Number.isFinite(reached) && now - reached > 30 * 86_400_000) return [];
    return [tracked];
  });
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const prKey = (pr: PrItem) => `${pr.repo.toLowerCase()}#${pr.number}`;
const laterThan = (value: string, previous: string) => Date.parse(value) > Date.parse(previous);

/** Refuses to acknowledge a revision newer than the one the client actually displayed. */
export function acknowledgePrActivity(data: PrActivityData, viewer: string, key: string, revision: number | undefined): boolean {
  const record = data.accounts[viewer.toLowerCase()]?.items[key];
  if (!record || revision !== record.revision) return false;
  record.pending = record.pending.filter((event) => event.revision > revision);
  record.pendingTruncated = false;
  return true;
}
const mine = (pr: PrItem, viewer: string) => pr.author?.toLowerCase() === viewer;

function initialRecord(pr: PrItem, now: string): PrActivityRecord {
  const comments: Record<string, string> = {};
  for (const event of pr.activityEvents ?? []) comments[hash(event.id)] = event.updatedAt;
  const reviews: Record<string, string> = {};
  for (const review of pr.reviews) reviews[hash(review.author.toLowerCase())] = review.state;
  const stages: PrActivityRecord["stages"] = {};
  for (const stage of pr.deployments ?? []) {
    stages[stage.environment] = {
      ...(stage.status !== "unknown" ? { status: stage.status, attempt: `${stage.version ?? ""}|${stage.updatedAt ?? ""}` } : {}),
      ...(stage.reportedLive?.status && stage.reportedLive.status !== "unknown" ? { live: stage.reportedLive.status } : {}),
    };
  }
  return { revision: 0, observedAt: now, comments, reviews, ciFailed: pr.rollupState ? pr.flags.ciFailed : null,
    requestedAt: pr.requestedBy?.at ?? null, requested: pr.role === "review-requested" && pr.flags.needsMyReview, state: pr.state ?? null, stages, pending: [] };
}

function add(record: PrActivityRecord, kind: string) {
  record.revision += 1;
  record.pending.push({ revision: record.revision, kind });
  if (record.pending.length > 40) { record.pending.splice(0, record.pending.length - 40); record.pendingTruncated = true; }
}

function summarize(pr: PrItem, kinds: string[]): Announcement {
  const name = `${pr.repo.split("/").at(-1) ?? pr.repo}#${pr.number}`;
  const kind = kinds[0] ?? "update";
  const types: Record<string, AnnouncementKind> = {
    comment: "comment", mention: "comment", review: "changes-requested", "review requested": "review-requested",
    "CI failed": "ci-failed", merged: "new-pr-merged", "deployment failed": "deployment-failed",
    "deployment reached": "deployment-reached", rollback: "deployment-rollback",
  };
  const title = pr.title.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return { id: `activity:${pr.id}:${pr.activityRevision}`, kind: types[kind] ?? "comment", attention: true, pr,
    text: `${title || name}: ${kinds.join(", ")}`.slice(0, 110) };
}

/** Updates minimal, account-scoped observations and invalidates seen marks only for observed relevant changes. */
export function observePrActivity(data: PrActivityData, marks: Record<string, string>, dashboard: PrDashboard): Announcement[] {
  const viewer = dashboard.viewer?.login.toLowerCase();
  if (!viewer || dashboard.error) return [];
  const now = dashboard.fetchedAt;
  if (!Number.isFinite(Date.parse(now))) return [];
  const first = !data.accounts[viewer];
  const account = data.accounts[viewer] ??= { baselineAt: now, items: {} };
  const items = new Map<string, PrItem>();
  for (const pr of [...dashboard.mine, ...dashboard.reviewRequests, ...(dashboard.mentioned ?? []), ...dashboard.closed]) {
    if (!pr.repo || !Number.isInteger(pr.number) || pr.number < 1) continue;
    const key = prKey(pr);
    // Prefer authored and review-requested items over the mention search's duplicate representation.
    if (!items.has(key) || pr.role === "closed") items.set(key, pr);
  }
  const announcements: Announcement[] = [];
  for (const [key, pr] of items) {
    const own = mine(pr, viewer);
    const repo = pr.repo.toLowerCase();
    account.repoBaselines ??= {};
    const repoBaseline = account.repoBaselines[repo] ??= account.defaultRepoBaselineAt ?? account.baselineAt;
    let existing = account.items[key];
    if (existing?.rebaseline) {
      const refreshed = initialRecord(pr, now);
      refreshed.revision = existing.revision;
      refreshed.pending = existing.pending;
      refreshed.pendingTruncated = existing.pendingTruncated;
      refreshed.tracking = existing.tracking;
      refreshed.rebaselineStages = existing.rebaselineStages;
      account.items[key] = refreshed;
      existing = refreshed;
    }
    const record = existing ?? initialRecord(pr, now);
    const kinds: string[] = [];
    const addKind = (kind: string) => { if (!kinds.includes(kind)) kinds.push(kind); };
    if (!existing) {
      account.items[key] = record;
      if (!first && pr.role === "review-requested" && pr.flags.needsMyReview && pr.requestedBy?.at && laterThan(pr.requestedBy.at, repoBaseline) && pr.requestedBy.login?.toLowerCase() !== viewer) addKind("review requested");
      if (!first) for (const event of pr.activityEvents ?? []) {
        if (!event.author || event.author.toLowerCase() === viewer || !laterThan(event.updatedAt, repoBaseline)) continue;
        if (own && event.kind === "change") addKind(event.label ?? "update");
        else if (own) kinds.push("comment");
        else if (event.mentionsViewer) kinds.push("mention");
      }
      if (!marks[key]) marks[key] = "baseline";
    } else {
      for (const event of pr.activityEvents ?? []) {
        const id = hash(event.id);
        const previous = record.comments[id];
        if ((!previous && laterThan(event.updatedAt, record.observedAt)) || (previous && laterThan(event.updatedAt, previous))) {
          if (event.author && event.author.toLowerCase() !== viewer && (own || event.mentionsViewer)) {
            if (event.kind === "change") addKind(event.label ?? "update");
            else kinds.push(own ? "comment" : "mention");
          }
        }
        if (!previous || laterThan(event.updatedAt, previous)) record.comments[id] = event.updatedAt;
      }
      if (own && pr.rollupState) {
        if (pr.flags.ciFailed && record.ciFailed === false) addKind("CI failed");
        record.ciFailed = pr.flags.ciFailed;
      }
      const requested = pr.role === "review-requested" && pr.flags.needsMyReview;
      if (requested && (!record.requested || (pr.requestedBy?.at && pr.requestedBy.at !== record.requestedAt)) && pr.requestedBy?.login?.toLowerCase() !== viewer) addKind("review requested");
      record.requested = requested;
      if (pr.requestedBy?.at) record.requestedAt = pr.requestedBy.at;
      if (own && pr.role !== "closed") {
        for (const review of pr.reviews) {
          const id = hash(review.author.toLowerCase());
          const previous = record.reviews[id];
          if (review.author.toLowerCase() !== viewer && previous !== review.state && ["APPROVED", "CHANGES_REQUESTED"].includes(review.state)) addKind("review");
          record.reviews[id] = review.state;
        }
      }
      if (own && pr.state === "MERGED" && record.state !== "MERGED" && pr.mergedBy && pr.mergedBy.toLowerCase() !== viewer) addKind("merged");
      if (pr.state) record.state = pr.state;
      if (own) for (const stage of pr.deployments ?? []) {
        const rebaselineStage = record.rebaselineStages?.includes(stage.environment) ?? false;
        const previous = rebaselineStage ? {} : record.stages[stage.environment] ?? {};
        if (stage.status !== "unknown" && stage.status !== "not-applicable") {
          const attempt = `${stage.version ?? ""}|${stage.updatedAt ?? ""}`;
          if (!rebaselineStage && !record.tracking?.productionAt && stage.status === "failed" && (previous.status !== "failed" || previous.attempt !== attempt)) addKind("deployment failed");
          if (!rebaselineStage && !record.tracking?.productionAt && stage.status === "deployed" && previous.status !== "deployed") addKind("deployment reached");
          previous.status = stage.status;
          previous.attempt = attempt;
        }
        const live = stage.reportedLive?.status;
        if (live && live !== "unknown" && live !== "not-applicable") {
          if (!rebaselineStage && previous.live === "included" && live === "not-included") addKind("rollback");
          previous.live = live;
        }
        record.stages[stage.environment] = previous;
        if (rebaselineStage && stage.status !== "unknown") record.rebaselineStages = record.rebaselineStages?.filter((item) => item !== stage.environment);
      }
      record.observedAt = now;
      const comments = Object.entries(record.comments);
      if (comments.length > 200) {
        comments.sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
        record.comments = Object.fromEntries(comments.slice(0, 200));
      }
    }
    if (own && pr.mergedAt && pr.mergeCommitOid && pr.state !== "CLOSED") {
      if (!record.tracking || record.tracking.mergeSha !== pr.mergeCommitOid) record.tracking = { repo: pr.repo, number: pr.number, mergeSha: pr.mergeCommitOid, mergedAt: pr.mergedAt };
      const production = pr.deployments?.find((stage) => stage.environment === "prd");
      if (production?.status === "deployed" && !record.tracking.productionAt) {
        record.tracking.productionAt = production.updatedAt && Number.isFinite(Date.parse(production.updatedAt)) ? production.updatedAt : now;
      }
    }
    for (const kind of kinds) add(record, kind);
    if (kinds.length) delete marks[key];
    pr.activityRevision = record.revision;
    pr.activitySummary = record.pending.map((event) => event.kind);
    pr.activitySummaryTruncated = record.pendingTruncated === true;
    if (kinds.length) announcements.push(summarize(pr, kinds));
  }
  return announcements;
}

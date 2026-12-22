import { EventEmitter } from "node:events";
import { fetchDashboard, GithubError, parseOrgs, type Transport } from "./client.js";
import { diffDashboards, pruneSeen } from "./diff.js";
import { createDeploymentTracker, DeploymentMappingChanged } from "./deployments.js";
import { fetchTrackedClosed } from "./tracked.js";
import type { TrackedPr } from "./activity.js";
import { filterPrRepositories, repositoriesInDashboard } from "./scope.js";
import { emptyDashboard, type Announcement, type PrDashboard, type PrDashboardError } from "./model.js";
import { resolveToken, type TokenResult } from "./token.js";

export interface PrPollerOptions {
  intervalMs?: number;
  orgs?: string[] | string;
  loadSeen?: () => string[] | undefined | Promise<string[] | undefined>;
  saveSeen?: (keys: string[]) => void | Promise<void>;
  resolveToken?: () => Promise<TokenResult>;
  transport?: Transport;
  now?: () => number;
  maxBackoffMs?: number;
  deploymentTracker?: { enrich(token: string, dashboard: PrDashboard): Promise<PrDashboard> };
  /** Persist minimal observations and return updates discovered since the previous poll. */
  trackActivity?: (dashboard: PrDashboard) => Promise<Announcement[]>;
  loadTracked?: (viewer: string, now: number) => Promise<TrackedPr[]>;
  loadRepositoryFilter?: (viewer: string) => Promise<string[] | null>;
}

export interface PrPoller {
  on(event: "dashboard", fn: (d: PrDashboard) => void): this;
  on(event: "announce", fn: (a: Announcement[]) => void): this;
}

export class PrPoller extends EventEmitter {
  private dashboard: PrDashboard | null = null;
  private repoCandidates: string[] = [];
  private repoViewer: string | null = null;
  private seen = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private generation = 0;
  private inflight: Promise<PrDashboard> | null = null;
  private failures = 0;
  private pausedUntil = 0;
  private retainedCursor = 0;
  private scopeGeneration = 0;
  private loaded = false;
  private readonly intervalMs: number;
  private readonly orgs: string[];
  private readonly now: () => number;
  private readonly deploymentTracker: { enrich(token: string, dashboard: PrDashboard): Promise<PrDashboard> };

  constructor(private readonly opts: PrPollerOptions = {}) {
    super();
    this.intervalMs = opts.intervalMs ?? Number(process.env.GITKEEP_PR_INTERVAL_MS ?? 60_000);
    this.orgs = parseOrgs(opts.orgs ?? process.env.GITKEEP_GH_ORGS);
    this.now = opts.now ?? Date.now;
    this.deploymentTracker = opts.deploymentTracker ?? createDeploymentTracker();
  }

  get latest(): PrDashboard | null {
    return this.dashboard;
  }

  get availableRepositories(): string[] { return [...this.repoCandidates]; }

  /** Prevent an in-flight poll from publishing after local monitoring settings change. */
  invalidateScope(): void { this.scopeGeneration++; }

  /** Wait for an older poll before applying changed settings. */
  async refreshScope(): Promise<PrDashboard> {
    if (this.inflight) await this.inflight;
    return this.refresh();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    void this.refresh().finally(() => this.schedule());
  }

  async stop(): Promise<void> {
    this.running = false;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.inflight?.catch(() => undefined);
  }

  clear(): void {
    this.dashboard = null;
    this.repoCandidates = [];
    this.repoViewer = null;
  }

  /** Polls now. Concurrent calls share one request. A pause for a rate limit is honoured. */
  refresh(): Promise<PrDashboard> {
    this.inflight ??= this.poll().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private schedule(): void {
    if (!this.running) return;
    const backoff = Math.min(this.intervalMs * 2 ** Math.max(0, this.failures - 1), this.opts.maxBackoffMs ?? 600_000);
    const wait = Math.max(this.failures ? backoff : this.intervalMs, this.pausedUntil - this.now());
    this.timer = setTimeout(() => void this.refresh().finally(() => this.schedule()), wait);
    this.timer.unref?.();
  }

  private async loadSeen(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.seen = new Set((await this.opts.loadSeen?.()) ?? []);
    } catch {
      this.seen = new Set();
    }
  }

  private publish(d: PrDashboard): PrDashboard {
    this.dashboard = d;
    this.emit("dashboard", d);
    return d;
  }

  /** Keeps the last good lists and attaches the error. */
  private fail(error: PrDashboardError): PrDashboard {
    const base = this.dashboard ?? emptyDashboard();
    return this.publish({ ...base, fetchedAt: new Date(this.now()).toISOString(), error });
  }

  private async poll(): Promise<PrDashboard> {
    const generation = this.generation;
    const stopped = () => generation !== this.generation;
    const startedScope = this.scopeGeneration;
    await this.loadSeen();
    if (stopped()) return this.dashboard ?? emptyDashboard();
    if (this.pausedUntil > this.now() && this.dashboard) return this.dashboard;

    const tok = await (this.opts.resolveToken ?? resolveToken)();
    if (stopped()) return this.dashboard ?? emptyDashboard();
    if ("error" in tok) {
      this.failures++;
      return this.fail({ code: "no-auth", message: "No GitHub credentials found.", hint: "gh auth login" });
    }

    try {
      const previous = this.dashboard?.error ? { ...this.dashboard, error: undefined } : this.dashboard;
      const res = await fetchDashboard(tok.token, { orgs: this.orgs, previous, transport: this.opts.transport, now: this.now() });
      if (stopped()) return this.dashboard ?? emptyDashboard();
      if (startedScope !== this.scopeGeneration) return this.dashboard ?? emptyDashboard();
      this.failures = 0;
      let base = res.dashboard;
      let selected: string[] | null = null;
      if (base.viewer) {
        const viewer = base.viewer.login.toLowerCase();
        if (this.repoViewer !== viewer) { this.repoCandidates = []; this.repoViewer = viewer; }
        const candidates = new Map([...this.repoCandidates, ...repositoriesInDashboard(base)].map((repo) => [repo.toLowerCase(), repo]));
        this.repoCandidates = [...candidates.values()].sort((a, b) => a.localeCompare(b)).slice(0, 1000);
        selected = await this.opts.loadRepositoryFilter?.(viewer) ?? null;
        base = filterPrRepositories(base, selected);
      }
      if (base.viewer && this.opts.loadTracked) {
        const allowed = selected ? new Set(selected.map((repo) => repo.toLowerCase())) : null;
        const tracked = (await this.opts.loadTracked(base.viewer.login, this.now())).filter((pr) => !allowed || allowed.has(pr.repo.toLowerCase()));
        if (stopped()) return this.dashboard ?? emptyDashboard();
        const visible = new Set(base.closed.map((pr) => `${pr.repo.toLowerCase()}#${pr.number}`));
        const missing = tracked.filter((pr) => !visible.has(`${pr.repo.toLowerCase()}#${pr.number}`));
        if (missing.length) {
          const offset = this.retainedCursor % missing.length;
          const rotated = [...missing.slice(offset), ...missing.slice(0, offset)];
          this.retainedCursor = (offset + Math.min(100, missing.length)) % missing.length;
          const retained = await fetchTrackedClosed(tok.token, rotated, { transport: this.opts.transport, now: this.now(), viewer: base.viewer.login });
          if (stopped()) return this.dashboard ?? emptyDashboard();
          base = { ...base, closed: [...base.closed, ...retained.items], trackingIncomplete: retained.incomplete };
        }
      }
      const next = await this.deploymentTracker.enrich(tok.token, base);
      if (stopped()) return this.dashboard ?? emptyDashboard();
      if (startedScope !== this.scopeGeneration) return this.dashboard ?? emptyDashboard();
      if (res.partial) next.error = { code: "graphql", message: "GitHub returned partial data" };
      const rl = res.rateLimit;
      this.pausedUntil =
        rl && rl.remaining < Math.max(1, rl.cost) * 5 ? Date.parse(rl.resetAt) || 0 : 0;

      let out: Announcement[];
      if (this.opts.trackActivity) {
        const updates = await this.opts.trackActivity(next);
        if (stopped()) return this.dashboard ?? emptyDashboard();
        if (startedScope !== this.scopeGeneration) return this.dashboard ?? emptyDashboard();
        const labels: Partial<Record<Announcement["kind"], string>> = { comment: "comments", "review-requested": "review requests", "ci-failed": "CI failures", "deployment-failed": "deployment failures", "deployment-reached": "deployments", "deployment-rollback": "rollbacks", "changes-requested": "reviews", "new-pr-merged": "merges" };
        const kinds = [...new Set(updates.map((item) => labels[item.kind] ?? "updates"))];
        out = updates.length > 1 ? [{ ...updates[0], id: `batch:${updates.map((item) => item.id).join("|")}`, text: `${updates.length} PRs: ${kinds.join(", ")}`.slice(0, 110) }] : updates;
      } else {
        const fresh = this.seen.size === 0;
        const announcements = diffDashboards(fresh ? null : previous, next, this.seen);
        for (const a of announcements) this.seen.add(a.id);
        pruneSeen(next, this.seen);
        await this.persist();
        out = fresh ? this.summarize(announcements) : announcements;
      }
      this.publish(next);
      if (out.length) this.emit("announce", out);
      return next;
    } catch (e) {
      if (stopped()) return this.dashboard ?? emptyDashboard();
      if (e instanceof DeploymentMappingChanged) return this.dashboard ?? emptyDashboard();
      const err = e instanceof GithubError ? e : new GithubError("unknown", (e as Error).message);
      this.failures++;
      if (err.code === "rate-limited") this.pausedUntil = err.retryAt ?? this.now() + 60_000;
      return this.fail({
        code: err.code,
        message: err.message,
        ...(err.code === "bad-token" ? { hint: "gh auth login" } : {}),
        ...(err.retryAt ? { retryAt: err.retryAt } : {}),
      });
    }
  }

  /** On a fresh start, at most one announcement for everything that needs attention. */
  private summarize(all: Announcement[]): Announcement[] {
    const attention = all.filter((a) => a.attention);
    if (attention.length === 0) return [];
    const first = attention[0];
    if (attention.length === 1) return [first];
    return [{ ...first, id: `summary:${first.id}`, text: `${attention.length} PRs need your attention`.slice(0, 70) }];
  }

  private async persist(): Promise<void> {
    try {
      await this.opts.saveSeen?.([...this.seen]);
    } catch {
      /* persistence is best effort */
    }
  }
}

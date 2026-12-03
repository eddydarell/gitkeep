import { EventEmitter } from "node:events";
import { fetchDashboard, GithubError, parseOrgs, type Transport } from "./client.js";
import { diffDashboards, pruneSeen } from "./diff.js";
import { createDeploymentTracker } from "./deployments.js";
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
}

export interface PrPoller {
  on(event: "dashboard", fn: (d: PrDashboard) => void): this;
  on(event: "announce", fn: (a: Announcement[]) => void): this;
}

export class PrPoller extends EventEmitter {
  private dashboard: PrDashboard | null = null;
  private seen = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inflight: Promise<PrDashboard> | null = null;
  private failures = 0;
  private pausedUntil = 0;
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

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.refresh().finally(() => this.schedule());
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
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
    await this.loadSeen();
    if (this.pausedUntil > this.now() && this.dashboard) return this.dashboard;

    const tok = await (this.opts.resolveToken ?? resolveToken)();
    if ("error" in tok) {
      this.failures++;
      return this.fail({ code: "no-auth", message: "No GitHub credentials found.", hint: "gh auth login" });
    }

    try {
      const previous = this.dashboard?.error ? { ...this.dashboard, error: undefined } : this.dashboard;
      const res = await fetchDashboard(tok.token, { orgs: this.orgs, previous, transport: this.opts.transport, now: this.now() });
      this.failures = 0;
      const next = await this.deploymentTracker.enrich(tok.token, res.dashboard);
      if (res.partial) next.error = { code: "graphql", message: "GitHub returned partial data" };
      const rl = res.rateLimit;
      this.pausedUntil =
        rl && rl.remaining < Math.max(1, rl.cost) * 5 ? Date.parse(rl.resetAt) || 0 : 0;

      const fresh = this.seen.size === 0;
      const announcements = diffDashboards(fresh ? null : previous, next, this.seen);
      // On a fresh start everything currently visible is recorded without being announced one by one.
      for (const a of announcements) this.seen.add(a.id);
      pruneSeen(next, this.seen);
      await this.persist();

      this.publish(next);
      const out = fresh ? this.summarize(announcements) : announcements;
      if (out.length) this.emit("announce", out);
      return next;
    } catch (e) {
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

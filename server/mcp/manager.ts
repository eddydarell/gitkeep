import { EventEmitter } from "node:events";
import type { ConnectorInfo, ConnectorState, Signal, SignalBoard, SignalSeenData } from "../../src/signalTypes.js";
import { adapterIds, adapters, type Adapter } from "./adapters/index.js";
import { classify, McpConnection, type ManagedConnection } from "./client.js";
import { loadMcpConfig, type LoadedMcpConfig, type ServerConfig } from "./config.js";
import { observeWorkSignal } from "./work-activity.js";
import { migrateLegacyWorkKeys } from "./legacy-work-keys.js";

export interface ConnectorManagerOptions {
  loadConfig?: () => Promise<LoadedMcpConfig>;
  connect?: (config: ServerConfig, allow: string[]) => ManagedConnection;
  /** UI on/off choices, by connector id. They win over "enabled" in mcp.json. */
  loadEnabled?: () => Record<string, boolean> | Promise<Record<string, boolean>>;
  saveEnabled?: (id: string, enabled: boolean) => void | Promise<void>;
  loadProjectFilters?: () => Record<string, string[]> | Promise<Record<string, string[]>>;
  saveProjectFilters?: (filters: Record<string, string[]>) => void | Promise<void>;
  /** Dismissed signals: key -> the revision that was dismissed. */
  loadDismissed?: () => Record<string, string> | Promise<Record<string, string>>;
  saveDismissed?: (dismissed: Record<string, string>) => void | Promise<void>;
  loadSeen?: () => SignalSeenData | Promise<SignalSeenData>;
  saveSeen?: (data: SignalSeenData) => void | Promise<void>;
  now?: () => number;
  maxBackoffMs?: number;
}

export class WorkSeenConflict extends Error {}

interface Entry {
  config: ServerConfig;
  adapter: Adapter;
  connection: ManagedConnection | null;
  state: ConnectorState;
  message?: string;
  lastSuccessAt?: number;
  lastAttemptAt?: number;
  signals: Signal[];
  availableProjects: string[];
  failures: number;
  announcedFailure: boolean;
  pausedUntil: number;
  timer: NodeJS.Timeout | null;
  inflight: Promise<void> | null;
}

export interface ConnectorManager {
  on(event: "board", listener: (board: SignalBoard) => void): this;
  on(event: "announce", listener: (text: string) => void): this;
}

/**
 * Runs the configured MCP connectors: polls each adapter, keeps the last good signals, and describes how fresh they are.
 * Nothing here writes to a remote service. Titles and bodies stay in memory; only on/off choices and dismissed keys persist.
 */
export class ConnectorManager extends EventEmitter {
  private entries = new Map<string, Entry>();
  private config: LoadedMcpConfig | null = null;
  private enabled: Record<string, boolean> = {};
  private projectFilters: Record<string, string[]> = {};
  private dismissed: Record<string, string> = {};
  private seen: SignalSeenData = { initialized: {}, records: {} };
  private seenDirty = false;
  private seenSave: Promise<void> | null = null;
  private running = false;
  private generation = 0;
  private readonly now: () => number;

  constructor(private readonly options: ConnectorManagerOptions = {}) {
    super();
    this.now = options.now ?? Date.now;
  }

  async start(polling = true) {
    if (this.running) return;
    this.running = polling;
    const generation = ++this.generation;
    this.enabled = { ...(await this.options.loadEnabled?.()) };
    this.projectFilters = { ...(await this.options.loadProjectFilters?.()) };
    this.dismissed = { ...(await this.options.loadDismissed?.()) };
    const seen = await this.options.loadSeen?.();
    this.seen = { initialized: { ...seen?.initialized }, records: { ...seen?.records }, observations: { ...seen?.observations }, watchInitialized: { ...seen?.watchInitialized }, lastPollAt: { ...seen?.lastPollAt } };
    this.config = await (this.options.loadConfig ?? (() => loadMcpConfig(adapterIds)))();
    if (generation !== this.generation) return;
    this.entries.clear();
    for (const config of this.config.servers) {
      this.entries.set(config.id, {
        config, adapter: adapters[config.adapter], connection: null, state: polling ? "connecting" : "disabled", message: polling ? undefined : "Paused while demo mode is active.", signals: [], availableProjects: [], failures: 0, announcedFailure: false, pausedUntil: 0, timer: null, inflight: null,
      });
    }
    const migration = migrateLegacyWorkKeys(this.seen, this.dismissed, this.config.servers.filter((entry) => adapters[entry.adapter].source === "azure-devops").map((entry) => ({ id: entry.id, organization: typeof entry.options.organization === "string" ? entry.options.organization : undefined })));
    if (migration.seenChanged) { this.seenDirty = true; await this.persistSeen(); }
    if (migration.dismissedChanged) { try { await this.options.saveDismissed?.(this.dismissed); } catch { /* Retry migration on the next start. */ } }
    this.entries.forEach((entry) => {
      if (!polling || !this.isEnabled(entry)) entry.state = "disabled";
      else void this.poll(entry).finally(() => this.schedule(entry));
    });
    this.emit("board", this.board());
  }

  async stop() {
    this.running = false;
    this.generation += 1;
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      await entry.connection?.close();
      entry.connection = null;
    }
    await Promise.allSettled([...this.entries.values()].map((entry) => entry.inflight).filter((flight): flight is Promise<void> => Boolean(flight)));
    for (const entry of this.entries.values()) {
      entry.signals = [];
      entry.state = "disabled";
      entry.message = "Paused while demo mode is active.";
    }
    this.emit("board", this.board());
  }

  private isEnabled(entry: Entry) {
    return this.enabled[entry.config.id] ?? entry.config.enabled;
  }

  private interval(entry: Entry) {
    return entry.config.pollSeconds * 1000;
  }

  private schedule(entry: Entry) {
    if (!this.running || !this.isEnabled(entry)) return;
    if (entry.timer) clearTimeout(entry.timer);
    const backoff = Math.min(this.interval(entry) * 2 ** Math.max(0, entry.failures - 1), this.options.maxBackoffMs ?? 600_000);
    const wait = Math.max(entry.failures ? backoff : this.interval(entry), entry.pausedUntil - this.now());
    entry.timer = setTimeout(() => void this.poll(entry).finally(() => this.schedule(entry)), wait);
    entry.timer.unref?.();
  }

  private poll(entry: Entry): Promise<void> {
    entry.inflight ??= this.pollOnce(entry).finally(() => { entry.inflight = null; });
    return entry.inflight;
  }

  private async pollOnce(entry: Entry) {
    const generation = this.generation;
    const stopped = () => generation !== this.generation;
    if (!this.isEnabled(entry)) return;
    const now = this.now();
    if (entry.pausedUntil > now && entry.signals.length) return;
    entry.lastAttemptAt = now;
    const news: { title: string; updates: string[] }[] = [];
    try {
      entry.connection ??= this.connection(entry);
      const retainedWork = Object.entries(this.seen.observations ?? {}).flatMap(([key, observation]) => {
        if (observation.rebaseline || observation.connectorId !== entry.config.id || !observation.project || !Number.isSafeInteger(observation.itemId) || observation.itemId! < 1) return [];
        if (observation.outOfScope && !observation.uncertain && this.seen.records[key]?.revision === `work:${observation.sequence}`) return [];
        return [{ project: observation.project, id: observation.itemId!, sourceRevision: observation.sourceRevision }];
      });
      const allowedProjects = this.projectFilters[entry.config.id] ?? null;
      const result = await entry.adapter.poll(entry.connection, entry.config.options, { connectorId: entry.config.id, now, allowedProjects, retainedWork, historyBudget: { remaining: 30 } });
      if (stopped()) return;
      if (!this.isEnabled(entry) || JSON.stringify(allowedProjects) !== JSON.stringify(this.projectFilters[entry.config.id] ?? null)) return;
      this.seen.observations ??= {};
      const knownAtStart = new Set([...Object.keys(this.seen.observations), ...entry.signals.map((signal) => signal.key)]);
      this.seen.watchInitialized ??= {};
      this.seen.lastPollAt ??= {};
      let historyIncomplete = false;
      const initialized = this.seen.watchInitialized[entry.config.id] === true;
      entry.signals = result.signals.map((signal) => {
        const previous = this.seen.observations![signal.key];
        const observed = observeWorkSignal(signal, previous?.rebaseline ? undefined : previous, initialized && !previous?.rebaseline, this.seen.lastPollAt![entry.config.id]);
        if (previous?.rebaseline && observed.observation) {
          observed.observation.sequence = previous.sequence;
          observed.observation.pending = [...previous.pending];
          observed.signal.revision = `work:${previous.sequence}`;
          observed.signal.updateSummary = [...previous.pending];
        }
        if (observed.observation) {
          const itemId = Number(signal.key.match(/#(\d+)$/)?.[1]);
          observed.observation.connectorId = entry.config.id;
          const project = signal.watch?.project ?? signal.scope;
          if (project && Number.isSafeInteger(itemId) && itemId > 0) { observed.observation.project = project; observed.observation.itemId = itemId; }
          observed.observation.outOfScope = signal.watch?.outOfScope === true;
          if (JSON.stringify(previous) !== JSON.stringify(observed.observation)) this.seenDirty = true;
          this.seen.observations![signal.key] = observed.observation;
          const mark = this.seen.records[signal.key];
          // Migrate existing seen revisions only when the source has not changed.
          if (!previous && mark?.revision === signal.revision) { mark.revision = observed.signal.revision; this.seenDirty = true; }
          else if (!previous && initialized && observed.baseline && !mark && !observed.incomplete) {
            this.seen.records[signal.key] = { revision: observed.signal.revision, seenAt: null };
            this.seenDirty = true;
          }
        }
        if (observed.updates.length) news.push({ title: signal.title, updates: observed.updates });
        historyIncomplete ||= observed.incomplete;
        return observed.signal;
      });
      if (historyIncomplete) result.partial = result.partial ? `${result.partial}; some work item history is incomplete` : "Some work item history is incomplete";
      if (!result.partial) {
        if (!initialized) { this.seen.watchInitialized[entry.config.id] = true; this.seenDirty = true; }
        this.seen.lastPollAt[entry.config.id] = now;
        this.seenDirty = true;
      }
      if (result.availableProjects) entry.availableProjects = result.availableProjects;
      if (!this.seen.initialized[entry.config.id]) {
        for (const signal of entry.signals) {
          if (!this.seen.records[signal.key] && !knownAtStart.has(signal.key)) {
            this.seen.records[signal.key] = { revision: signal.revision, seenAt: null };
            this.seenDirty = true;
          }
        }
        if (!result.partial) { this.seen.initialized[entry.config.id] = true; this.seenDirty = true; }
      }
      if (this.seenDirty) await this.persistSeen();
      entry.state = result.partial ? "partial" : "connected";
      entry.message = result.partial;
      entry.lastSuccessAt = this.now();
      entry.failures = 0;
      entry.pausedUntil = 0;
    } catch (error) {
      if (stopped()) return;
      if (!this.isEnabled(entry)) return;
      const failure = classify(error);
      entry.failures += 1;
      entry.message = failure.message;
      entry.state = failure.code === "permission-denied" ? "permission-denied" : failure.code === "rate-limited" ? "rate-limited" : "disconnected";
      if (failure.code === "rate-limited") entry.pausedUntil = this.now() + 60_000;
      if (failure.code === "connect" || failure.code === "timeout") {
        await entry.connection?.close();
        entry.connection = null;
      }
    }
    this.emit("board", this.board());
    if (news.length === 1) this.emit("announce", `${news[0].title}: ${news[0].updates.join(", ")}`.slice(0, 110));
    else if (news.length > 1) this.emit("announce", `${news.length} tickets: ${[...new Set(news.flatMap((item) => item.updates))].join(", ")}`.slice(0, 110));
    const failed = ["partial", "disconnected", "permission-denied", "rate-limited"].includes(entry.state);
    if (failed && !entry.announcedFailure) {
      entry.announcedFailure = true;
      this.emit("announce", `${entry.adapter.label} connection needs attention`);
    } else if (entry.announcedFailure && entry.state === "connected") {
      entry.announcedFailure = false;
      this.emit("announce", `${entry.adapter.label} connection restored`);
    }
  }

  private connection(entry: Entry): ManagedConnection {
    const { config, adapter } = entry;
    const allow = config.allowTools ? adapter.tools.filter((tool) => config.allowTools!.includes(tool)) : adapter.tools;
    return (this.options.connect ?? ((cfg, tools) => new McpConnection(cfg, tools)))(config, allow);
  }

  /** Polls now. Concurrent callers share one request. */
  async refresh(id?: string) {
    await Promise.all([...this.entries.values()].filter((entry) => !id || entry.config.id === id).map((entry) => this.poll(entry)));
    return this.board();
  }

  async setEnabled(id: string, enabled: boolean) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.enabled[id] = enabled;
    await this.options.saveEnabled?.(id, enabled);
    if (enabled && this.running) {
      entry.state = "connecting";
      entry.failures = 0;
      void this.poll(entry).finally(() => this.schedule(entry));
    } else if (enabled) {
      entry.state = "disabled";
      entry.message = "Paused while demo mode is active.";
    } else {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      await entry.connection?.close();
      entry.connection = null;
      entry.signals = [];
      entry.state = "disabled";
      entry.announcedFailure = false;
      entry.message = undefined;
    }
    this.emit("board", this.board());
    return true;
  }

  /** Changes the local project filter; null monitors all accessible projects. */
  async setProjects(id: string, projects: string[] | null) {
    const entry = this.entries.get(id);
    if (!entry || entry.adapter.source !== "azure-devops") return false;
    if (projects && (!projects.length || projects.some((project) => !entry.availableProjects.includes(project)))) return false;
    const previous = this.projectFilters[id] ?? null;
    const filters = { ...this.projectFilters };
    if (projects === null) delete filters[id];
    else filters[id] = [...new Set(projects)];
    await this.options.saveProjectFilters?.(filters);
    this.projectFilters = filters;
    // Newly included existing items become a baseline, while existing unseen marks remain intact.
    if (previous) for (const observation of Object.values(this.seen.observations ?? {})) {
      if (observation.connectorId !== id || !observation.project || previous.includes(observation.project)) continue;
      if (projects === null || projects.includes(observation.project)) observation.rebaseline = true;
    }
    this.seen.initialized[id] = false;
    this.seen.watchInitialized ??= {};
    this.seen.watchInitialized[id] = false;
    this.seenDirty = true;
    await this.persistSeen();
    if (entry.inflight) await entry.inflight;
    if (this.running && this.isEnabled(entry)) await this.poll(entry);
    else this.emit("board", this.board());
    return true;
  }

  private async persistSeen() {
    if (this.seenSave) {
      await this.seenSave;
      if (this.seenDirty) await this.persistSeen();
      return;
    }
    if (!this.seenDirty) return;
    const snapshot = structuredClone(this.seen);
    this.seenDirty = false;
    const saving = Promise.resolve().then(() => this.options.saveSeen?.(snapshot)).then(() => undefined, () => { this.seenDirty = true; }).finally(() => {
      if (this.seenSave === saving) this.seenSave = null;
    });
    this.seenSave = saving;
    await saving;
  }

  /** Acknowledge only the revision the user saw, even if a newer one arrives concurrently. */
  async markSeen(key: string, revision: string, marked: boolean, sourceRevision?: number) {
    const signal = [...this.entries.values()].flatMap((entry) => entry.signals).find((item) => item.key === key);
    if (!signal) return false;
    if (marked && signal.watch && sourceRevision !== signal.watch.sourceRevision) throw new WorkSeenConflict("The ticket changed after it was displayed");
    if (marked) {
      this.seen.records[key] = { revision, seenAt: new Date(this.now()).toISOString() };
      const observation = this.seen.observations?.[key];
      if (observation && revision === signal.revision) {
        observation.pending = [];
        if (signal.historyIncomplete && signal.watch) Object.assign(observation, { sourceRevision: signal.watch.sourceRevision, state: signal.watch.state, assignee: signal.watch.assignee, comments: signal.watch.comments, uncertain: false, uncertainty: undefined });
      }
    } else delete this.seen.records[key];
    this.seenDirty = true;
    await this.persistSeen();
    if (this.seenDirty) throw new Error("Could not save seen status");
    this.emit("board", this.board());
    return true;
  }

  /** Hides a signal from this device until its revision changes. Does nothing at the source. */
  async dismiss(key: string) {
    const signal = [...this.entries.values()].flatMap((entry) => entry.signals).find((item) => item.key === key);
    if (!signal) return false;
    this.dismissed[key] = signal.revision;
    await this.options.saveDismissed?.(this.dismissed);
    this.emit("board", this.board());
    return true;
  }

  private fresh(entry: Entry) {
    if (entry.state !== "connected" && entry.state !== "partial") return false;
    return entry.lastSuccessAt !== undefined && this.now() - entry.lastSuccessAt <= Math.max(this.interval(entry) * 3, 120_000);
  }

  board(): SignalBoard {
    const connectors: ConnectorInfo[] = [];
    const signals: Signal[] = [];
    let dismissed = 0;
    const live = new Set<string>();
    for (const entry of this.entries.values()) {
      const fresh = this.fresh(entry);
      const visible = entry.signals.filter((signal) => {
        live.add(signal.key);
        if (this.dismissed[signal.key] === signal.revision) { dismissed += 1; return false; }
        return true;
      });
      const state: ConnectorState = (entry.state === "connected" || entry.state === "partial") && !fresh ? "stale" : entry.state;
      connectors.push({
        id: entry.config.id,
        label: entry.config.label,
        source: entry.adapter.source,
        transport: entry.config.transport,
        enabled: this.isEnabled(entry),
        state,
        message: entry.message,
        lastSuccessAt: entry.lastSuccessAt ? new Date(entry.lastSuccessAt).toISOString() : undefined,
        lastAttemptAt: entry.lastAttemptAt ? new Date(entry.lastAttemptAt).toISOString() : undefined,
        signalCount: visible.length,
        ...(entry.adapter.source === "azure-devops" ? { availableProjects: [...entry.availableProjects], selectedProjects: this.projectFilters[entry.config.id] ?? null } : {}),
      });
      visible.forEach((signal) => {
        const mark = this.seen.records[signal.key];
        signals.push({ ...signal, stale: !fresh, seen: mark?.revision === signal.revision, seenAt: mark?.revision === signal.revision ? mark.seenAt : null });
      });
    }
    const order = { now: 0, next: 1, later: 2 } as const;
    signals.sort((a, b) => Number(!!a.seen) - Number(!!b.seen) || Number(!!a.stale) - Number(!!b.stale) || order[a.severity] - order[b.severity] || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return {
      connectors,
      signals,
      dismissed,
      problems: this.config?.problems ?? [],
      unconfigured: this.config ? !this.config.exists : true,
      fetchedAt: new Date(this.now()).toISOString(),
    };
  }
}

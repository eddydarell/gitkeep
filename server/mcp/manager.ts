import { EventEmitter } from "node:events";
import type { ConnectorInfo, ConnectorState, Signal, SignalBoard } from "../../src/signalTypes.js";
import { adapterIds, adapters, type Adapter } from "./adapters/index.js";
import { classify, McpConnection, type ManagedConnection } from "./client.js";
import { loadMcpConfig, type LoadedMcpConfig, type ServerConfig } from "./config.js";

export interface ConnectorManagerOptions {
  loadConfig?: () => Promise<LoadedMcpConfig>;
  connect?: (config: ServerConfig, allow: string[]) => ManagedConnection;
  /** UI on/off choices, by connector id. They win over "enabled" in mcp.json. */
  loadEnabled?: () => Record<string, boolean> | Promise<Record<string, boolean>>;
  saveEnabled?: (id: string, enabled: boolean) => void | Promise<void>;
  /** Dismissed signals: key -> the revision that was dismissed. */
  loadDismissed?: () => Record<string, string> | Promise<Record<string, string>>;
  saveDismissed?: (dismissed: Record<string, string>) => void | Promise<void>;
  now?: () => number;
  maxBackoffMs?: number;
}

interface Entry {
  config: ServerConfig;
  adapter: Adapter;
  connection: ManagedConnection | null;
  state: ConnectorState;
  message?: string;
  lastSuccessAt?: number;
  lastAttemptAt?: number;
  signals: Signal[];
  failures: number;
  pausedUntil: number;
  timer: NodeJS.Timeout | null;
  inflight: Promise<void> | null;
}

export interface ConnectorManager {
  on(event: "board", listener: (board: SignalBoard) => void): this;
}

/**
 * Runs the configured MCP connectors: polls each adapter, keeps the last good signals, and describes how fresh they are.
 * Nothing here writes to a remote service. Titles and bodies stay in memory; only on/off choices and dismissed keys persist.
 */
export class ConnectorManager extends EventEmitter {
  private entries = new Map<string, Entry>();
  private config: LoadedMcpConfig | null = null;
  private enabled: Record<string, boolean> = {};
  private dismissed: Record<string, string> = {};
  private running = false;
  private readonly now: () => number;

  constructor(private readonly options: ConnectorManagerOptions = {}) {
    super();
    this.now = options.now ?? Date.now;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.enabled = { ...(await this.options.loadEnabled?.()) };
    this.dismissed = { ...(await this.options.loadDismissed?.()) };
    this.config = await (this.options.loadConfig ?? (() => loadMcpConfig(adapterIds)))();
    for (const config of this.config.servers) {
      this.entries.set(config.id, {
        config, adapter: adapters[config.adapter], connection: null, state: "connecting", signals: [], failures: 0, pausedUntil: 0, timer: null, inflight: null,
      });
    }
    this.entries.forEach((entry) => {
      if (!this.isEnabled(entry)) entry.state = "disabled";
      else void this.poll(entry).finally(() => this.schedule(entry));
    });
    this.emit("board", this.board());
  }

  async stop() {
    this.running = false;
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      await entry.connection?.close();
      entry.connection = null;
    }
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
    if (!this.isEnabled(entry)) return;
    const now = this.now();
    if (entry.pausedUntil > now && entry.signals.length) return;
    entry.lastAttemptAt = now;
    try {
      entry.connection ??= this.connection(entry);
      const result = await entry.adapter.poll(entry.connection, entry.config.options, { connectorId: entry.config.id, now });
      entry.signals = result.signals;
      entry.state = result.partial ? "partial" : "connected";
      entry.message = result.partial;
      entry.lastSuccessAt = this.now();
      entry.failures = 0;
      entry.pausedUntil = 0;
    } catch (error) {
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
    if (enabled) {
      entry.state = "connecting";
      entry.failures = 0;
      void this.poll(entry).finally(() => this.schedule(entry));
    } else {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      await entry.connection?.close();
      entry.connection = null;
      entry.signals = [];
      entry.state = "disabled";
      entry.message = undefined;
    }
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
      });
      visible.forEach((signal) => signals.push({ ...signal, stale: !fresh }));
    }
    const order = { now: 0, next: 1, later: 2 } as const;
    signals.sort((a, b) => Number(!!a.stale) - Number(!!b.stale) || order[a.severity] - order[b.severity] || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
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

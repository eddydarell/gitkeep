// Shared by the bridge (server/mcp) and the interface.
export type SignalSource = "azure-devops" | "kubernetes" | "azure" | "slack";

/** now: needs a decision today; next: actionable; later: context only. */
export type SignalSeverity = "now" | "next" | "later";

export interface Signal {
  /** Stable across polls: source + account + item. Used for deduplication and dismissal. */
  key: string;
  source: SignalSource;
  connectorId: string;
  kind: string;
  severity: SignalSeverity;
  title: string;
  /** Why this is shown, e.g. "Assigned to you · Active". */
  reason: string;
  url?: string;
  /** Project, namespace, workspace or similar. */
  scope?: string;
  updatedAt: string;
  /** Changes when the item materially changes; a dismissed signal resurfaces when it does. */
  revision: string;
  /** Set by the bridge when the connector could not confirm this recently. Stale signals are not counted. */
  stale?: boolean;
}

export type ConnectorState =
  | "disabled"
  | "connecting"
  | "connected"
  | "partial"
  | "stale"
  | "disconnected"
  | "permission-denied"
  | "rate-limited";

export interface ConnectorInfo {
  id: string;
  label: string;
  source: SignalSource;
  transport: "stdio" | "http";
  enabled: boolean;
  state: ConnectorState;
  message?: string;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  signalCount: number;
}

export interface SignalBoard {
  connectors: ConnectorInfo[];
  signals: Signal[];
  /** Signals the user dismissed that have not changed since. */
  dismissed: number;
  /** Problems reading ~/.gitkeep/mcp.json. */
  problems: string[];
  /** No mcp.json exists yet. */
  unconfigured: boolean;
  fetchedAt: string;
}

export const emptyBoard = (): SignalBoard => ({ connectors: [], signals: [], dismissed: 0, problems: [], unconfigured: true, fetchedAt: new Date(0).toISOString() });

/** Signals that count towards the badge: fresh and not dismissed (the bridge already removes dismissed ones). */
export const actionableSignals = (signals: Signal[]) => signals.filter((signal) => !signal.stale && signal.severity !== "later");

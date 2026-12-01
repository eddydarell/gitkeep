import type { AgentActivity, AgentState, HarnessCapabilities, HarnessId, ModelIdentity, TokenCounts } from "../../src/types.js";

export type { HarnessCapabilities, HarnessId };

export type ActivityKind = "spawn" | "complete" | "tool";

/**
 * A lightweight, privacy-safe record of something an agent did. Emitted for every session of every
 * enabled harness, including sessions in directories that are not registered as villages.
 */
export interface ActivityRecord {
  harness: HarnessId;
  sessionId: string;
  /** Working directory of the session; empty when unknown. */
  cwd: string;
  kind: ActivityKind;
  /** Epoch milliseconds. */
  ts: number;
  /** Tool name for `tool` records. */
  toolName?: string;
}

/** A session as seen by a read-only harness adapter, independent of any village. */
export interface HarnessSession {
  harness: HarnessId;
  sessionId: string;
  cwd: string;
  title?: string;
  model?: ModelIdentity;
  tokens?: TokenCounts;
  state: AgentState;
  toolName?: string;
  activity?: AgentActivity;
  parentSessionId?: string;
  role?: string;
  /** Epoch milliseconds of the last write to the session. */
  lastActivityAt: number;
}

export interface HarnessDetection {
  found: boolean;
  detail: string;
}

export interface Harness {
  id: HarnessId;
  label: string;
  capabilities: HarnessCapabilities;
  detect(): Promise<HarnessDetection>;
  /** Read-only adapters: scan for new session data and return the activity it produced. */
  poll?(now?: number): Promise<ActivityRecord[]>;
  /** Read-only adapters: the sessions seen recently. */
  sessions?(now?: number): HarnessSession[];
}

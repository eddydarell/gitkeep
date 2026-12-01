import type { HarnessId } from "../../src/types.js";
import type { SceneEventKind } from "../../src/statsTypes.js";

export type { SceneEventKind };

/** Mirrors `ActivityRecord` in server/harness/types.ts, plus an optional realm. */
export interface ActivityEvent {
  type: "activity";
  harness: HarnessId | string;
  sessionId: string;
  cwd?: string;
  kind: "spawn" | "complete" | "tool";
  ts: number;
  realmId?: string;
}

export interface CommitEvent { type: "commit"; realmId: string; sha: string; ts: number }
export interface PrEvent { type: "pr"; kind: "merged" | "reviewed"; id: string | number; realmId?: string }
export interface SceneEvent { type: "scene"; kind: SceneEventKind; realmId?: string }
/** `tokens`/`usd` are deltas unless `total` is set, in which case they are lifetime totals (the larger value wins). */
export interface UsageEvent { type: "usage"; tokens: number; usd: number; total?: boolean }
export interface ConcurrencyEvent { type: "concurrency"; n: number }

export type StatsEvent = ActivityEvent | CommitEvent | PrEvent | SceneEvent | UsageEvent | ConcurrencyEvent;

export interface BackfillSession {
  harness: string;
  sessionId: string;
  completed?: boolean;
  ts?: number;
}

export interface BackfillExtra {
  sessions?: BackfillSession[];
  tokens?: number;
  usd?: number;
}

/** Runs `git <args>` in `cwd` and resolves to stdout; rejects on failure. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>;

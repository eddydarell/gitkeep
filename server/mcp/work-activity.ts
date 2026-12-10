import type { Signal, SignalSeenData, WorkWatchRevision } from "../../src/signalTypes.js";

type Observation = NonNullable<SignalSeenData["observations"]>[string];
const snapshot = (watch: WorkWatchRevision) => ({ sourceRevision: watch.sourceRevision, state: watch.state, assignee: watch.assignee, comments: watch.comments });

/** Classify verified Azure DevOps revisions without persisting titles or identities. */
export function observeWorkSignal(signal: Signal, previous: Observation | undefined, initialized: boolean, lastPollAt: number | undefined): {
  signal: Signal; observation?: Observation; updates: string[]; baseline: boolean; incomplete: boolean;
} {
  const watch = signal.watch;
  if (!watch) return { signal, observation: previous, updates: [], baseline: false, incomplete: false };
  if (!previous) {
    const changedAt = Date.parse(signal.updatedAt);
    const recent = initialized && lastPollAt !== undefined && Number.isFinite(changedAt) && changedAt > lastPollAt;
    const incomplete = recent && watch.changedBySelf === null;
    const updates = recent && watch.changedBySelf === false ? ["new ticket"] : [];
    const observation: Observation = { ...snapshot(watch), sequence: updates.length, pending: [...updates], uncertain: incomplete, ...(incomplete ? { uncertainty: "history" as const } : {}) };
    return { signal: { ...signal, revision: `work:${observation.sequence}`, updateSummary: observation.pending, historyIncomplete: incomplete }, observation, updates, baseline: !updates.length, incomplete };
  }
  let observation = { ...previous, pending: [...previous.pending] };
  const updates: string[] = [];
  let uncertainty: "history" | "detail" | undefined = previous.uncertainty ?? (previous.uncertain ? "detail" : undefined);
  const revisions = [...(watch.history ?? []), watch].filter((item) => item.sourceRevision > previous.sourceRevision);
  for (const item of revisions) {
    if (item.sourceRevision !== observation.sourceRevision + 1 || item.changedBySelf === null || (item.changedBySelf === false && (item.state === null || observation.state === null))) {
      uncertainty ??= "history";
      break;
    }
    const changes: string[] = [];
    if (!item.changedBySelf) {
      if (item.state !== observation.state) changes.push("status");
      if (item.assignee !== observation.assignee) changes.push("assignee");
      if (item.comments !== null && observation.comments !== null && item.comments > observation.comments) changes.push("comment");
      if (item.comments === null || observation.comments === null) uncertainty = "detail";
    }
    updates.push(...changes);
    observation = { ...observation, ...snapshot(item), sequence: observation.sequence + (changes.length ? 1 : 0), pending: [...observation.pending, ...changes].slice(-40) };
  }
  if (watch.historyIncomplete || watch.sourceRevision < previous.sourceRevision || observation.sourceRevision !== watch.sourceRevision) uncertainty ??= "history";
  else if (uncertainty === "history" && observation.sourceRevision > previous.sourceRevision) uncertainty = undefined;
  observation.uncertainty = uncertainty;
  observation.uncertain = Boolean(uncertainty);
  return { signal: { ...signal, revision: `work:${observation.sequence}`, updateSummary: observation.pending, historyIncomplete: Boolean(uncertainty) }, observation, updates, baseline: false, incomplete: Boolean(uncertainty) };
}

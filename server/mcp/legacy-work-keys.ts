import type { SignalSeenData } from "../../src/signalTypes.js";

/** Scope legacy Azure DevOps keys to a connector only when their original owner is unambiguous. */
export function migrateLegacyWorkKeys(seen: SignalSeenData, dismissed: Record<string, string>, connectors: { id: string; organization?: string }[]): { seenChanged: boolean; dismissedChanged: boolean } {
  const observations = seen.observations ?? {};
  const keys = new Set([...Object.keys(seen.records), ...Object.keys(observations), ...Object.keys(dismissed)]);
  let seenChanged = false;
  let dismissedChanged = false;
  for (const oldKey of keys) {
    const match = /^azure-devops:([^/@]+)\/(.+#\d+)$/.exec(oldKey);
    if (!match) continue;
    const candidates = connectors.filter((connector) => (connector.organization ?? "-").toLowerCase() === match[1].toLowerCase());
    const priorOwner = observations[oldKey]?.connectorId;
    const owner = priorOwner ? candidates.find((candidate) => candidate.id === priorOwner) : candidates.length === 1 ? candidates[0] : undefined;
    if (!owner) continue;
    const newKey = `azure-devops:${owner.id}@${match[1]}/${match[2]}`;
    if (observations[oldKey] && !observations[newKey]) { observations[newKey] = observations[oldKey]; delete observations[oldKey]; seenChanged = true; }
    if (seen.records[oldKey] && !seen.records[newKey]) { seen.records[newKey] = seen.records[oldKey]; delete seen.records[oldKey]; seenChanged = true; }
    if (dismissed[oldKey] && !dismissed[newKey]) { dismissed[newKey] = dismissed[oldKey]; delete dismissed[oldKey]; dismissedChanged = true; }
  }
  seen.observations = observations;
  return { seenChanged, dismissedChanged };
}

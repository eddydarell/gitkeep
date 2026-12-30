export function formatChronicleContent(content: string): string {
  try {
    const value: unknown = JSON.parse(content);
    return value && typeof value === "object" ? JSON.stringify(value, null, 2) : content;
  } catch {
    return content;
  }
}

export function retainChronicle<T extends { at: string }>(entries: readonly T[], retentionDays?: string, now = Date.now()): T[] {
  if (!retentionDays || retentionDays === "unlimited") return [...entries];
  const days = Number(retentionDays);
  if (![30, 90, 365].includes(days)) return [...entries];
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  return entries.filter((entry) => {
    const timestamp = Date.parse(entry.at);
    return !Number.isFinite(timestamp) || timestamp >= cutoff;
  });
}

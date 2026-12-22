import type { IntegrationEventNotice } from "./integrationTypes";

export interface Priority {
  text: string;
  done: boolean;
}

export const PRIORITY_COUNT = 3;
export const PRIORITY_MAX_LENGTH = 200;
export const prioritiesKey = (realmId: string) => `gitkeep-today-priorities:${realmId}`;

export function parsePriorities(raw: string | null): Priority[] {
  let entries: unknown;
  try { entries = raw ? JSON.parse(raw) : []; } catch { entries = []; }
  const items = Array.isArray(entries) ? entries : [];
  return Array.from({ length: PRIORITY_COUNT }, (_, index) => {
    const entry = items[index];
    if (!entry || typeof entry !== "object" || typeof entry.text !== "string") return { text: "", done: false };
    const text = entry.text.slice(0, PRIORITY_MAX_LENGTH);
    return { text, done: Boolean(text.trim()) && entry.done === true };
  });
}

export function nextMeeting(events: readonly IntegrationEventNotice[], now: number): IntegrationEventNotice | null {
  return events
    .filter((event) => !event.allDay && Number.isFinite(Date.parse(event.start)) && Date.parse(event.start) >= now)
    .reduce<IntegrationEventNotice | null>((next, event) => !next || Date.parse(event.start) < Date.parse(next.start) ? event : next, null);
}

import type { IntegrationNotices } from "./integrationTypes";

/** Clearly-labelled sample mail and calendar data for the demo village. Never fetched from a real account. */
export function demoIntegrationNotices(now = Date.now()): IntegrationNotices {
  const minute = 60_000;
  return {
    mail: [
      {
        kind: "mail", id: "demo-mail-1", accountId: "demo-google", provider: "google", accountEmail: "demo@gmail.com",
        from: "Ada Lovelace <ada@example.com>", subject: "Notes from the guild meeting",
        snippet: "Sample message: the bridge plans are ready for review.", receivedAt: new Date(now - 12 * minute).toISOString(),
      },
      {
        kind: "mail", id: "demo-mail-2", accountId: "demo-microsoft", provider: "microsoft", accountEmail: "demo@outlook.com",
        from: "Bram <bram@example.com>", subject: "Market stall accounts",
        snippet: "Sample message: the autumn ledger is balanced.", receivedAt: new Date(now - 47 * minute).toISOString(),
      },
    ],
    events: [
      {
        kind: "calendar", id: "demo-event-1", accountId: "demo-google", provider: "google", accountEmail: "demo@gmail.com",
        calendarName: "Primary", title: "Guild council", start: new Date(now + 35 * minute).toISOString(),
        end: new Date(now + 95 * minute).toISOString(), allDay: false, location: "Town hall",
      },
      {
        kind: "calendar", id: "demo-event-2", accountId: "demo-microsoft", provider: "microsoft", accountEmail: "demo@outlook.com",
        calendarName: "Calendar", title: "Harvest fair", start: new Date(now + 26 * 60 * minute).toISOString(),
        end: new Date(now + 38 * 60 * minute).toISOString(), allDay: true, location: "Village square",
      },
    ],
    updatedAt: now,
  };
}

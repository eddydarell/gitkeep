import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_INTEGRATION_SETTINGS, type IntegrationNotificationSettings, type IntegrationProviderId } from "../../src/integrationTypes.js";

export interface StoredCalendar {
  id: string;
  name: string;
  primary: boolean;
  selected: boolean;
}

export interface StoredAccount {
  id: string;
  provider: IntegrationProviderId;
  email: string;
  name?: string;
  enabled: boolean;
  mailEnabled: boolean;
  calendarEnabled: boolean;
  pollSeconds: number;
  calendars: StoredCalendar[];
  connectedAt: number;
}

/** Only identifiers and timestamps are retained: no mail bodies, subjects, senders, event titles or locations. */
export interface AccountSeen {
  mail: string[];
  events: string[];
  reminded: string[];
  mailBaseline: boolean;
  calendarBaseline: boolean;
}

export interface IntegrationFileData {
  version: 1;
  accounts: StoredAccount[];
  settings: IntegrationNotificationSettings;
  seen: Record<string, AccountSeen>;
}

const MAX_IDS = 1000;
const PROVIDERS = new Set<IntegrationProviderId>(["google", "microsoft"]);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_INTEGRATIONS_FILE = join(homedir(), ".gitkeep", "integrations.json");

export function emptyIntegrationData(): IntegrationFileData {
  return { version: 1, accounts: [], settings: { ...DEFAULT_INTEGRATION_SETTINGS }, seen: {} };
}

export function clampPollSeconds(value: unknown, fallback = 60): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(3600, Math.max(60, Math.round(number)));
}

export function sanitizeSettings(input: unknown): IntegrationNotificationSettings {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    quietHoursEnabled: source.quietHoursEnabled !== false,
    quietStart: typeof source.quietStart === "string" && HHMM.test(source.quietStart) ? source.quietStart : DEFAULT_INTEGRATION_SETTINGS.quietStart,
    quietEnd: typeof source.quietEnd === "string" && HHMM.test(source.quietEnd) ? source.quietEnd : DEFAULT_INTEGRATION_SETTINGS.quietEnd,
  };
}

const cleanString = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function sanitizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !item || item.length > 500 || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
    if (result.length >= MAX_IDS) break;
  }
  return result;
}

function sanitizeSeen(input: unknown): AccountSeen {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    mail: sanitizeIds(source.mail),
    events: sanitizeIds(source.events),
    reminded: sanitizeIds(source.reminded),
    mailBaseline: source.mailBaseline === true,
    calendarBaseline: source.calendarBaseline === true,
  };
}

function sanitizeAccount(input: unknown): StoredAccount | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  const provider = source.provider as IntegrationProviderId;
  const id = cleanString(source.id, 100);
  const email = cleanString(source.email, 300);
  if (!id || !email || !PROVIDERS.has(provider)) return null;
  const calendars: StoredCalendar[] = Array.isArray(source.calendars)
    ? source.calendars.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const raw = item as Record<string, unknown>;
      const calendarId = cleanString(raw.id, 500);
      if (!calendarId) return [];
      return [{ id: calendarId, name: cleanString(raw.name, 200) || calendarId, primary: raw.primary === true, selected: raw.selected !== false }];
    })
    : [];
  return {
    id, provider, email,
    name: cleanString(source.name, 200) || undefined,
    enabled: source.enabled !== false,
    mailEnabled: source.mailEnabled !== false,
    calendarEnabled: source.calendarEnabled !== false,
    pollSeconds: clampPollSeconds(source.pollSeconds),
    calendars,
    connectedAt: Number.isSafeInteger(source.connectedAt) ? source.connectedAt as number : Date.now(),
  };
}

export function sanitizeIntegrationData(input: unknown): IntegrationFileData {
  if (!input || typeof input !== "object") return emptyIntegrationData();
  const source = input as Record<string, unknown>;
  const accounts = Array.isArray(source.accounts)
    ? source.accounts.map(sanitizeAccount).filter((account): account is StoredAccount => account !== null).slice(0, 50)
    : [];
  const seen: Record<string, AccountSeen> = {};
  if (source.seen && typeof source.seen === "object" && !Array.isArray(source.seen)) {
    for (const account of accounts) seen[account.id] = sanitizeSeen((source.seen as Record<string, unknown>)[account.id]);
  }
  return { version: 1, accounts, settings: sanitizeSettings(source.settings), seen };
}

/** Reads and writes ~/.gitkeep/integrations.json with owner-only permissions. Contains no secrets or message content. */
export class IntegrationStore {
  private writeQueue = Promise.resolve();

  constructor(private readonly file = DEFAULT_INTEGRATIONS_FILE) {}

  async load(): Promise<IntegrationFileData> {
    try {
      return sanitizeIntegrationData(JSON.parse(await readFile(this.file, "utf8")));
    } catch {
      return emptyIntegrationData();
    }
  }

  async save(data: IntegrationFileData): Promise<void> {
    const snapshot = JSON.stringify(sanitizeIntegrationData(data), null, 2);
    const temporary = `${this.file}.tmp`;
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      await writeFile(temporary, snapshot, { mode: 0o600 });
      await chmod(temporary, 0o600).catch(() => undefined);
      await rename(temporary, this.file);
    });
    await this.writeQueue;
  }
}

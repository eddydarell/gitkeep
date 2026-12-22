export type IntegrationProviderId = "google" | "microsoft";

export interface IntegrationCalendarInfo {
  id: string;
  name: string;
  primary: boolean;
  selected: boolean;
}

export type IntegrationAccountState = "connected" | "connecting" | "paused" | "needs-attention" | "rate-limited";

export interface IntegrationAccountInfo {
  id: string;
  provider: IntegrationProviderId;
  email: string;
  name?: string;
  enabled: boolean;
  mailEnabled: boolean;
  calendarEnabled: boolean;
  pollSeconds: number;
  calendars: IntegrationCalendarInfo[];
  state: IntegrationAccountState;
  message?: string;
  connectedAt: number;
  lastSuccessAt?: number;
  lastAttemptAt?: number;
}

export interface IntegrationProviderInfo {
  id: IntegrationProviderId;
  label: string;
  description: string;
  services: string[];
  scopes: string[];
  authorizeUrl: string;
  setupUrl: string;
  configured: boolean;
  clientId: string;
  hasClientSecret: boolean;
}

export interface IntegrationNotificationSettings {
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

export type IntegrationSettings = IntegrationNotificationSettings;

export interface IntegrationStatus {
  providers: IntegrationProviderInfo[];
  accounts: IntegrationAccountInfo[];
  settings: IntegrationSettings;
  secretStorage: "keychain" | "file";
}

export interface IntegrationMailNotice {
  kind: "mail";
  id: string;
  accountId: string;
  provider: IntegrationProviderId;
  accountEmail: string;
  from: string;
  subject: string;
  snippet?: string;
  receivedAt?: string;
}

export interface IntegrationEventNotice {
  kind: "calendar";
  id: string;
  accountId: string;
  provider: IntegrationProviderId;
  accountEmail: string;
  calendarName?: string;
  title: string;
  start: string;
  end?: string;
  allDay: boolean;
  location?: string;
}

export interface IntegrationNotices {
  mail: IntegrationMailNotice[];
  events: IntegrationEventNotice[];
  updatedAt: number;
}

export const DEFAULT_INTEGRATION_SETTINGS: IntegrationSettings = {
  quietHoursEnabled: true,
  quietStart: "22:00",
  quietEnd: "07:00",
};

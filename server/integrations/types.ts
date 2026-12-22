import type { IntegrationProviderId } from "../../src/integrationTypes.js";

export type FetchLike = typeof fetch;

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
}

export interface TokenResult {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope: string;
}

export interface IntegrationProfile {
  email: string;
  name?: string;
}

export interface RawMail {
  id: string;
  from: string;
  subject: string;
  snippet?: string;
  receivedAt?: string;
}

export interface RawCalendar {
  id: string;
  name: string;
  primary: boolean;
}

export interface RawEvent {
  id: string;
  calendarId: string;
  calendarName?: string;
  title: string;
  start: string;
  end?: string;
  allDay: boolean;
  location?: string;
}

export interface TokenRequestInput {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  fetch: FetchLike;
  now: () => number;
}

export interface RefreshRequestInput {
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
  fetch: FetchLike;
  now: () => number;
}

export interface ProviderAdapter {
  id: IntegrationProviderId;
  label: string;
  description: string;
  services: string[];
  scopes: string[];
  authorizeUrl: string;
  tokenUrl: string;
  setupUrl: string;
  extraAuthorizeParams: Record<string, string>;
  exchangeTokens(input: TokenRequestInput): Promise<TokenResult>;
  refreshTokens(input: RefreshRequestInput): Promise<TokenResult>;
  profile(accessToken: string, fetch: FetchLike): Promise<IntegrationProfile>;
  fetchUnreadMail(accessToken: string, fetch: FetchLike): Promise<RawMail[]>;
  fetchCalendars(accessToken: string, fetch: FetchLike): Promise<RawCalendar[]>;
  fetchEvents(accessToken: string, calendarId: string, startISO: string, endISO: string, fetch: FetchLike): Promise<RawEvent[]>;
}

export class IntegrationError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export type ProviderErrorCode = "auth" | "rate-limited" | "network" | "api";

/** A provider call failed. Messages are safe to show locally and never include tokens or secrets. */
export class ProviderError extends Error {
  constructor(public readonly code: ProviderErrorCode, message: string, public readonly retryAfterSeconds?: number) {
    super(message);
  }
}

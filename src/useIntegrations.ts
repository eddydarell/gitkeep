import { useCallback, useEffect, useRef, useState } from "react";
import type { IntegrationNotices, IntegrationNotificationSettings, IntegrationProviderId, IntegrationStatus } from "./integrationTypes";

const post = (path: string, body?: unknown) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify(body ?? {}) });

const isStatus = (value: unknown): value is IntegrationStatus =>
  typeof value === "object" && value !== null && Array.isArray((value as IntegrationStatus).providers) && Array.isArray((value as IntegrationStatus).accounts);

const isNotices = (value: unknown): value is IntegrationNotices =>
  typeof value === "object" && value !== null && Array.isArray((value as IntegrationNotices).mail) && Array.isArray((value as IntegrationNotices).events);

async function postJson(path: string, body?: unknown): Promise<unknown> {
  const response = await post(path, body);
  const data = await response.json().catch(() => ({})) as { error?: unknown };
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The integration request failed.");
  return data;
}

export interface IntegrationsController {
  status: IntegrationStatus | null;
  notices: IntegrationNotices | null;
  handleEvent: (message: { type?: string; payload?: unknown }) => void;
  load: () => Promise<void>;
  loadNotices: () => Promise<void>;
  saveCredentials: (provider: IntegrationProviderId, input: { clientId: string; clientSecret?: string }) => Promise<void>;
  connect: (provider: IntegrationProviderId) => Promise<void>;
  updateAccount: (id: string, patch: Record<string, unknown>) => Promise<void>;
  setCalendars: (id: string, calendars: string[]) => Promise<void>;
  refreshAccount: (id: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  disconnectAccount: (id: string) => Promise<void>;
  saveSettings: (settings: Partial<IntegrationNotificationSettings>) => Promise<void>;
}

/** Live mail/calendar connections and in-memory notices, plus sample notices for the demo village. */
export function useIntegrations({ demo, onAnnounce }: { demo: boolean; onAnnounce?: (text: string) => void }): IntegrationsController {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [notices, setNotices] = useState<IntegrationNotices | null>(null);
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  const loadNotices = useCallback(async () => {
    if (demo) return;
    try {
      const response = await fetch("/api/integrations/notices", { cache: "no-store" });
      if (!response.ok) return;
      const data: unknown = await response.json();
      if (isNotices(data)) setNotices(data);
    } catch { /* The next poll or SSE update will refresh notices. */ }
  }, [demo]);

  const load = useCallback(async () => {
    try {
      const statusResponse = await fetch("/api/integrations", { cache: "no-store" });
      if (statusResponse.ok) {
        const data: unknown = await statusResponse.json();
        if (isStatus(data)) setStatus(data);
      }
      if (demo) setNotices(null);
      else await loadNotices();
    } catch { /* Settings will show what is available once the bridge answers. */ }
  }, [demo, loadNotices]);

  useEffect(() => { void load(); }, [load]);

  const handleEvent = useCallback((message: { type?: string; payload?: unknown }) => {
    if (message.type === "integrations" && isStatus(message.payload)) setStatus(message.payload);
    else if (message.type === "integration.notices" && isNotices(message.payload)) setNotices(message.payload);
    else if (!demo && message.type === "integration.announce" && message.payload && typeof message.payload === "object" && "text" in message.payload && typeof message.payload.text === "string") {
      announceRef.current?.(message.payload.text);
    }
  }, [demo]);

  const applyStatus = (data: unknown) => {
    if (isStatus(data)) setStatus(data);
  };

  const saveCredentials = useCallback(async (provider: IntegrationProviderId, input: { clientId: string; clientSecret?: string }) => {
    applyStatus(await postJson(`/api/integrations/providers/${provider}/credentials`, input));
  }, []);

  const connect = useCallback(async (provider: IntegrationProviderId) => {
    if (demo) throw new Error("Switch to a live village before connecting an account.");
    const data = await postJson(`/api/integrations/${provider}/connect`, {}) as { url?: unknown };
    if (typeof data.url !== "string" || !data.url.startsWith("https://")) throw new Error("The sign-in address could not be created.");
    window.location.assign(data.url);
  }, [demo]);

  const updateAccount = useCallback(async (id: string, patch: Record<string, unknown>) => {
    applyStatus(await postJson(`/api/integrations/accounts/${encodeURIComponent(id)}/settings`, patch));
  }, []);

  const setCalendars = useCallback(async (id: string, calendars: string[]) => {
    applyStatus(await postJson(`/api/integrations/accounts/${encodeURIComponent(id)}/calendars`, { calendars }));
  }, []);

  const refreshAccount = useCallback(async (id: string) => {
    if (demo) return;
    applyStatus(await postJson(`/api/integrations/accounts/${encodeURIComponent(id)}/refresh`, {}));
    await loadNotices();
  }, [demo, loadNotices]);

  const refreshAll = useCallback(async () => {
    if (demo) return;
    applyStatus(await postJson("/api/integrations/refresh", {}));
    await loadNotices();
  }, [demo, loadNotices]);

  const disconnectAccount = useCallback(async (id: string) => {
    applyStatus(await postJson(`/api/integrations/accounts/${encodeURIComponent(id)}/disconnect`, {}));
    await loadNotices();
  }, [loadNotices]);

  const saveSettings = useCallback(async (settings: Partial<IntegrationNotificationSettings>) => {
    applyStatus(await postJson("/api/integrations/settings", settings));
  }, []);

  return {
    status, notices, handleEvent, load, loadNotices, saveCredentials, connect, updateAccount, setCalendars,
    refreshAccount, refreshAll, disconnectAccount, saveSettings,
  };
}

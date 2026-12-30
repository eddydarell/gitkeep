import { useEffect, useState } from "react";
import { AlertTriangle, BellRing, CalendarDays, Check, Copy, KeyRound, LoaderCircle, Mail, Plug, RefreshCw, Unlink } from "lucide-react";
import type { IntegrationAccountInfo, IntegrationAccountState, IntegrationNotificationSettings, IntegrationProviderInfo } from "../integrationTypes";
import type { IntegrationsController } from "../useIntegrations";
import "./IntegrationSettings.css";

const STATE_LABEL: Record<IntegrationAccountState, string> = {
  connected: "Connected",
  connecting: "Syncing",
  paused: "Paused",
  "needs-attention": "Needs attention",
  "rate-limited": "Rate limited",
};
const STATE_TONE: Record<IntegrationAccountState, string> = {
  connected: "good", connecting: "quiet", paused: "quiet", "needs-attention": "bad", "rate-limited": "warn",
};
const POLL_OPTIONS = [60, 120, 300, 600, 1800];

function messageFor(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function ProviderGuide({ provider, redirectUri }: { provider: IntegrationProviderInfo; redirectUri: string }) {
  if (provider.id === "google") {
    return <details className="settings-guide integration-guide">
      <summary>How to set up Google (Gmail + Google Calendar)</summary>
      <ol>
        <li>Open <a href={provider.setupUrl} target="_blank" rel="noopener noreferrer">Google Cloud Console → Credentials</a>, create or choose a project, and enable the <strong>Gmail API</strong> and <strong>Google Calendar API</strong>.</li>
        <li>Configure the OAuth consent screen (External). Add your Google account as a test user. Google expires refresh tokens after 7 days while the app is in Testing mode, so publish the app when you want the connection to stay signed in.</li>
        <li>Create an OAuth client ID of type <strong>Web application</strong> and add <code>{redirectUri}</code> as an Authorized redirect URI.</li>
        <li>Paste the Client ID and Client Secret below. Everything is stored locally on this Mac.</li>
      </ol>
      <p>Only read-only scopes are requested: Gmail read and Calendar read. Nothing is marked read, sent, edited or deleted.</p>
    </details>;
  }
  return <details className="settings-guide integration-guide">
    <summary>How to set up Microsoft (Outlook Mail + Outlook Calendar)</summary>
    <ol>
      <li>Open the <a href={provider.setupUrl} target="_blank" rel="noopener noreferrer">Azure portal → App registrations</a> and create a new registration. Supported account types: personal Microsoft accounts and/or work accounts as you need.</li>
      <li>Under <strong>Authentication</strong>, add <code>{redirectUri}</code> as a redirect URI. For a Web platform, also create a client secret. For a public client (Mobile &amp; desktop), PKCE works without a secret.</li>
      <li>Under <strong>API permissions</strong>, add delegated Microsoft Graph permissions: <code>Mail.Read</code>, <code>Calendars.Read</code>, <code>User.Read</code> and <code>offline_access</code>, then grant consent.</li>
      <li>Paste the Application (client) ID and, if you created one, the client secret below.</li>
    </ol>
    <p>Only read-only Graph permissions are requested. Nothing is marked read, sent, edited or deleted.</p>
  </details>;
}

function ProviderCard({ provider, accounts, controller }: { provider: IntegrationProviderInfo; accounts: IntegrationAccountInfo[]; controller: IntegrationsController }) {
  const [clientId, setClientId] = useState(provider.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "connect" | "clear" | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [copied, setCopied] = useState(false);
  const redirectUri = `${window.location.origin}/api/integrations/${provider.id}/callback`;

  useEffect(() => { setClientId(provider.clientId); }, [provider.clientId]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy("save"); setError(""); setSaved("");
    try {
      await controller.saveCredentials(provider.id, clientSecret ? { clientId: clientId.trim(), clientSecret } : { clientId: clientId.trim() });
      setClientSecret("");
      setSaved("Credentials saved locally.");
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(null); }
  };

  const clearSecret = async () => {
    setBusy("clear"); setError(""); setSaved("");
    try {
      await controller.saveCredentials(provider.id, { clientId: clientId.trim() || provider.clientId, clientSecret: "" });
      setSaved("Client secret removed.");
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(null); }
  };

  const connect = async () => {
    setBusy("connect"); setError(""); setSaved("");
    try { await controller.connect(provider.id); }
    catch (failure) { setError(messageFor(failure)); setBusy(null); }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(redirectUri); setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
    catch { setError("Could not copy. Select the redirect URI above to copy it."); }
  };

  return <section className="integration-card" aria-labelledby={`integration-${provider.id}`}>
    <header className="integration-card-head">
      <div className="integration-card-title">
        <span className="integration-emblem">{provider.id === "google" ? <Mail size={18} /> : <CalendarDays size={18} />}</span>
        <div>
          <h5 id={`integration-${provider.id}`}>{provider.label}</h5>
          <p>{provider.description}</p>
        </div>
      </div>
      <span className={`pr-chip pr-chip-${provider.configured ? "good" : "quiet"}`}>{provider.configured ? "App configured" : "Needs app credentials"}</span>
    </header>
    <div className="integration-services">{provider.services.map((service) => <span className="pr-chip" key={service}>{service}</span>)}</div>

    <div className="integration-redirect">
      <span>Authorized redirect URI</span>
      <code>{redirectUri}</code>
      <button className="subtle-button" type="button" onClick={() => void copy()} aria-label={`Copy ${provider.label} redirect URI`}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy"}</button>
    </div>

    <ProviderGuide provider={provider} redirectUri={redirectUri} />

    <form className="integration-credentials" onSubmit={(event) => void save(event)}>
      <label>
        <span>Client ID</span>
        <input value={clientId} onChange={(event) => { setClientId(event.target.value); setSaved(""); }} placeholder="Application client ID" autoComplete="off" spellCheck={false} />
      </label>
      <label>
        <span>Client secret</span>
        <input type="password" value={clientSecret} onChange={(event) => { setClientSecret(event.target.value); setSaved(""); }} placeholder={provider.hasClientSecret ? "Saved — leave blank to keep" : "Not required for public PKCE clients"} autoComplete="off" spellCheck={false} />
      </label>
      <div className="integration-credential-actions">
        <button className="subtle-button" type="submit" disabled={busy !== null || !clientId.trim()}>
          {busy === "save" ? <LoaderCircle size={13} className="spin" /> : <KeyRound size={13} />} Save credentials
        </button>
        {provider.hasClientSecret && <button className="text-button" type="button" disabled={busy !== null} onClick={() => void clearSecret()}>Remove secret</button>}
        <button className="subtle-button integration-connect" type="button" disabled={busy !== null || !provider.configured} onClick={() => void connect()}>
          {busy === "connect" ? <LoaderCircle size={13} className="spin" /> : <Plug size={13} />} {accounts.length ? "Connect another account" : "Connect account"}
        </button>
      </div>
      {!provider.configured && <small className="settings-note">Save the {provider.label} client ID first, then connect an account.</small>}
      {saved && <small className="integration-ok" role="status">{saved}</small>}
      {error && <small className="integration-error" role="alert"><AlertTriangle size={12} />{error}</small>}
    </form>

    {accounts.length > 0 && <ul className="integration-accounts">
      {accounts.map((account) => <AccountRow key={account.id} account={account} provider={provider} controller={controller} />)}
    </ul>}
  </section>;
}

function AccountRow({ account, provider, controller }: { account: IntegrationAccountInfo; provider: IntegrationProviderInfo; controller: IntegrationsController }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  const run = async (key: string, task: () => Promise<void>) => {
    setBusy(key); setError("");
    try { await task(); } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(""); }
  };

  const reconnect = () => run("reconnect", () => controller.connect(provider.id));
  const selectedIds = account.calendars.filter((calendar) => calendar.selected).map((calendar) => calendar.id);
  const toggleCalendar = (id: string, checked: boolean) => {
    const next = checked ? [...selectedIds, id] : selectedIds.filter((item) => item !== id);
    if (!next.length) { setError("Choose at least one calendar."); return; }
    void run(`calendar-${id}`, () => controller.setCalendars(account.id, next));
  };
  const pollOptions = POLL_OPTIONS.includes(account.pollSeconds) ? POLL_OPTIONS : [...POLL_OPTIONS, account.pollSeconds].sort((a, b) => a - b);

  return <li className={`integration-account${account.enabled ? "" : " integration-account-paused"}`}>
    <div className="integration-account-head">
      <div>
        <strong>{account.email}</strong>
        {account.name && account.name !== account.email && <small> · {account.name}</small>}
        <div className="integration-account-meta">
          <span className={`pr-chip pr-chip-${STATE_TONE[account.state]}`}>{STATE_LABEL[account.state]}</span>
          <span>{account.lastSuccessAt ? `Last synced ${new Date(account.lastSuccessAt).toLocaleString()}` : "Not synced yet"}</span>
        </div>
      </div>
      <div className="integration-account-actions">
        {account.enabled && <button className="icon-button" title="Sync now" aria-label={`Sync ${account.email} now`} disabled={busy !== ""} onClick={() => void run("refresh", () => controller.refreshAccount(account.id))}>{busy === "refresh" ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}</button>}
        <button className="subtle-button" type="button" disabled={busy !== ""} onClick={() => void run("enabled", () => controller.updateAccount(account.id, { enabled: !account.enabled }))}>
          {account.enabled ? "Pause" : "Resume"}
        </button>
        {account.state === "needs-attention" && account.enabled && <button className="subtle-button" type="button" disabled={busy !== ""} onClick={() => void reconnect()}>Reconnect</button>}
        {confirming
          ? <><button className="subtle-button integration-danger" type="button" disabled={busy !== ""} onClick={() => void run("disconnect", () => controller.disconnectAccount(account.id))}><Unlink size={13} />Confirm disconnect</button>
            <button className="text-button" type="button" onClick={() => setConfirming(false)}>Cancel</button></>
          : <button className="text-button" type="button" disabled={busy !== ""} onClick={() => setConfirming(true)}>Disconnect</button>}
      </div>
    </div>
    {account.message && <p className="integration-account-message" role="status">{account.message}</p>}

    <div className="integration-account-options">
      <label><input type="checkbox" checked={account.mailEnabled} disabled={busy !== ""} onChange={(event) => void run("mail", () => controller.updateAccount(account.id, { mailEnabled: event.target.checked }))} /> Mail</label>
      <label><input type="checkbox" checked={account.calendarEnabled} disabled={busy !== ""} onChange={(event) => void run("calendar", () => controller.updateAccount(account.id, { calendarEnabled: event.target.checked }))} /> Calendar</label>
      <label>Poll every
        <select value={account.pollSeconds} disabled={busy !== ""} onChange={(event) => void run("poll", () => controller.updateAccount(account.id, { pollSeconds: Number(event.target.value) }))}>
          {pollOptions.map((seconds) => <option key={seconds} value={seconds}>{seconds < 120 ? "1 minute" : `${Math.round(seconds / 60)} minutes`}</option>)}
        </select>
      </label>
    </div>

    {account.calendarEnabled && <details className="integration-calendars">
      <summary>Calendars ({selectedIds.length}/{account.calendars.length} selected)</summary>
      {!account.calendars.length ? <p className="settings-note">Calendars will appear after the first sync.</p> : <div className="integration-calendar-list">
        {account.calendars.map((calendar) => <label key={calendar.id}>
          <input type="checkbox" checked={calendar.selected} disabled={busy !== "" || (calendar.selected && selectedIds.length === 1)} onChange={(event) => toggleCalendar(calendar.id, event.target.checked)} />
          {calendar.name}{calendar.primary ? " · primary" : ""}
        </label>)}
      </div>}
    </details>}

    {error && <p className="integration-error" role="alert"><AlertTriangle size={12} />{error}</p>}
  </li>;
}

function QuietHours({ settings, controller }: { settings: IntegrationNotificationSettings; controller: IntegrationsController }) {
  const [enabled, setEnabled] = useState(settings.quietHoursEnabled);
  const [start, setStart] = useState(settings.quietStart);
  const [end, setEnd] = useState(settings.quietEnd);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const key = `${settings.quietHoursEnabled}|${settings.quietStart}|${settings.quietEnd}`;
  useEffect(() => { setEnabled(settings.quietHoursEnabled); setStart(settings.quietStart); setEnd(settings.quietEnd); }, [key]);

  const save = async () => {
    setBusy(true); setError(""); setSaved("");
    try {
      await controller.saveSettings({ quietHoursEnabled: enabled, quietStart: start, quietEnd: end });
      setSaved("Quiet hours saved.");
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  };

  return <section className="integration-card integration-quiet" aria-labelledby="integration-quiet-title">
    <header className="integration-card-head">
      <div className="integration-card-title">
        <span className="integration-emblem"><BellRing size={18} /></span>
        <div><h5 id="integration-quiet-title">Announcements</h5><p>Wren, the village herald, announces new mail and upcoming events.</p></div>
      </div>
    </header>
    <p className="settings-note">New mail is summarised each poll. Calendar events are announced when they appear and again 10 minutes before they start. Mail and event content stays in memory and is never written to the Chronicle or logs.</p>
    <div className="integration-quiet-row">
      <label className="integration-check"><input type="checkbox" checked={enabled} onChange={(event) => { setEnabled(event.target.checked); setSaved(""); }} /> Hold announcements during quiet hours</label>
      <label>From <input type="time" value={start} disabled={!enabled} onChange={(event) => { setStart(event.target.value); setSaved(""); }} /></label>
      <label>To <input type="time" value={end} disabled={!enabled} onChange={(event) => { setEnd(event.target.value); setSaved(""); }} /></label>
      <button className="subtle-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />} Save quiet hours</button>
    </div>
    {saved && <small className="integration-ok" role="status">{saved}</small>}
    {error && <small className="integration-error" role="alert"><AlertTriangle size={12} />{error}</small>}
  </section>;
}

export function IntegrationSettings({ controller }: { controller: IntegrationsController }) {
  const status = controller.status;
  if (!status) return <p className="settings-note">Loading integrations…</p>;
  return <div className="integration-settings">
    <p className="settings-note">Connect read-only mail and calendar accounts. Each provider uses your own OAuth app credentials; accounts sync directly from this Mac and multiple accounts are supported.</p>
    <p className="integration-storage"><KeyRound size={13} /> Credentials and refresh tokens are stored locally: {status.secretStorage === "keychain" ? "the macOS Keychain, with an owner-only file fallback if Keychain is unavailable" : "an owner-only local file (~/.gitkeep/integrations-secrets.json)"}. Mail and event content is kept in memory only.</p>
    <div className="integration-providers">
      {status.providers.map((provider) => <ProviderCard key={provider.id} provider={provider} accounts={status.accounts.filter((account) => account.provider === provider.id)} controller={controller} />)}
    </div>
    <QuietHours settings={status.settings} controller={controller} />
  </div>;
}

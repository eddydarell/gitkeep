import { useMemo, useRef, useState } from "react";
import { CalendarDays, LoaderCircle, Mail, RefreshCw, ScrollText, X } from "lucide-react";
import { demoIntegrationNotices } from "../demoIntegrations";
import type { IntegrationEventNotice, IntegrationMailNotice, IntegrationNotices, IntegrationProviderId } from "../integrationTypes";
import "./HeraldPanel.css";
import { useModalFocus } from "../useModalFocus";

const PROVIDER_LABEL: Record<IntegrationProviderId, string> = { google: "Google", microsoft: "Microsoft" };

function when(event: IntegrationEventNotice) {
  if (event.allDay) {
    const date = new Date(`${event.start.slice(0, 10)}T00:00:00`);
    return Number.isFinite(date.getTime()) ? `All day · ${date.toLocaleDateString()}` : "All day";
  }
  const start = new Date(event.start);
  return Number.isFinite(start.getTime()) ? start.toLocaleString() : event.start;
}

function received(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : value;
}

function MailRow({ item }: { item: IntegrationMailNotice }) {
  return <li className="herald-row">
    <div className="herald-row-head">
      <strong>{item.from}</strong>
      {item.receivedAt && <time dateTime={item.receivedAt}>{received(item.receivedAt)}</time>}
    </div>
    <div className="herald-row-title">{item.subject}</div>
    {item.snippet && <p className="herald-row-snippet">{item.snippet}</p>}
    <div className="herald-row-meta">{PROVIDER_LABEL[item.provider]} · {item.accountEmail}</div>
  </li>;
}

function EventRow({ item }: { item: IntegrationEventNotice }) {
  return <li className="herald-row">
    <div className="herald-row-head">
      <strong>{item.title}</strong>
      <time dateTime={item.start}>{when(item)}</time>
    </div>
    {item.location && <p className="herald-row-snippet">{item.location}</p>}
    <div className="herald-row-meta">{PROVIDER_LABEL[item.provider]} · {item.accountEmail}{item.calendarName ? ` · ${item.calendarName}` : ""}</div>
  </li>;
}

export function HeraldPanel({ notices, demo = false, onClose, onRefresh }: { notices: IntegrationNotices | null; demo?: boolean; onClose: () => void; onRefresh: () => Promise<void> }) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const [refreshing, setRefreshing] = useState(false);
  const sample = useMemo(() => (demo ? demoIntegrationNotices() : null), [demo]);
  const shown = demo ? sample : notices;
  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };

  return <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="quest-modal pr-modal herald-modal" role="dialog" aria-modal="true" aria-labelledby="herald-heading">
      <header className="quest-header">
        <div className="quest-emblem"><ScrollText size={20} /></div>
        <div className="quest-header-title">
          <span className="eyebrow">POST FROM THE VILLAGE HERALD</span>
          <h2 id="herald-heading">Mail &amp; calendar</h2>
          <small>Wren, the village herald{demo ? " · demo sample data" : ""}</small>
        </div>
        <button className="icon-button" aria-label="Refresh mail and calendar" title="Sync now" disabled={refreshing || demo} onClick={() => void refresh()}>
          {refreshing ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}
        </button>
        <button className="icon-button" aria-label="Close mail and calendar" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="herald-body">
        {demo && <p className="herald-note">Sample notices for the demo village. Connect Gmail, Google Calendar, Outlook Mail or Outlook Calendar in Settings → Integrations to see real ones.</p>}
        {!demo && <p className="herald-note">Read-only and held in memory only. Mail and calendar content is never saved to the Chronicle, logs or disk.</p>}
        {!shown ? <div className="herald-empty"><LoaderCircle size={18} className="spin" /><p>Waiting for the herald’s post…</p></div>
          : shown.mail.length === 0 && shown.events.length === 0
            ? <div className="herald-empty"><p>No new mail or upcoming events. Wren is tidying the notice post.</p></div>
            : <>
              <section className="herald-section" aria-labelledby="herald-mail-title">
                <h3 id="herald-mail-title"><Mail size={14} /> Unread inbox <span>{shown.mail.length}</span></h3>
                {shown.mail.length === 0 ? <p className="herald-section-empty">No unread inbox mail from connected accounts.</p>
                  : <ul className="herald-list">{shown.mail.map((item) => <MailRow key={`${item.accountId}:${item.id}`} item={item} />)}</ul>}
              </section>
              <section className="herald-section" aria-labelledby="herald-events-title">
                <h3 id="herald-events-title"><CalendarDays size={14} /> Upcoming events <span>{shown.events.length}</span></h3>
                {shown.events.length === 0 ? <p className="herald-section-empty">No upcoming events in the next 7 days from connected calendars.</p>
                  : <ul className="herald-list">{shown.events.map((item) => <EventRow key={`${item.accountId}:${item.id}`} item={item} />)}</ul>}
              </section>
            </>}
      </div>
    </section>
  </div>;
}

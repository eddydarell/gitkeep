import * as React from "react";
import { X } from "lucide-react";
import { demoIntegrationNotices } from "../demoIntegrations";
import type { Agent } from "../types";
import type { IntegrationNotices } from "../integrationTypes";
import type { PrDashboard } from "../prTypes";
import { actionableSignals, type SignalBoard } from "../signalTypes";
import { nextMeeting, parsePriorities, prioritiesKey, PRIORITY_MAX_LENGTH, type Priority } from "../today";

interface TodayPanelProps {
  realmId: string;
  realmName: string;
  demo: boolean;
  agents: Agent[];
  dashboard: PrDashboard | null;
  board: SignalBoard;
  notices: IntegrationNotices | null;
  onClose: () => void;
  onWork: () => void;
  onPullRequests: () => void;
  onCalendar: () => void;
  onFocus: () => void;
  onAgent: (agent: Agent) => void;
}

export function TodayPanel({ realmId, realmName, demo, agents, dashboard, board, notices, onClose, onWork, onPullRequests, onCalendar, onFocus, onAgent }: TodayPanelProps) {
  const [priorities, setPriorities] = React.useState(() => {
    try { return parsePriorities(typeof window === "undefined" ? null : window.localStorage.getItem(prioritiesKey(realmId))); }
    catch { return parsePriorities(null); }
  });
  const [saveError, setSaveError] = React.useState(false);
  const dialog = React.useRef<HTMLElement>(null);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  const sample = React.useMemo(() => demo ? demoIntegrationNotices() : null, [demo]);
  const shown = demo ? sample : notices;
  const meeting = shown ? nextMeeting(shown.events, Date.now()) : null;
  const waiting = agents.filter((agent) => agent.state === "attention");
  const active = agents.filter((agent) => agent.state === "working" || agent.state === "thinking");
  const work = actionableSignals(board.signals).length;
  const workProblem = board.problems.length > 0 || board.connectors.some((connector) => connector.enabled && !["connected", "connecting"].includes(connector.state));

  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === "Tab" && dialog.current) {
        const items = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
        if (!items.length) return;
        if (event.shiftKey && document.activeElement === items[0]) {
          event.preventDefault(); items[items.length - 1].focus();
        } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
          event.preventDefault(); items[0].focus();
        }
      }
    };
    window.addEventListener("keydown", keydown, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const update = (index: number, patch: Partial<Priority>) => {
    const next = priorities.map((item, slot) => {
      if (slot !== index) return item;
      const changed = { ...item, ...patch };
      return { ...changed, done: Boolean(changed.text.trim()) && changed.done };
    });
    setPriorities(next);
    try {
      window.localStorage.setItem(prioritiesKey(realmId), JSON.stringify(next));
      setSaveError(false);
    } catch { setSaveError(true); }
  };
  const open = (action: () => void) => { onClose(); action(); };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="today-panel" role="dialog" aria-modal="true" aria-labelledby="today-title">
      <header>
        <div><span className="eyebrow">YOUR DAILY OVERVIEW{demo ? " · DEMO" : ""}</span><h2 id="today-title">Today</h2><p>{realmName}</p></div>
        <button className="icon-button" onClick={onClose} aria-label="Close Today"><X size={18} /></button>
      </header>
      <div className="today-body">
        <section aria-labelledby="today-priorities">
          <h3 id="today-priorities">Your priorities</h3>
          <p className="today-hint">Three things to keep in view. Saved only in this browser for this realm.</p>
          {priorities.map((priority, index) => <div className="today-priority" key={index}>
            <input type="checkbox" aria-label={`Complete priority ${index + 1}`} checked={priority.done} disabled={!priority.text.trim()} onChange={(event) => update(index, { done: event.target.checked })} />
            <input aria-label={`Priority ${index + 1}`} maxLength={PRIORITY_MAX_LENGTH} placeholder={`Priority ${index + 1}`} value={priority.text} onChange={(event) => update(index, { text: event.target.value })} />
          </div>)}
          {saveError && <p className="today-error" role="alert">Could not save priorities in this browser. Changes may be lost.</p>}
          <button className="today-action" onClick={() => open(onFocus)}>Open focus timer</button>
        </section>
        <section aria-labelledby="today-attention">
          <h3 id="today-attention">At a glance</h3>
          <div className="today-cards">
            <button onClick={() => waiting[0] && open(() => onAgent(waiting[0]))} disabled={!waiting.length}>
              <strong>{waiting.length} agent{waiting.length === 1 ? "" : "s"} need attention</strong>
              <span>{active.length} working or thinking{waiting.length ? " · inspect the first" : ""}</span>
            </button>
            <button onClick={() => open(onPullRequests)}>
              <strong>{dashboard ? `${dashboard.needsAttention.length} pull request${dashboard.needsAttention.length === 1 ? "" : "s"} need attention` : "Pull requests unavailable"}</strong>
              <span>{dashboard?.error ? `Connection issue: ${dashboard.error.message}` : dashboard ? `Last checked ${new Date(dashboard.fetchedAt).toLocaleString()}` : "Open pull requests for details"}</span>
            </button>
            <button onClick={() => open(onWork)}>
              <strong>{work} fresh work item{work === 1 ? "" : "s"}</strong>
              <span>{workProblem ? "A connection needs attention; results may be incomplete" : board.unconfigured ? "No live work connectors configured" : "Open work board"}</span>
            </button>
            <button onClick={() => open(onCalendar)}>
              <strong>{meeting ? meeting.title : shown ? "No upcoming timed meetings" : "Calendar unavailable"}</strong>
              <span>{meeting ? new Date(meeting.start).toLocaleString() : shown ? "Open mail and calendar" : "Open mail and calendar for details"}</span>
            </button>
          </div>
          {shown && !demo && <p className="today-hint">Calendar last updated {new Date(shown.updatedAt).toLocaleString()}. Account and connection status is available in Settings.</p>}
        </section>
      </div>
    </section>
  </div>;
}

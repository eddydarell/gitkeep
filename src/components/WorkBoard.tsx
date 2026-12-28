import { useEffect, useRef, useState } from "react";
import { ClipboardList, ExternalLink, LoaderCircle, Plug, RefreshCw, X } from "lucide-react";
import type { ConnectorInfo, ConnectorState, Signal, SignalBoard } from "../signalTypes";
import { relativeTime } from "../starGirlLogic";
import "./PrPanel.css";
import "./WorkBoard.css";
import { useModalFocus } from "../useModalFocus";

interface WorkBoardProps {
  board: SignalBoard;
  demo?: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onMarkSeen: (signal: Signal, marked: boolean) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onProjects: (id: string, projects: string[] | null) => Promise<void>;
}

type Tab = "needs" | "other" | "connectors";

const STATE_LABEL: Record<ConnectorState, string> = {
  disabled: "Off", connecting: "Connecting", connected: "Connected", partial: "Partial data", stale: "Not checked recently",
  disconnected: "Disconnected", "permission-denied": "Permission denied", "rate-limited": "Rate limited",
};
const STATE_TONE: Record<ConnectorState, "good" | "warn" | "bad" | "quiet"> = {
  disabled: "quiet", connecting: "quiet", connected: "good", partial: "warn", stale: "warn", disconnected: "bad", "permission-denied": "bad", "rate-limited": "warn",
};
const SOURCE_LABEL: Record<Signal["source"], string> = { "azure-devops": "Azure DevOps", kubernetes: "Kubernetes", azure: "Azure", slack: "Slack" };

export const CONNECTOR_EXAMPLE = `{
  "servers": {
    "azure-devops": {
      "adapter": "azure-devops",
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@azure-devops/mcp", "your-organization"],
      "options": { "organization": "your-organization", "project": "Your Project" }
    }
  }
}`;

function Row({ signal, onMarkSeen }: { signal: Signal; onMarkSeen: (signal: Signal, marked: boolean) => void }) {
  return (
    <li className={`pr-row work-row ${signal.stale ? "work-stale" : ""}`}>
      <div className="pr-main">
        <div className="pr-ref">{SOURCE_LABEL[signal.source]}{signal.scope ? ` · ${signal.scope}` : ""}<span> · {relativeTime(signal.updatedAt)}</span></div>
        <div className="pr-title">{signal.title}</div>
        <div className="pr-chips">
          {signal.severity === "now" && <span className="pr-chip pr-chip-bad">Needs you</span>}
          {signal.stale && <span className="pr-chip pr-chip-warn">Not confirmed recently</span>}
          <span className="pr-chip">{signal.reason}</span>
        </div>
        {signal.seen && <div className="pr-seen-date">{signal.seenAt ? <>Seen in the village: <time dateTime={signal.seenAt}>{new Date(signal.seenAt).toLocaleString()}</time></> : "No new updates since connecting"}</div>}
        {!signal.seen && !!signal.updateSummary?.length && <div className="pr-seen-date">Updates: {[...new Set(signal.updateSummary)].join(", ")}</div>}
        {signal.historyIncomplete && <div className="pr-seen-date">Change history is incomplete; open the ticket to review it.</div>}
      </div>
      <button className="pr-seen-toggle" aria-label={`${signal.historyIncomplete ? "Mark as reviewed" : signal.seen ? "Mark as unseen" : "Mark as seen"}: ${signal.title}`} title="Only saved in GitKeep" onClick={() => onMarkSeen(signal, signal.historyIncomplete || !signal.seen)}>{signal.historyIncomplete ? "Mark reviewed" : signal.seen ? "Mark unseen" : "Mark seen"}</button>
      {signal.url && <a className="icon-button pr-open" href={signal.url} target="_blank" rel="noopener noreferrer" onClick={() => { if (!signal.seen || signal.historyIncomplete) onMarkSeen(signal, true); }} aria-label={`Open ${signal.title} in ${SOURCE_LABEL[signal.source]}`} title={`Open in ${SOURCE_LABEL[signal.source]}`}><ExternalLink size={15} /></a>}
    </li>
  );
}

function ProjectScope({ connector, onProjects }: { connector: ConnectorInfo; onProjects: (id: string, projects: string[] | null) => Promise<void> }) {
  const [selected, setSelected] = useState<string[] | null>(connector.selectedProjects ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const saved = JSON.stringify(connector.selectedProjects ?? null);
  useEffect(() => { setSelected(connector.selectedProjects ?? null); }, [saved]);
  const projects = connector.availableProjects ?? [];
  return <details className="work-scope">
    <summary>Projects: {connector.selectedProjects ? `${connector.selectedProjects.length} selected` : "All accessible"}</summary>
    {!projects.length ? <p>Enable the connector to discover accessible projects.</p> : <>
      <label><input type="radio" name={`projects-${connector.id}`} checked={selected === null} onChange={() => setSelected(null)} /> All accessible projects</label>
      <label><input type="radio" name={`projects-${connector.id}`} checked={selected !== null} onChange={() => setSelected(selected ?? [])} /> Selected projects</label>
      {selected !== null && <div className="work-projects">{projects.map((project) => <label key={project}><input type="checkbox" checked={selected.includes(project)} onChange={(event) => setSelected(event.target.checked ? [...selected, project] : selected.filter((item) => item !== project))} /> {project}</label>)}</div>}
      <button className="subtle-button" disabled={saving || (selected !== null && !selected.length)} onClick={() => { setSaving(true); void onProjects(connector.id, selected).then(() => setError(false), () => setError(true)).finally(() => setSaving(false)); }}>Save project scope</button>
      {error && <p role="alert">Could not save project scope.</p>}
    </>}
  </details>;
}

export function Connector({ connector, onToggle, onProjects }: { connector: ConnectorInfo; onToggle: (id: string, enabled: boolean) => Promise<void>; onProjects: (id: string, projects: string[] | null) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <li className="pr-row work-connector">
      <div className="pr-main">
        <div className="pr-ref">{connector.transport === "stdio" ? "Local process" : "Remote server"}<span>{connector.lastSuccessAt ? ` · last success ${relativeTime(connector.lastSuccessAt)}` : " · no successful check yet"}</span></div>
        <div className="pr-title">{connector.label}</div>
        <div className="pr-chips">
          <span className={`pr-chip pr-chip-${STATE_TONE[connector.state]}`}>{STATE_LABEL[connector.state]}</span>
          {connector.enabled && <span className="pr-chip">{connector.signalCount} {connector.signalCount === 1 ? "item" : "items"}</span>}
          {connector.message && <span className="pr-chip" title={connector.message}>{connector.message}</span>}
        </div>
        {connector.source === "azure-devops" && <ProjectScope connector={connector} onProjects={onProjects} />}
        {error && <small role="alert">Could not update this connector.</small>}
      </div>
      <button className="subtle-button" disabled={busy} aria-pressed={connector.enabled} onClick={() => { setBusy(true); void onToggle(connector.id, !connector.enabled).then(() => setError(false), () => setError(true)).finally(() => setBusy(false)); }}>
        {connector.enabled ? "Turn off" : "Turn on"}
      </button>
    </li>
  );
}

export function WorkBoard({ board, demo, onClose, onRefresh, onMarkSeen, onToggle, onProjects }: WorkBoardProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const [tab, setTab] = useState<Tab>("needs");
  const [refreshing, setRefreshing] = useState(false);
  const [seenError, setSeenError] = useState(false);
  const mark = (signal: Signal, marked: boolean) => { void onMarkSeen(signal, marked).then(() => setSeenError(false), () => setSeenError(true)); };
  const needs = board.signals.filter((signal) => !signal.stale && signal.severity !== "later");
  const other = board.signals.filter((signal) => signal.stale || signal.severity === "later");
  const needsAttention = board.connectors.filter((connector) => connector.enabled && !["connected", "connecting"].includes(connector.state)).length;
  const shown = tab === "needs" ? needs : other;

  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal pr-modal" role="dialog" aria-modal="true" aria-labelledby="work-heading">
        <header className="quest-header">
          <div className="quest-emblem"><ClipboardList size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">THE MUSTER</span>
            <h2 id="work-heading">Work board</h2>
            <small>Read-only · from your connected services{demo ? " · demo data" : ""}</small>
          </div>
          <button className="icon-button" aria-label="Refresh work board" title="Refresh" disabled={refreshing || demo} onClick={() => void refresh()}>
            {refreshing ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}
          </button>
          <button className="icon-button" aria-label="Close work board" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="pr-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "needs"} className={tab === "needs" ? "on" : ""} onClick={() => setTab("needs")}>Awaiting you{needs.some((signal) => !signal.seen) && <b>{needs.filter((signal) => !signal.seen).length}</b>}</button>
          <button role="tab" aria-selected={tab === "other"} className={tab === "other" ? "on" : ""} onClick={() => setTab("other")}>Later &amp; stale{other.length > 0 && <b>{other.length}</b>}</button>
          <button role="tab" aria-selected={tab === "connectors"} className={tab === "connectors" ? "on" : ""} onClick={() => setTab("connectors")}><Plug size={12} />Connectors{needsAttention > 0 && <b>{needsAttention}</b>}</button>
        </div>
        <div className="pr-body">
          {seenError && <p className="pr-error" role="alert">Could not save your seen status on this device.</p>}
          {tab === "connectors" ? (
            <>
              {board.problems.length > 0 && <div className="work-problems" role="alert">{board.problems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
              {board.connectors.length > 0 ? (
                <ul className="pr-list">{board.connectors.map((connector) => <Connector key={connector.id} connector={connector} onToggle={onToggle} onProjects={onProjects} />)}</ul>
              ) : (
                <div className="pr-empty work-setup">
                  <p>{board.unconfigured ? "No services are connected yet." : "No usable connectors were found."}</p>
                  <p>Connectors are defined in <code>~/.gitkeep/mcp.json</code> so that only you can add a command. Turning them on or off happens here.</p>
                  <pre>{CONNECTOR_EXAMPLE}</pre>
                  <p>Then run <code>chmod 600 ~/.gitkeep/mcp.json</code> and restart Gitkeep. Keep secrets out of the file: write <code>{"${NAME}"}</code> and set that environment variable.</p>
                </div>
              )}
            </>
          ) : shown.length === 0 ? (
            <div className="pr-empty">
              <p>{tab === "needs"
                ? board.connectors.some((connector) => connector.enabled) ? needsAttention > 0 ? "Nothing to show, but some connectors need attention. This is not an all clear." : "Nothing is waiting on you." : "No connector is on, so there is nothing to check."
                : "Nothing here."}</p>
              {tab === "needs" && board.dismissed > 0 && <p>{board.dismissed} hidden on this device.</p>}
            </div>
          ) : (
            <ul className="pr-list">{[...shown].sort((a, b) => Number(!!a.seen) - Number(!!b.seen)).map((signal) => <Row key={signal.key} signal={signal} onMarkSeen={mark} />)}</ul>
          )}
        </div>
      </section>
    </div>
  );
}

import { useState } from "react";
import { ClipboardList, EyeOff, ExternalLink, LoaderCircle, Plug, RefreshCw, X } from "lucide-react";
import type { ConnectorInfo, ConnectorState, Signal, SignalBoard } from "../signalTypes";
import { relativeTime } from "../starGirlLogic";
import "./PrPanel.css";
import "./WorkBoard.css";

interface WorkBoardProps {
  board: SignalBoard;
  demo?: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onDismiss: (key: string) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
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

const EXAMPLE = `{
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

function Row({ signal, onDismiss }: { signal: Signal; onDismiss: (key: string) => void }) {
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
      </div>
      <button className="icon-button" aria-label={`Hide ${signal.title} on this device`} title="Hide on this device until it changes. Nothing changes at the source." onClick={() => onDismiss(signal.key)}><EyeOff size={15} /></button>
      {signal.url && <a className="icon-button pr-open" href={signal.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${signal.title} in ${SOURCE_LABEL[signal.source]}`} title={`Open in ${SOURCE_LABEL[signal.source]}`}><ExternalLink size={15} /></a>}
    </li>
  );
}

function Connector({ connector, onToggle }: { connector: ConnectorInfo; onToggle: (id: string, enabled: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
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
      </div>
      <button className="subtle-button" disabled={busy} aria-pressed={connector.enabled} onClick={() => { setBusy(true); void onToggle(connector.id, !connector.enabled).finally(() => setBusy(false)); }}>
        {connector.enabled ? "Turn off" : "Turn on"}
      </button>
    </li>
  );
}

export function WorkBoard({ board, demo, onClose, onRefresh, onDismiss, onToggle }: WorkBoardProps) {
  const [tab, setTab] = useState<Tab>("needs");
  const [refreshing, setRefreshing] = useState(false);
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
      <section className="quest-modal pr-modal" role="dialog" aria-modal="true" aria-labelledby="work-heading">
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
          <button role="tab" aria-selected={tab === "needs"} className={tab === "needs" ? "on" : ""} onClick={() => setTab("needs")}>Awaiting you{needs.length > 0 && <b>{needs.length}</b>}</button>
          <button role="tab" aria-selected={tab === "other"} className={tab === "other" ? "on" : ""} onClick={() => setTab("other")}>Later &amp; stale{other.length > 0 && <b>{other.length}</b>}</button>
          <button role="tab" aria-selected={tab === "connectors"} className={tab === "connectors" ? "on" : ""} onClick={() => setTab("connectors")}><Plug size={12} />Connectors{needsAttention > 0 && <b>{needsAttention}</b>}</button>
        </div>
        <div className="pr-body">
          {tab === "connectors" ? (
            <>
              {board.problems.length > 0 && <div className="work-problems" role="alert">{board.problems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
              {board.connectors.length > 0 ? (
                <ul className="pr-list">{board.connectors.map((connector) => <Connector key={connector.id} connector={connector} onToggle={onToggle} />)}</ul>
              ) : (
                <div className="pr-empty work-setup">
                  <p>{board.unconfigured ? "No services are connected yet." : "No usable connectors were found."}</p>
                  <p>Connectors are defined in <code>~/.gitkeep/mcp.json</code> so that only you can add a command. Turning them on or off happens here.</p>
                  <pre>{EXAMPLE}</pre>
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
            <ul className="pr-list">{shown.map((signal) => <Row key={signal.key} signal={signal} onDismiss={(key) => void onDismiss(key)} />)}</ul>
          )}
        </div>
      </section>
    </div>
  );
}

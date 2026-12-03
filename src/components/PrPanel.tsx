import { useState } from "react";
import { ExternalLink, LoaderCircle, RefreshCw, Star, X } from "lucide-react";
import type { PrDashboard, PrItem } from "../prTypes";
import { PR_TABS, relativeTime, statusChips, tabCounts, tabItems, type PrTab } from "../starGirlLogic";
import { PrDetailView } from "./PrDetailView";
import "./PrPanel.css";

interface PrPanelProps {
  dashboard: PrDashboard | null;
  demo?: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const EMPTY: Record<PrTab, string> = {
  needs: "Nothing is waiting on you. The star girl is humming.",
  mine: "You have no open pull requests.",
  conflicts: "No merge conflicts. Tidy work.",
  comments: "No open comment threads.",
};

function Row({ item, onOpen }: { item: PrItem; onOpen: (item: PrItem) => void }) {
  const chips = statusChips(item);
  return (
    <li className="pr-row">
      <button className="pr-main pr-main-button" onClick={() => onOpen(item)} aria-label={`${item.repo} number ${item.number}: ${item.title}. Show details`}>
        <div className="pr-ref">{item.repo}#{item.number}<span>{item.author ? ` · ${item.author}` : ""} · {relativeTime(item.updatedAt)}</span></div>
        <div className="pr-title">{item.title}</div>
        {chips.length > 0 && <div className="pr-chips">{chips.map((chip) => <span key={chip.key} className={`pr-chip pr-chip-${chip.tone}`}>{chip.label}</span>)}</div>}
      </button>
      <a className="icon-button pr-open" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.repo}#${item.number} on GitHub`} title="Open on GitHub"><ExternalLink size={15} /></a>
    </li>
  );
}

export function PrPanel({ dashboard, demo, onClose, onRefresh }: PrPanelProps) {
  const [tab, setTab] = useState<PrTab>("needs");
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<PrItem | null>(null);
  const counts = tabCounts(dashboard);
  const items = tabItems(dashboard, tab);
  const error = dashboard?.error;

  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="quest-modal pr-modal" role="dialog" aria-modal="true" aria-labelledby="pr-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Star size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">NEWS FROM THE STAR GIRL</span>
            <h2 id="pr-heading">Pull requests</h2>
            <small>{dashboard?.viewer ? `@${dashboard.viewer.login}` : "GitHub"}{demo ? " · demo data" : ""}</small>
          </div>
          <button className="icon-button" aria-label="Refresh pull requests" title="Refresh" disabled={refreshing || demo} onClick={() => void refresh()}>
            {refreshing ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}
          </button>
          <button className="icon-button" aria-label="Close pull requests" onClick={onClose}><X size={18} /></button>
        </header>
        {selected && <div className="pr-body"><PrDetailView item={selected} demo={demo} onBack={() => setSelected(null)} /></div>}
        {!selected && <div className="pr-tabs" role="tablist">
          {PR_TABS.map(({ key, label }) => (
            <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
              {label}{counts[key] > 0 && <b>{counts[key]}</b>}
            </button>
          ))}
        </div>}
        {!selected && <div className="pr-body">
          {error ? (
            <div className="pr-empty">
              <p>{error.code === "no-auth" ? "No GitHub sign-in yet." : error.message}</p>
              {error.code === "no-auth" ? <p>Run <code>gh auth login</code> in a terminal, then refresh.</p> : error.hint && <p>{error.hint}</p>}
            </div>
          ) : !dashboard ? (
            <div className="pr-empty"><LoaderCircle size={18} className="spin" /><p>Fetching the latest PR news…</p></div>
          ) : items.length === 0 ? (
            <div className="pr-empty"><p>{EMPTY[tab]}</p></div>
          ) : (
            <ul className="pr-list">{items.map((item) => <Row key={item.id} item={item} onOpen={setSelected} />)}</ul>
          )}
        </div>}
      </section>
    </div>
  );
}

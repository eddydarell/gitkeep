import { useEffect, useRef, useState } from "react";
import { ExternalLink, LoaderCircle, RefreshCw, Star, X } from "lucide-react";
import type { PrDashboard, PrDeployment, PrItem } from "../prTypes";
import { activitySummaryText, parseSeenPrs, prHighlight, prSeenKey, prSeenStorageKey, type SeenPrs } from "../prSeen";
import { closedStateLabel, deploymentStages, evidenceUrl, PR_TABS, relativeTime, statusChips, tabCounts, tabItems, type PrTab } from "../starGirlLogic";
import { PrDetailView } from "./PrDetailView";
import "./PrPanel.css";
import { useModalFocus } from "../useModalFocus";

interface PrPanelProps {
  dashboard: PrDashboard | null;
  demo?: boolean;
  resetVersion?: number;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

const EMPTY: Record<PrTab, string> = {
  needs: "Nothing is waiting on you. The star girl is humming.",
  mine: "You have no open pull requests.",
  conflicts: "No merge conflicts. Tidy work.",
  comments: "No open comment threads.",
  closed: "No closed pull requests in this window.",
};

const STAGE_LABELS: Record<PrDeployment["status"], string> = {
  deployed: "Reached", pending: "Pending", running: "Running", failed: "Failed", unknown: "Unknown", "not-applicable": "Not applicable",
};

const saveSeen = (scope: string, key: string, marked: boolean, revision?: number) => fetch("/api/prs/seen", {
  method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ scope, key, marked, revision }),
});

function Timestamp({ value }: { value?: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <>Unavailable</>;
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

export function ClosedScope({ dashboard }: { dashboard: PrDashboard }) {
  return <p className="pr-scope">Pull requests involving you, closed in the last {dashboard.closedWindowDays ?? 30} days, plus your merged PRs still being tracked for production or rollback.{dashboard.closedTruncated ? " Results are capped; some pull requests may be omitted." : ""} “Reached” means a successful deployment historically contained the merge commit, not that it is currently active. “Reported live” is inferred from deployment records, not a runtime check. Evidence may be limited and does not establish the first arrival.</p>;
}

export function ClosedDetails({ item }: { item: PrItem }) {
  return (
    <>
      <div className="pr-closed-state">{closedStateLabel(item)}</div>
      <div className="pr-lifecycle">
        <span>Created: <Timestamp value={item.createdAt} /></span>
        <span>Closed: <Timestamp value={item.closedAt} /></span>
        <span>Merged: <Timestamp value={item.mergedAt} /></span>
      </div>
      <div className="pr-lifecycle">
        <span>Involvement: {item.involvement?.length ? item.involvement.join(", ") : "Unavailable"}</span>
        <span>Base: {item.baseRefName || "Unavailable"}</span>
        <span>Merge SHA: {item.mergeCommitOid || "Unavailable"}</span>
        {item.mergedBy && <span>Merged by: {item.mergedBy}</span>}
      </div>
      <div className="pr-deployments" aria-label="Deployment stages">
        {deploymentStages(item).map((stage) => {
          const link = evidenceUrl(stage.url);
          return <div className="pr-stage" key={stage.environment}>
            <details>
              <summary><strong>{stage.environment.toUpperCase()}</strong> <span className={`pr-stage-${stage.status}`}>{STAGE_LABELS[stage.status]}</span></summary>
              <div className="pr-stage-details">
                <p>Reported live: {stage.reportedLive?.status === "included" ? "Included" : stage.reportedLive?.status === "not-included" ? "Not included" : stage.reportedLive?.status === "not-applicable" ? "Not applicable" : "Unknown"}</p>
                {stage.reportedLive?.version && <p>Reported version: <code>{stage.reportedLive.version}</code></p>}
                {stage.reportedLive?.updatedAt && <p>Reported time: <Timestamp value={stage.reportedLive.updatedAt} /></p>}
                {evidenceUrl(stage.reportedLive?.url) && <a href={evidenceUrl(stage.reportedLive?.url)!} target="_blank" rel="noopener noreferrer">View reported live evidence <ExternalLink size={12} aria-hidden="true" /></a>}
                {stage.status !== "unknown" && <p>{stage.description || "No deployment details available."}</p>}
                <p>Evidence time: <Timestamp value={stage.updatedAt} /></p>
                {stage.source && <p>Source: {stage.source}</p>}
                {stage.version && <p>Version: {stage.version}</p>}
                {link && <a href={link} target="_blank" rel="noopener noreferrer">View deployment evidence <ExternalLink size={12} aria-hidden="true" /></a>}
                {stage.url && !link && <p>Evidence link unavailable.</p>}
              </div>
            </details>
            {stage.status === "unknown" && <p className="pr-stage-note">{stage.description || "No deployment evidence available."}</p>}
          </div>;
        })}
      </div>
    </>
  );
}

export function Row({ item, closed, seenAt, onOpen, onToggleSeen, onVisit, seenReady = true }: { item: PrItem; closed: boolean; seenAt?: string; onOpen: (item: PrItem) => void; onToggleSeen: (item: PrItem) => void; onVisit?: (item: PrItem) => void; seenReady?: boolean }) {
  const chips = closed ? [] : statusChips(item);
  const highlight = prHighlight(item, seenAt, closed, seenReady);
  return (
    <li className={`pr-row${highlight.attention ? " pr-row-attention" : ""}${highlight.isNew ? " pr-row-new" : ""}`}>
      <div className="pr-main">
        <button className="pr-main-button" onClick={() => onOpen(item)} aria-label={`${item.repo} number ${item.number}: ${item.title}. Show details`}>
          {(highlight.attention || highlight.isNew) && <div className="pr-flags">{highlight.attention && <span className="pr-flag pr-flag-attention">Needs you</span>}{highlight.isNew && <span className="pr-flag pr-flag-new">New</span>}</div>}
          <div className="pr-ref">{item.repo}#{item.number}<span>{item.author ? ` · ${item.author}` : ""} · {relativeTime(item.updatedAt)}</span></div>
          <div className="pr-title">{item.title}</div>
          {chips.length > 0 && <div className="pr-chips">{chips.map((chip) => <span key={chip.key} className={`pr-chip pr-chip-${chip.tone}`}>{chip.label}</span>)}</div>}
        </button>
        {seenAt && <div className="pr-seen-date">{seenAt === "baseline" ? "No new updates since connecting" : <>Seen in the village: <Timestamp value={seenAt} /></>}</div>}
        {!seenAt && !!item.activitySummary?.length && <div className="pr-seen-date">Updates: {activitySummaryText(item.activitySummary)}{item.activitySummaryTruncated ? " · Earlier updates omitted" : ""}</div>}
        {item.activityIncomplete && <div className="pr-seen-date">Activity history may be incomplete.</div>}
        {closed && <ClosedDetails item={item} />}
      </div>
      <button className="pr-seen-toggle" disabled={!seenReady} onClick={() => onToggleSeen(item)} aria-label={`${seenAt ? "Mark as unseen" : "Mark as seen"}: ${item.repo}#${item.number}`} title="Only saved in GitKeep">{seenAt ? "Mark unseen" : "Mark seen"}</button>
      <a className="icon-button pr-open" href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => onVisit?.(item)} aria-label={`Open ${item.repo}#${item.number} on GitHub`} title="Open on GitHub"><ExternalLink size={15} /></a>
    </li>
  );
}

function DeploymentEnvironmentSettings({ repositories, onRefresh }: { repositories: string[]; onRefresh: () => Promise<void> }) {
  const [repo, setRepo] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [suggested, setSuggested] = useState<Partial<Record<"dev" | "qa" | "prd", string>>>({});
  const [mapping, setMapping] = useState<Record<"dev" | "qa" | "prd", string> | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!repo) { setMapping(null); return; }
    let cancelled = false;
    setMapping(null); setMessage("");
    void fetch(`/api/prs/environments?repo=${encodeURIComponent(repo)}`).then(async (response) => {
      if (!response.ok) throw new Error("Could not load GitHub environments.");
      const value = await response.json() as { names: string[]; suggested: Partial<Record<"dev" | "qa" | "prd", string>>; current: Record<"dev" | "qa" | "prd", string>; truncated: boolean };
      if (!cancelled) { setNames(value.names); setSuggested(value.suggested); setMapping(value.current); if (value.truncated) setMessage("Environment list is capped; some names may be missing."); }
    }).catch(() => { if (!cancelled) setMessage("Could not load GitHub environments."); });
    return () => { cancelled = true; };
  }, [repo]);
  const save = async () => {
    if (!mapping) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/prs/environments", { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ repo, mapping }) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? "Could not save environments."); }
      await onRefresh();
      setMessage("GitHub environment mapping saved.");
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : "Could not save environments."); }
    finally { setBusy(false); }
  };
  return <details className="pr-repository-scope">
    <summary>Deployment environments</summary>
    <p>Map GitHub deployment records to development, QA and production. Suggestions are not used until you save them. Azure DevOps deployment sources are not yet available.</p>
    <label>Repository <select value={repo} onChange={(event) => setRepo(event.target.value)}><option value="">Choose a repository</option>{repositories.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
    {mapping && <>
      {(["dev", "qa", "prd"] as const).map((stage) => <label key={stage}>{stage.toUpperCase()} <select value={mapping[stage]} onChange={(event) => setMapping({ ...mapping, [stage]: event.target.value })}>{[...new Set([mapping[stage], ...names])].map((name) => <option key={name} value={name}>{name}</option>)}</select></label>)}
      {Object.keys(suggested).length > 0 && <button className="subtle-button" type="button" onClick={() => setMapping({ ...mapping, ...suggested })}>Use suggested names</button>}
      <button className="subtle-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Confirm mapping"}</button>
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}

function RepositoryScope({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [available, setAvailable] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [input, setInput] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/prs/repositories").then(async (response) => {
      if (!response.ok) throw new Error("Could not load repository scope.");
      const value = await response.json() as { available: string[]; selected: string[] | null };
      if (!cancelled) { setAvailable(value.available); setSelected(value.selected); setLoaded(true); }
    }).catch(() => { if (!cancelled) setError("Could not load repository scope."); });
    return () => { cancelled = true; };
  }, []);
  const add = () => {
    const repo = input.trim().toLowerCase();
    if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)) { setError("Use owner/repository."); return; }
    setAvailable((current) => [...new Set([...current.map((item) => item.toLowerCase()), repo])].sort());
    setSelected((current) => [...new Set([...(current ?? []).map((item) => item.toLowerCase()), repo])]);
    setInput(""); setError("");
  };
  const save = async () => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/prs/repositories", { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ repositories: selected }) });
      if (!response.ok) throw new Error("Could not save repository scope.");
      const value = await response.json() as { available: string[]; selected: string[] | null };
      setAvailable(value.available); setSelected(value.selected);
      await onRefresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not save repository scope."); }
    finally { setSaving(false); }
  };
  return <details className="pr-repository-scope">
    <summary>Repository scope: {selected ? `${selected.length} selected` : "All accessible"}</summary>
    <p>GitHub searches accessible PRs; GitKeep only tracks selected repositories. The list shows repositories found in recent PRs; add others by name.</p>
    {loaded && <>
      <label><input type="radio" name="pr-repository-scope" checked={selected === null} onChange={() => setSelected(null)} /> All accessible repositories</label>
      <label><input type="radio" name="pr-repository-scope" checked={selected !== null} onChange={() => setSelected(selected ?? [])} /> Selected repositories</label>
      {selected !== null && <>
        <div className="pr-repository-list">{available.map((repo) => <label key={repo}><input type="checkbox" checked={selected.some((item) => item.toLowerCase() === repo.toLowerCase())} onChange={(event) => setSelected(event.target.checked ? [...selected, repo.toLowerCase()] : selected.filter((item) => item.toLowerCase() !== repo.toLowerCase()))} /> {repo}</label>)}</div>
        <label>Repository <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="owner/repository" /></label>
        <button className="subtle-button" type="button" onClick={add}>Add repository</button>
      </>}
      <button className="subtle-button" type="button" disabled={saving || (selected !== null && !selected.length)} onClick={() => void save()}>{saving ? "Saving…" : "Save repository scope"}</button>
    </>}
    {error && <p role="alert">{error}</p>}
    {loaded && <DeploymentEnvironmentSettings repositories={available} onRefresh={onRefresh} />}
  </details>;
}

export function PrPanel({ dashboard, demo, resetVersion = 0, onClose, onRefresh }: PrPanelProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const [tab, setTab] = useState<PrTab>("needs");
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<PrItem | null>(null);
  const storageKey = prSeenStorageKey(dashboard?.viewer?.login, Boolean(demo));
  const [stored, setStored] = useState<{ key: string; seen: SeenPrs; ready: boolean }>({ key: storageKey, seen: {}, ready: false });
  const [seenError, setSeenError] = useState("");
  const seen = stored.key === storageKey ? stored.seen : {};
  const seenReady = stored.key === storageKey && stored.ready;
  useEffect(() => {
    let cancelled = false;
    let changes = 0;
    setStored({ key: storageKey, seen: {}, ready: false });
    setSeenError("");
    if (demo && resetVersion > 0) {
      try { window.localStorage.removeItem(storageKey); } catch { /* Demo reset still clears bridge marks. */ }
    }
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: string; marks: SeenPrs }>).detail;
      if (detail?.scope === storageKey) { changes++; setStored({ key: storageKey, seen: detail.marks, ready: true }); }
    };
    window.addEventListener("gitkeep-pr-seen", sync);
    const load = async () => {
      // Import marks from the earlier browser-only implementation once this client connects.
      let local: SeenPrs = {};
      try { local = parseSeenPrs(window.localStorage.getItem(storageKey)); } catch { /* Local storage may be unavailable. */ }
      const entries = Object.entries(local);
      if (entries.length) {
        for (let index = 0; index < entries.length; index += 50) {
          const imported = await fetch("/api/prs/seen/import", {
            method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify({ scope: storageKey, marks: Object.fromEntries(entries.slice(index, index + 50)) }),
          });
          if (!imported.ok) throw new Error("Could not import seen marks");
        }
        try { window.localStorage.removeItem(storageKey); } catch { /* Import is still saved in the bridge. */ }
      }
      const started = changes;
      const response = await fetch(`/api/prs/seen?scope=${encodeURIComponent(storageKey)}`);
      if (!response.ok) throw new Error("Could not load seen marks");
      const marks = parseSeenPrs(JSON.stringify(await response.json()));
      if (!cancelled && changes === started) setStored({ key: storageKey, seen: marks, ready: true });
    };
    void load().catch(() => { if (!cancelled) setSeenError("Could not load seen status on this device."); });
    return () => { cancelled = true; window.removeEventListener("gitkeep-pr-seen", sync); };
  }, [storageKey, demo, resetVersion]);
  const mark = async (item: PrItem, marked: boolean) => {
    try {
      const response = await saveSeen(storageKey, prSeenKey(item), marked, item.activityRevision);
      if (response.status === 409) {
        await onRefresh();
        setSelected(null);
        throw new Error("New updates arrived; review the refreshed PR before marking it seen.");
      }
      if (!response.ok) throw new Error("Could not save seen status on this device.");
      const marks = parseSeenPrs(JSON.stringify(await response.json()));
      setStored({ key: storageKey, seen: marks, ready: true });
      window.dispatchEvent(new CustomEvent("gitkeep-pr-seen", { detail: { scope: storageKey, marks } }));
      setSeenError("");
    } catch (error) { setSeenError(error instanceof Error ? error.message : "Could not save seen status on this device."); }
  };
  const toggleSeen = (item: PrItem) => { void mark(item, !seen[prSeenKey(item)]); };
  const counts = tabCounts(dashboard, seen);
  const items = tabItems(dashboard, tab, seen);
  const error = dashboard?.error;

  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal pr-modal" role="dialog" aria-modal="true" aria-labelledby="pr-heading">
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
        {selected && <div className="pr-body"><PrDetailView item={selected} demo={demo} onBack={() => setSelected(null)} onVisit={() => { if (!seen[prSeenKey(selected)]) void mark(selected, true); }} /></div>}
        {!selected && <div className="pr-tabs" role="tablist">
          {PR_TABS.map(({ key, label }) => (
            <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
              {label}{counts[key] > 0 && <b>{counts[key]}</b>}
            </button>
          ))}
        </div>}
        {!selected && <div className="pr-body">
          {error && (
            <div className="pr-error" role="status">
              <p>{error.code === "no-auth" ? "No GitHub sign-in yet." : error.message}</p>
              {error.code === "no-auth" ? <p>Run <code>gh auth login</code> in a terminal, then refresh.</p> : error.hint && <p>{error.hint}</p>}
              <p>Showing available data; it may be incomplete or out of date.</p>
            </div>
          )}
          {seenError && <p className="pr-error" role="alert">{seenError}</p>}
          {dashboard?.viewer && !demo && <RepositoryScope key={dashboard.viewer.login} onRefresh={onRefresh} />}
          {dashboard && <p className="pr-scope">Seen marks are saved on this device only and do not change GitHub.</p>}
          {dashboard?.resultsTruncated && <p className="pr-error" role="status">Some PR searches are capped; results may be missing.</p>}
          {dashboard?.mentionsTruncated && tab === "needs" && <p className="pr-error" role="status">Mention results are capped; some PRs may be missing.</p>}
          {dashboard && tab === "closed" && <ClosedScope dashboard={dashboard} />}
          {dashboard?.trackingIncomplete && tab === "closed" && <p className="pr-error" role="status">Some retained PRs could not be checked; deployment tracking may be incomplete.</p>}
          {!dashboard ? (
            <div className="pr-empty"><LoaderCircle size={18} className="spin" /><p>Fetching the latest PR news…</p></div>
          ) : items.length === 0 ? (
            <div className="pr-empty"><p>{error ? "No pull requests available for this tab." : EMPTY[tab]}</p></div>
          ) : (
            <ul className="pr-list">{items.map((item) => <Row key={item.id} item={item} closed={tab === "closed"} seenAt={seen[prSeenKey(item)]} seenReady={seenReady} onOpen={setSelected} onToggleSeen={toggleSeen} onVisit={(entry) => { if (!seen[prSeenKey(entry)]) void mark(entry, true); }} />)}</ul>
          )}
        </div>}
      </section>
    </div>
  );
}

import { Skull, X } from "lucide-react";
import { useEffect, useState } from "react";
import { formatTokens, formatUsd, shortModel, totalTokens } from "../format";
import { GRAVE_TTL_MS, msLeft, type GraveFailureContext, type GraveRecord } from "../scene/world/graveRecords";
import type { ChronicleEntry } from "../types";
import "./GravePanel.css";

const HARNESS: Record<string, string> = { opencode: "OpenCode", claude: "Claude Code", codex: "Codex", "copilot-cli": "Copilot CLI", "copilot-vscode": "Copilot in VS Code" };

function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

function ago(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** Plain-language account of the failure, from the neutral facts kept about the run. */
export function summarizeGrave(record: GraveRecord, trail: readonly ChronicleEntry[]): string {
  if (record.legacy) return "This stone was raised before Gitkeep kept details about failed runs, so only the fact of the failure is known.";
  const who = `${record.agentName}${record.role ? ` (${record.role}${record.model ? `, ${shortModel({ providerID: record.model.split("/")[0], id: record.model.split("/").slice(1).join("/") })}` : ""})` : ""}`;
  const where = record.branch ? ` on ${record.branch}` : "";
  const using = record.toolName ? ` while using the ${record.toolName} tool` : record.activity && record.activity !== "idle" ? ` while ${record.activity}` : "";
  const spent = record.tokens && totalTokens(record.tokens) > 0 ? ` It had used ${formatTokens(totalTokens(record.tokens))} tokens${record.costUsd !== undefined ? ` (${formatUsd(record.costUsd)} ${record.costKind ?? ""})` : ""}.` : "";
  const failure = trail.find((entry) => /fail|error/i.test(entry.summary));
  return `${who}'s run failed${where}${using}.${spent}${failure ? ` The last recorded failure was: “${failure.summary}”.` : ""}`;
}

interface GravePanelProps {
  record: GraveRecord;
  /** Chronicle entries of every realm; this picks the ones for the fallen run. */
  chronicle: readonly ChronicleEntry[];
  onClose: () => void;
}

export function GravePanel({ record, chronicle, onClose }: GravePanelProps) {
  const [now, setNow] = useState(() => Date.now());
  const [context, setContext] = useState<GraveFailureContext | undefined>(record.failureContext);
  useEffect(() => {
    setContext(record.failureContext);
    const onContext = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; context: GraveFailureContext }>).detail;
      if (detail?.id === record.id) setContext(detail.context);
    };
    window.addEventListener("gitkeep-grave-context", onContext);
    return () => window.removeEventListener("gitkeep-grave-context", onContext);
  }, [record]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.clearInterval(id); window.removeEventListener("keydown", onKey); };
  }, [onClose]);

  const trail = record.sessionId
    ? chronicle.filter((entry) => entry.sessionId === record.sessionId && new Date(entry.at).getTime() <= record.failedAt + 60_000).slice(0, 8)
    : [];
  const rows: Array<[string, string | undefined]> = [
    ["Failed", `${new Date(record.failedAt).toLocaleString()} · ${ago(now - record.failedAt)}`],
    ["Role", record.role || undefined],
    ["Model", record.model ? shortModel({ providerID: record.model.split("/")[0], id: record.model.split("/").slice(1).join("/") }) : undefined],
    ["Harness", record.harness ? HARNESS[record.harness] ?? record.harness : undefined],
    ["Branch", record.branch],
    ["Tool in use", record.toolName],
    ["Last activity", record.activity],
    ["Session", record.sessionId ? record.sessionId.slice(0, 18) : undefined],
    ["Apprentice of", record.parentSessionId ? record.parentSessionId.slice(0, 18) : undefined],
  ];
  const left = msLeft(record, now, GRAVE_TTL_MS);
  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="quest-modal grave-modal" role="dialog" aria-modal="true" aria-labelledby="grave-heading">
        <header className="quest-header">
          <div className="quest-emblem grave-emblem"><Skull size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">HERE LIES A FAILED RUN</span><h2 id="grave-heading">{record.agentName}</h2><small>{record.role || "Agent"}</small></div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="grave-body">
          <p className="grave-summary">{summarizeGrave(record, trail)}</p>
          <dl className="grave-facts">
            {rows.filter((row): row is [string, string] => Boolean(row[1])).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {record.tokens && totalTokens(record.tokens) > 0 && (
            <div className="grave-tokens">
              <h3>Spent before it fell</h3>
              <div>
                <span><small>Input</small>{formatTokens(record.tokens.input)}</span>
                <span><small>Output</small>{formatTokens(record.tokens.output)}</span>
                <span><small>Reasoning</small>{formatTokens(record.tokens.reasoning)}</span>
                <span><small>Cache</small>{formatTokens(record.tokens.cacheRead + record.tokens.cacheWrite)}</span>
                {record.costUsd !== undefined && <span><small>{record.costKind === "reported" ? "Reported" : "Estimated"}</small>{formatUsd(record.costUsd)}</span>}
              </div>
            </div>
          )}
          <div className="grave-context">
            <h3>Failure details</h3>
            {context?.error ? <p>{[context.error.type, context.error.status !== undefined ? `HTTP ${context.error.status}` : undefined, context.error.message].filter(Boolean).join(" · ")}</p> : <p>No error details were reported.</p>}
            {context?.prompt && <><h3>Last prompt</h3><pre>{context.prompt}</pre></>}
            {context?.responses.map((response, index) => <div key={index}><h3>Response {index + 1}</h3><pre>{response}</pre></div>)}
            {!context?.prompt && !context?.responses.length && <p>Conversation details are unavailable for this failure.</p>}
            <small>These excerpts can contain sensitive information and are saved locally with this grave.</small>
          </div>
          {trail.length > 0 && (
            <div className="grave-trail">
              <h3>Final moments</h3>
              <ol>{trail.map((entry) => <li key={entry.id}><time>{new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span>{entry.summary}</span></li>)}</ol>
            </div>
          )}
        </div>
        <footer className="quest-footer"><span>{left > 0 ? `This stone fades in ${duration(left)}` : "This stone is fading"}</span><button onClick={onClose}>Close</button></footer>
      </section>
    </div>
  );
}

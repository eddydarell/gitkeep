import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, LoaderCircle, Music, X } from "lucide-react";
import { demoBallad, fetchBallad, recomposeBallad, type Ballad } from "../ballad";
import { balladSourceLabel } from "../balladLogic";
import type { Village } from "../types";
import "./BalladPanel.css";
import { useModalFocus } from "../useModalFocus";

interface BalladPanelProps {
  village: Village;
  onClose: () => void;
}

const sinceLabel = (since: number) => (since > 0 ? `since ${new Date(since).toLocaleString()}` : "recent sessions");

export function BalladPanel({ village, onClose }: BalladPanelProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const [ballad, setBallad] = useState<Ballad | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (recompose: boolean) => {
    setLoading(true);
    setError("");
    try {
      if (village.demo) setBallad(demoBallad(village.name));
      else setBallad(await (recompose ? recomposeBallad(village.id) : fetchBallad(village.id)));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The bard lost his voice.");
    } finally {
      setLoading(false);
    }
  }, [village.demo, village.id, village.name]);

  useEffect(() => { void load(false); }, [load]);

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal ballad-modal" role="dialog" aria-modal="true" aria-labelledby="ballad-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Music size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">PIP THE BARD</span><h2 id="ballad-heading">The Ballad of {village.name}</h2>{ballad && <small>{balladSourceLabel(ballad)}</small>}</div>
          <button className="icon-button" aria-label="Close ballad" onClick={onClose}><X size={18} /></button>
        </header>
        {loading && !ballad ? <div className="quest-loading"><LoaderCircle size={20} className="spin" />Tuning the lute…</div> : ballad && (
          <div className="ballad-scroll">
            <div className="ballad-lyrics">{ballad.lines.map((line, index) => <p key={index}>{line}</p>)}</div>
            <div className="ballad-coverage">
              <h3>Sung about ({sinceLabel(ballad.coverage.since)})</h3>
              {ballad.coverage.sessions.length ? (
                <ul>{ballad.coverage.sessions.map((session, index) => (
                  <li key={index}><strong title={session.title}>{session.title}</strong><small>{[session.agent, session.outcome].filter(Boolean).join(" · ")}</small></li>
                ))}</ul>
              ) : <div className="quest-empty">No recent sessions to sing about yet.</div>}
            </div>
          </div>
        )}
        {error && <div className="quest-error"><AlertTriangle size={14} />{error}</div>}
        <footer className="quest-footer"><span><Music size={13} />Pip sings a new verse after each visit</span><button disabled={loading} onClick={() => void load(true)}>{loading ? "Composing…" : "Sing again / Recompose"}</button></footer>
      </section>
    </div>
  );
}

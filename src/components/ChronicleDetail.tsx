import { History, MousePointer2, X } from "lucide-react";
import { useRef } from "react";
import { formatChronicleContent } from "../chronicle";
import type { ChronicleEntry } from "../types";
import { useModalFocus } from "../useModalFocus";

interface ChronicleDetailProps {
  entry: ChronicleEntry;
  realmName: string;
  onClose: () => void;
  onFollow?: () => void;
}

export function ChronicleDetail({ entry, realmName, onClose, onFollow }: ChronicleDetailProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <section ref={dialog} className="quest-modal chronicle-detail-modal" role="dialog" aria-modal="true" aria-labelledby="chronicle-detail-heading">
        <header className="quest-header">
          <div className="quest-emblem"><History size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">CHRONICLE ENTRY · {new Date(entry.at).toLocaleString()}</span>
            <h2 id="chronicle-detail-heading">{entry.agentName}</h2>
            <small>{realmName}</small>
          </div>
          <button className="icon-button" aria-label="Close chronicle entry" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="chronicle-detail-body">
          <div className="event-tags">
            <span className="event-badge">{entry.summary}</span>
            <span className="event-badge">{entry.state}</span>
            {entry.activity && <span className="event-badge">{entry.activity}</span>}
            {entry.parentSessionId && <span className="event-badge">Subagent</span>}
            {entry.toolName && <span className="tool-chip">{entry.toolName}</span>}
          </div>
          <section className="chronicle-detail-content" aria-label="Chronicle content">
            <h3>{entry.content ? "Recorded content" : "Event details"}</h3>
            {entry.content ? <pre>{formatChronicleContent(entry.content)}</pre> : <p>No additional content was recorded for this event.</p>}
          </section>
          {entry.content && <small className="chronicle-detail-privacy">Common credential patterns are redacted before local storage; prompts and thinking may contain sensitive text, so review before sharing.</small>}
        </div>
        <footer className="quest-footer">
          <span>{entry.parentSessionId ? `Subagent · parent ${entry.parentSessionId.slice(0, 12)}` : entry.sessionId ? `Session ${entry.sessionId.slice(0, 18)}` : "Session unavailable"}</span>
          <div>{onFollow && <button onClick={onFollow}><MousePointer2 size={13} /> Follow agent</button>}<button onClick={onClose}>Close</button></div>
        </footer>
      </section>
    </div>
  );
}

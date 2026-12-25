import * as React from "react";
import { Check, ShieldAlert, X } from "lucide-react";
import type { Agent } from "../types";

type PermissionDecision = "once" | "always" | "reject";

interface PermissionDialogProps {
  agent: Agent;
  onClose: () => void;
  onAnswer: (agent: Agent, decision: PermissionDecision) => Promise<void>;
}

export function PermissionDialog({ agent, onClose, onAnswer }: PermissionDialogProps) {
  const dialog = React.useRef<HTMLElement>(null);
  const closeRef = React.useRef(onClose);
  const [submitting, setSubmitting] = React.useState(false);
  closeRef.current = onClose;
  const permission = agent.permission;

  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>(".permission-dialog-close")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled)')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus();
    };
  }, []);

  if (!permission) return null;

  const reply = async (decision: PermissionDecision) => {
    setSubmitting(true);
    try {
      await onAnswer(agent, decision);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop permission-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal permission-dialog" role="dialog" aria-modal="true" aria-labelledby="permission-dialog-title" aria-describedby="permission-dialog-message">
        <header className="quest-header">
          <div className="quest-emblem permission-emblem"><ShieldAlert size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">AGENT REQUEST</span>
            <h2 id="permission-dialog-title">Review request from {agent.name}</h2>
            <small>{agent.sessionTitle ?? agent.role}</small>
          </div>
          <button type="button" className="icon-button permission-dialog-close" aria-label="Close request" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="permission-dialog-body">
          <div className="permission-request-action">
            <span>Requested action</span>
            <strong>{permission.action}</strong>
          </div>
          <p id="permission-dialog-message">{permission.message || `${agent.name} is asking to continue with this action.`}</p>
          {permission.resources.length > 0 && <section className="permission-resources" aria-label="Affected resources">
            <h3>Affected resources</h3>
            <ul>{permission.resources.map((resource, index) => <li key={`${resource}-${index}`}><code>{resource}</code></li>)}</ul>
          </section>}
        </div>
        <footer className="permission-dialog-footer">
          <button type="button" className="permission-always" disabled={submitting} onClick={() => void reply("always")}>Always allow…</button>
          <div className="permission-dialog-decisions">
            <button type="button" className="permission-reject" disabled={submitting} onClick={() => void reply("reject")}>Reject</button>
            <button type="button" className="permission-approve" disabled={submitting} onClick={() => void reply("once")}><Check size={14} />Approve once</button>
          </div>
        </footer>
      </section>
    </div>
  );
}

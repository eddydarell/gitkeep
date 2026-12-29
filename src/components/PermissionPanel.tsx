import * as React from "react";
import { Check, ShieldAlert } from "lucide-react";
import type { Agent } from "../types";

type PermissionDecision = "once" | "always" | "reject";

interface PermissionPanelProps {
  agent: Agent;
  onAnswer: (agent: Agent, decision: PermissionDecision) => Promise<void>;
}

export function PermissionPanel({ agent, onAnswer }: PermissionPanelProps) {
  const [submitting, setSubmitting] = React.useState(false);
  const permission = agent.permission;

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
    <section className="agent-request-panel permission-panel" aria-labelledby="permission-panel-title" aria-describedby="permission-panel-message">
      <header className="agent-request-heading">
        <ShieldAlert size={16} />
        <div>
          <span className="micro-label">APPROVAL NEEDED</span>
          <h3 id="permission-panel-title">{permission.action}</h3>
          <small>{agent.name}{agent.sessionTitle ? ` · ${agent.sessionTitle}` : ""}</small>
        </div>
      </header>
      <div className="agent-request-body">
        <p id="permission-panel-message">{permission.message || `${agent.name} is asking to continue with this action.`}</p>
        {permission.resources.length > 0 && <section className="permission-resources" aria-label="Affected resources">
          <h4>Affected resources</h4>
          <ul>{permission.resources.map((resource, index) => <li key={`${resource}-${index}`}><code>{resource}</code></li>)}</ul>
        </section>}
      </div>
      <footer className="agent-request-actions permission-actions">
        <button type="button" className="permission-always" disabled={submitting} onClick={() => void reply("always")}>Always allow…</button>
        <div className="permission-dialog-decisions">
          <button type="button" className="permission-reject" disabled={submitting} onClick={() => void reply("reject")}>Reject</button>
          <button type="button" className="permission-approve" disabled={submitting} onClick={() => void reply("once")}><Check size={14} />Approve once</button>
        </div>
      </footer>
    </section>
  );
}

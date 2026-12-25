import * as React from "react";
import { MessageSquare, X } from "lucide-react";
import type { Agent, AgentQuestionField } from "../types";

type AnswerValue = string | number | boolean | string[];
export type QuestionAnswer = Record<string, AnswerValue>;
const OTHER_OPTION = "\u0000other";

interface QuestionDialogProps {
  agent: Agent;
  onClose: () => void;
  onAnswer: (agent: Agent, answer: QuestionAnswer) => Promise<void>;
  onReject: (agent: Agent) => Promise<void>;
}

function initialAnswers(fields: AgentQuestionField[]): QuestionAnswer {
  return Object.fromEntries(fields.flatMap((field) => {
    if (field.type === "external") return [];
    if (field.default !== undefined) return [[field.key, field.default]];
    if (field.type === "boolean") return [[field.key, false]];
    if (field.type === "multiselect") return [[field.key, []]];
    return [];
  }));
}

function inputType(field: AgentQuestionField) {
  return field.format === "email" ? "email" : field.format === "uri" ? "url" : field.format === "date" ? "date" : field.format === "date-time" ? "datetime-local" : "text";
}

export function QuestionDialog({ agent, onClose, onAnswer, onReject }: QuestionDialogProps) {
  const dialog = React.useRef<HTMLElement>(null);
  const closeRef = React.useRef(onClose);
  const [answers, setAnswers] = React.useState<QuestionAnswer>(() => initialAnswers(agent.question?.fields ?? []));
  const [customValues, setCustomValues] = React.useState<Record<string, string>>({});
  const [customModes, setCustomModes] = React.useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  closeRef.current = onClose;
  const question = agent.question;

  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>(".question-dialog-close")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')];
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

  if (!question) return null;

  const setValue = (key: string, value: AnswerValue) => setAnswers((current) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");
    const answer: QuestionAnswer = {};
    for (const field of question.fields) {
      if (field.type === "external") continue;
      let value = answers[field.key];
      if (field.type === "string" && customModes[field.key]) value = customValues[field.key] ?? "";
      if (field.type === "multiselect" && field.custom && customValues[field.key]?.trim()) {
        value = [...(Array.isArray(value) ? value : []), customValues[field.key].trim()];
      }
      if (field.type === "number" || field.type === "integer") {
        if (value === undefined || value === "") {
          if (field.required) { setFormError(`${field.title || field.key} is required.`); return; }
          continue;
        }
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || (field.type === "integer" && !Number.isInteger(parsed)) || (field.minimum !== undefined && parsed < field.minimum) || (field.maximum !== undefined && parsed > field.maximum)) {
          setFormError(`Enter a valid ${field.type} for ${field.title || field.key}.`);
          return;
        }
        answer[field.key] = parsed;
        continue;
      }
      if (field.type === "multiselect") {
        const values = Array.isArray(value) ? value : [];
        if (field.required && values.length === 0) { setFormError(`Choose at least one option for ${field.title || field.key}.`); return; }
        answer[field.key] = values;
        continue;
      }
      if (field.type === "boolean") {
        answer[field.key] = value === true;
        continue;
      }
      const text = typeof value === "string" ? value : "";
      if (field.required && !text.trim()) { setFormError(`${field.title || field.key} is required.`); return; }
      if (text || field.required) answer[field.key] = text;
    }
    setSubmitting(true);
    try {
      await onAnswer(agent, answer);
    } finally {
      setSubmitting(false);
    }
  };

  const renderField = (field: AgentQuestionField, index: number) => {
    const id = `agent-question-${index}`;
    const value = answers[field.key];
    return <div className="question-field" key={field.key}>
      {field.type !== "boolean" && <label htmlFor={id}>{field.title || field.key}{field.required && <span aria-hidden="true"> *</span>}</label>}
      {field.description && <small>{field.description}</small>}
      {field.type === "external" ? (
        field.url ? <a href={field.url} target="_blank" rel="noreferrer">Open {field.title || "external form"}</a> : <span>External response required</span>
      ) : field.type === "boolean" ? (
        <label className="question-checkbox"><input id={id} type="checkbox" checked={value === true} onChange={(event) => setValue(field.key, event.target.checked)} /><span>{field.title || field.key}</span></label>
      ) : field.type === "multiselect" ? (
        <div className="question-options">
          {(field.options ?? []).map((option) => {
            const checked = Array.isArray(value) && value.includes(option.value);
            return <label key={option.value}><input type="checkbox" checked={checked} onChange={(event) => setValue(field.key, event.target.checked ? [...(Array.isArray(value) ? value : []), option.value] : (Array.isArray(value) ? value.filter((item) => item !== option.value) : []))} /><span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span></label>;
          })}
          {field.custom && <input aria-label={`Other ${field.title || field.key}`} placeholder="Other response" value={customValues[field.key] ?? ""} onChange={(event) => setCustomValues((current) => ({ ...current, [field.key]: event.target.value }))} />}
        </div>
      ) : field.type === "string" && field.options?.length ? (
        <>
          <select id={id} required={field.required} value={customModes[field.key] ? OTHER_OPTION : typeof value === "string" ? value : ""} onChange={(event) => {
            const custom = event.target.value === OTHER_OPTION;
            setCustomModes((current) => ({ ...current, [field.key]: custom }));
            setValue(field.key, custom ? "" : event.target.value);
          }}>
            <option value="">Choose an option</option>
            {field.options.map((option) => <option key={option.value} value={option.value}>{option.description ? `${option.label} — ${option.description}` : option.label}</option>)}
            {field.custom && <option value={OTHER_OPTION}>Other…</option>}
          </select>
          {customModes[field.key] && <input type="text" required={field.required} placeholder={field.placeholder || "Enter a response"} value={customValues[field.key] ?? ""} onChange={(event) => setCustomValues((current) => ({ ...current, [field.key]: event.target.value }))} />}
        </>
      ) : (
        <input id={id} type={field.type === "number" || field.type === "integer" ? "number" : inputType(field)} step={field.type === "integer" ? 1 : field.type === "number" ? "any" : undefined} min={field.minimum} max={field.maximum} minLength={field.minLength} maxLength={field.maxLength} required={field.required} placeholder={field.placeholder} value={typeof value === "string" || typeof value === "number" ? value : ""} onChange={(event) => setValue(field.key, event.target.value)} />
      )}
    </div>;
  };

  return (
    <div className="modal-backdrop question-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal question-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-question-title">
        <header className="quest-header">
          <div className="quest-emblem question-emblem"><MessageSquare size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">QUESTION FOR YOU</span>
            <h2 id="agent-question-title">{question.title}</h2>
            <small>{agent.name} · {agent.sessionTitle || agent.role}</small>
          </div>
          <button type="button" className="icon-button question-dialog-close" aria-label="Close question" onClick={onClose}><X size={18} /></button>
        </header>
        <form className="question-dialog-form" onSubmit={(event) => void submit(event)}>
          <div className="question-dialog-fields">
            {question.fields.map(renderField)}
            {question.fields.length === 0 && <p>This agent needs a response, but did not provide any answer fields.</p>}
            {formError && <p className="question-dialog-error" role="alert">{formError}</p>}
          </div>
          <footer className="permission-dialog-footer question-dialog-footer">
            <button type="button" className="permission-reject" disabled={submitting} onClick={async () => {
              setSubmitting(true);
              try { await onReject(agent); } finally { setSubmitting(false); }
            }}>Reject</button>
            <button type="submit" className="permission-approve" disabled={submitting || question.fields.length === 0}>Send answer</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

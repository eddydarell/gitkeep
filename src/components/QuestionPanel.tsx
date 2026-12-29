import * as React from "react";
import { MessageSquare } from "lucide-react";
import type { Agent, AgentQuestionField } from "../types";

type AnswerValue = string | number | boolean | string[];
export type QuestionAnswer = Record<string, AnswerValue>;
const OTHER_OPTION = "\u0000other";

interface QuestionPanelProps {
  agent: Agent;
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

export function QuestionPanel({ agent, onAnswer, onReject }: QuestionPanelProps) {
  const [answers, setAnswers] = React.useState<QuestionAnswer>(() => initialAnswers(agent.question?.fields ?? []));
  const [customValues, setCustomValues] = React.useState<Record<string, string>>({});
  const [customModes, setCustomModes] = React.useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const question = agent.question;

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
    const hasOptions = field.type === "string" && Boolean(field.options?.length);
    return <div className="question-field" key={field.key}>
      {field.type !== "boolean" && !hasOptions && <label htmlFor={id}>{field.title || field.key}{field.required && <span aria-hidden="true"> *</span>}</label>}
      {field.description && <small>{field.description}</small>}
      {field.type === "external" ? (
        field.url ? <a href={field.url} target="_blank" rel="noreferrer">Open {field.title || "external form"}</a> : <span>External response required</span>
      ) : field.type === "boolean" ? (
        <label className="question-checkbox"><input id={id} type="checkbox" checked={value === true} onChange={(event) => setValue(field.key, event.target.checked)} /><span>{field.title || field.key}</span></label>
      ) : field.type === "multiselect" ? (
        <div className="question-options">
          {(field.options ?? []).map((option) => {
            const checked = Array.isArray(value) && value.includes(option.value);
            return <label className={checked ? "selected" : ""} key={option.value}><input type="checkbox" checked={checked} onChange={(event) => setValue(field.key, event.target.checked ? [...(Array.isArray(value) ? value : []), option.value] : (Array.isArray(value) ? value.filter((item) => item !== option.value) : []))} /><span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span></label>;
          })}
          {field.custom && <input aria-label={`Other ${field.title || field.key}`} placeholder="Other response" value={customValues[field.key] ?? ""} onChange={(event) => setCustomValues((current) => ({ ...current, [field.key]: event.target.value }))} />}
        </div>
      ) : field.type === "string" && field.options?.length ? (
        <fieldset className="question-options question-radio-options" aria-required={field.required}>
          <legend>{field.title || field.key}{field.required && <span aria-hidden="true"> *</span>}</legend>
          {field.options.map((option) => <label className={!customModes[field.key] && value === option.value ? "selected" : ""} key={option.value}>
            <input type="radio" name={`${id}-choice`} value={option.value} required={field.required} checked={!customModes[field.key] && value === option.value} onChange={() => {
              setCustomModes((current) => ({ ...current, [field.key]: false }));
              setValue(field.key, option.value);
            }} />
            <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
          </label>)}
          {field.custom && <>
            <label className={customModes[field.key] ? "selected" : ""}><input type="radio" name={`${id}-choice`} value={OTHER_OPTION} required={field.required} checked={Boolean(customModes[field.key])} onChange={() => {
              setCustomModes((current) => ({ ...current, [field.key]: true }));
              setValue(field.key, "");
            }} /><span><strong>Other</strong></span></label>
            {customModes[field.key] && <input type="text" required={field.required} aria-label={`Other ${field.title || field.key}`} placeholder={field.placeholder || "Enter a response"} value={customValues[field.key] ?? ""} onChange={(event) => setCustomValues((current) => ({ ...current, [field.key]: event.target.value }))} />}
          </>}
        </fieldset>
      ) : (
        <input id={id} type={field.type === "number" || field.type === "integer" ? "number" : inputType(field)} step={field.type === "integer" ? 1 : field.type === "number" ? "any" : undefined} min={field.minimum} max={field.maximum} minLength={field.minLength} maxLength={field.maxLength} required={field.required} placeholder={field.placeholder} value={typeof value === "string" || typeof value === "number" ? value : ""} onChange={(event) => setValue(field.key, event.target.value)} />
      )}
    </div>;
  };

  return (
    <section className="agent-request-panel question-panel" aria-labelledby="agent-question-title">
      <header className="agent-request-heading">
        <MessageSquare size={16} />
        <div>
          <span className="micro-label">YOUR INPUT NEEDED</span>
          <h3 id="agent-question-title">{question.title}</h3>
          <small>{agent.name}{agent.sessionTitle ? ` · ${agent.sessionTitle}` : ""}</small>
        </div>
      </header>
      <form className="agent-request-form" onSubmit={(event) => void submit(event)}>
        <div className="agent-question-fields">
          {question.fields.map(renderField)}
          {question.fields.length === 0 && <p>This agent needs a response, but did not provide any answer fields.</p>}
          {formError && <p className="agent-request-error" role="alert">{formError}</p>}
        </div>
        <footer className="agent-request-actions question-actions">
          <button type="button" className="permission-reject" disabled={submitting} onClick={async () => {
            setSubmitting(true);
            try { await onReject(agent); } finally { setSubmitting(false); }
          }}>Reject</button>
          <button type="submit" className="permission-approve" disabled={submitting || question.fields.length === 0}>Send answer</button>
        </footer>
      </form>
    </section>
  );
}

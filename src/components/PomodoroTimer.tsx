import { Bot, Pause, Play, Plus, SkipForward, Square, X } from "lucide-react";
import { useState } from "react";
import {
  KIND_LABEL, PHASE_LABEL, PRESETS, SESSION_KINDS, buildPlan, clampConfig, currentStep, formatClock, formatDuration, isRunning, planDurationMs, remainingMs,
  type PomodoroConfig, type PomodoroRun, type SessionKind,
} from "../pomodoro";
import type { PomodoroPrefs, StartOptions } from "../usePomodoro";
import { ProgressRing } from "./PomodoroLauncher";

interface TimerTabProps {
  run: PomodoroRun | null;
  now: number;
  prefs: PomodoroPrefs;
  setPrefs: (update: Partial<PomodoroPrefs> | ((current: PomodoroPrefs) => PomodoroPrefs)) => void;
  realmName: string;
  agentCount: number;
  onStart: (options: StartOptions) => void;
  onPause: () => void;
  onResume: () => void;
  onSkip: () => void;
  onAbandon: () => void;
}

export const FIELDS: Array<{ key: keyof PomodoroConfig; label: string; min: number; max: number; unit?: string }> = [
  { key: "focusMin", label: "Focus", min: 1, max: 180, unit: "min" },
  { key: "shortBreakMin", label: "Short break", min: 1, max: 60, unit: "min" },
  { key: "longBreakMin", label: "Long break", min: 1, max: 120, unit: "min" },
  { key: "rounds", label: "Rounds", min: 1, max: 12 },
  { key: "longBreakEvery", label: "Long break every", min: 2, max: 8, unit: "rounds" },
];

function SetupForm({ prefs, setPrefs, realmName, agentCount, onStart }: Pick<TimerTabProps, "prefs" | "setPrefs" | "realmName" | "agentCount" | "onStart">) {
  const [kind, setKind] = useState<SessionKind>(prefs.kind);
  const [config, setConfig] = useState<PomodoroConfig>(prefs.config);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const clean = clampConfig(config, PRESETS[kind]);
  const total = planDurationMs(clean);

  const pickKind = (next: SessionKind) => {
    setKind(next);
    setConfig(PRESETS[next]);
  };
  const saveTemplate = () => {
    const label = name.trim() || `${KIND_LABEL[kind]} ${clean.focusMin}/${clean.shortBreakMin}`;
    setPrefs((current) => ({ ...current, templates: [...current.templates, { id: `t-${Date.now().toString(36)}`, name: label.slice(0, 40), kind, config: clean }].slice(-20) }));
  };

  return (
    <form className="pom-setup" onSubmit={(event) => { event.preventDefault(); onStart({ name: name || `${KIND_LABEL[kind]} session`, kind, goal, config: clean }); }}>
      <label className="pom-field">
        <span>Session name</span>
        <input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder={`${KIND_LABEL[kind]} session`} />
      </label>
      <div className="pom-field">
        <span>Type</span>
        <div className="pom-chips" role="radiogroup" aria-label="Session type">
          {SESSION_KINDS.map((item) => (
            <button type="button" key={item} role="radio" aria-checked={kind === item} className={kind === item ? "on" : ""} onClick={() => pickKind(item)}>{KIND_LABEL[item]}</button>
          ))}
        </div>
      </div>
      <label className="pom-field">
        <span>Goal <em>(optional)</em></span>
        <input value={goal} maxLength={200} onChange={(event) => setGoal(event.target.value)} placeholder="What will be done by the end?" />
      </label>
      <div className="pom-grid">
        {FIELDS.map((field) => (
          <label key={field.key} className="pom-number">
            <span>{field.label}</span>
            <div><input type="number" inputMode="numeric" min={field.min} max={field.max} value={config[field.key]}
              onChange={(event) => setConfig((current) => ({ ...current, [field.key]: Number(event.target.value) }))}
              onBlur={() => setConfig(clean)} />{field.unit && <small>{field.unit}</small>}</div>
          </label>
        ))}
      </div>
      {prefs.templates.length > 0 && (
        <div className="pom-field">
          <span>Templates</span>
          <div className="pom-chips">
            {prefs.templates.map((template) => (
              <span key={template.id} className="pom-template">
                <button type="button" onClick={() => { setKind(template.kind); setConfig(template.config); setName(template.name); }}>{template.name}</button>
                <button type="button" aria-label={`Delete template ${template.name}`} onClick={() => setPrefs((current) => ({ ...current, templates: current.templates.filter((item) => item.id !== template.id) }))}><X size={11} /></button>
              </span>
            ))}
          </div>
        </div>
      )}
      <label className="pom-check">
        <input type="checkbox" checked={prefs.autoStart} onChange={(event) => setPrefs({ autoStart: event.target.checked })} />
        <span><strong>Start the next phase automatically</strong><small>Off: wait for you to start each break and focus round.</small></span>
      </label>
      <label className="pom-check">
        <input type="checkbox" checked={prefs.cinematicOnStart} onChange={(event) => setPrefs({ cinematicOnStart: event.target.checked })} />
        <span><strong>Cinematic view when the session starts</strong><small>Hides the interface and lets the camera drift round the village. Toggle it any time with V.</small></span>
      </label>
      <label className="pom-check">
        <input type="checkbox" checked={prefs.notifications} disabled={typeof Notification === "undefined"} onChange={async (event) => {
          const on = event.target.checked;
          if (on && typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
          setPrefs({ notifications: on && typeof Notification !== "undefined" && Notification.permission === "granted" });
        }} />
        <span><strong>Desktop notifications</strong><small>Tell me when a phase changes while this tab is in the background.</small></span>
      </label>
      <div className="pom-summary">
        <span>{clean.rounds} × {clean.focusMin}m focus · {formatDuration(total)} in total</span>
        <span><Bot size={12} />{agentCount > 0 ? `${agentCount} agent${agentCount === 1 ? "" : "s"} in ${realmName} will be recorded with this session` : `No agents at work in ${realmName} right now`}</span>
      </div>
      <div className="pom-actions">
        <button type="button" className="pom-secondary" onClick={saveTemplate}><Plus size={14} />Save as template</button>
        <button type="submit" className="pom-primary"><Play size={15} />Start session</button>
      </div>
    </form>
  );
}

export function TimerTab(props: TimerTabProps) {
  const { run, now } = props;
  if (!run || run.finished) {
    return <SetupForm prefs={props.prefs} setPrefs={props.setPrefs} realmName={props.realmName} agentCount={props.agentCount} onStart={props.onStart} />;
  }
  const step = currentStep(run);
  const remaining = remainingMs(run, now);
  const running = isRunning(run);
  const plan = buildPlan(run.config);
  return (
    <div className="pom-run">
      <div className={`pom-clock ${step.phase}`}>
        <ProgressRing fraction={1 - remaining / step.durationMs} size={220} stroke={10} phase={step.phase} />
        <div className="pom-clock-face">
          <small>{run.waiting ? `${PHASE_LABEL[step.phase]} ready` : running ? PHASE_LABEL[step.phase] : `${PHASE_LABEL[step.phase]} paused`}</small>
          <strong>{formatClock(remaining)}</strong>
          <span>Round {step.round} of {run.config.rounds}</span>
        </div>
      </div>
      <div className="pom-run-info">
        <h3>{run.name}</h3>
        <p>{KIND_LABEL[run.kind]}{run.goal ? ` · ${run.goal}` : ""}</p>
        <div className="pom-actions">
          {running
            ? <button className="pom-primary" onClick={props.onPause}><Pause size={15} />Pause</button>
            : <button className="pom-primary" onClick={props.onResume}><Play size={15} />{run.waiting ? `Start ${PHASE_LABEL[step.phase].toLowerCase()}` : "Resume"}</button>}
          <button className="pom-secondary" onClick={props.onSkip}><SkipForward size={14} />Skip phase</button>
          <button className="pom-danger" onClick={() => { if (window.confirm("End this session? Focus time already completed is saved as an interrupted session.")) props.onAbandon(); }}><Square size={13} />End session</button>
        </div>
        <ol className="pom-plan" aria-label="Session plan">
          {plan.map((item, index) => (
            <li key={index} className={`${item.phase} ${index < run.step ? "done" : index === run.step ? "current" : ""}`} title={`${PHASE_LABEL[item.phase]} · ${formatDuration(item.durationMs)}`}>
              <i />
            </li>
          ))}
        </ol>
        <p className="pom-agents"><Bot size={13} />{run.agents.length > 0 ? `${run.agents.length} agent${run.agents.length === 1 ? "" : "s"} recorded: ${run.agents.slice(0, 4).map((agent) => agent.name).join(", ")}${run.agents.length > 4 ? "…" : ""}` : "No agents recorded yet. Any that start working during the session are added."}</p>
      </div>
    </div>
  );
}

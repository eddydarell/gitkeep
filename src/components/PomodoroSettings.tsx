import { useState } from "react";
import { clampConfig, KIND_LABEL, PRESETS, SESSION_KINDS, type PomodoroConfig, type SessionKind } from "../pomodoro";
import type { PomodoroPrefs } from "../usePomodoro";
import { FIELDS } from "./PomodoroTimer";
import "./Pomodoro.css";

export function PomodoroSettings({ prefs, setPrefs }: { prefs: PomodoroPrefs; setPrefs: (update: Partial<PomodoroPrefs>) => void }) {
  const [draft, setDraft] = useState<PomodoroConfig>(prefs.config);
  const save = (config: PomodoroConfig) => { const clean = clampConfig(config, PRESETS[prefs.kind]); setDraft(clean); setPrefs({ config: clean }); };
  return <>
    <h3>Pomodoro</h3><p className="settings-intro">Set the defaults for your next session and quick start. An active session keeps its current plan.</p>
    <div className="settings-section"><h4>Default session</h4>
      <label className="settings-row"><span><strong>Session type</strong><small>Choosing a type loads its standard durations.</small></span><select value={prefs.kind} onChange={(event) => { const kind = event.target.value as SessionKind; setDraft(PRESETS[kind]); setPrefs({ kind, config: PRESETS[kind] }); }}>{SESSION_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}</select></label>
      <div className="pom-grid">{FIELDS.map((field) => <label key={field.key} className="pom-number"><span>{field.label}</span><div><input type="number" min={field.min} max={field.max} value={Number.isNaN(draft[field.key]) ? "" : draft[field.key]} onChange={(event) => { const value = event.currentTarget.value === "" ? NaN : Number(event.currentTarget.value); const next = { ...draft, [field.key]: value }; setDraft(next); if (Number.isFinite(value) && value >= field.min && value <= field.max) setPrefs({ config: clampConfig(next, PRESETS[prefs.kind]) }); }} onBlur={() => save(draft)} />{field.unit && <small>{field.unit}</small>}</div></label>)}</div>
    </div>
    <div className="settings-section"><h4>Session behavior</h4>
      <label className="settings-row"><span><strong>Start next phase automatically</strong><small>Continue into the next break or focus round without waiting.</small></span><input type="checkbox" checked={prefs.autoStart} onChange={(event) => setPrefs({ autoStart: event.target.checked })} /></label>
      <label className="settings-row"><span><strong>Cinematic view on start</strong><small>Hide the interface and drift around the village during a session.</small></span><input type="checkbox" checked={prefs.cinematicOnStart} onChange={(event) => setPrefs({ cinematicOnStart: event.target.checked })} /></label>
      <label className="settings-row"><span><strong>Desktop notifications</strong><small>Get notified when a phase changes in the background.</small></span><input type="checkbox" checked={prefs.notifications} disabled={typeof Notification === "undefined"} onChange={async (event) => { const on = event.currentTarget.checked; if (on && typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission(); setPrefs({ notifications: on && typeof Notification !== "undefined" && Notification.permission === "granted" }); }} /></label>
    </div>
  </>;
}

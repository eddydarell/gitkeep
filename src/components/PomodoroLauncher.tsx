import { Timer, Music2 } from "lucide-react";
import { PHASE_LABEL, currentStep, formatClock, isRunning, remainingMs, type PomodoroRun } from "../pomodoro";
import "./Pomodoro.css";

export function ProgressRing({ fraction, size = 44, stroke = 4, phase }: { fraction: number; size?: number; stroke?: number; phase?: string }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className={`pom-ring ${phase ?? "idle"}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="pom-ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" />
      <circle className="pom-ring-fill" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - Math.max(0, Math.min(1, fraction)))} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  );
}

interface LauncherProps {
  run: PomodoroRun | null;
  now: number;
  musicOn: boolean;
  onToggleMusic: () => void;
  onOpen: () => void;
}

/** The compact clock above the agents panel: click it to open the Pomodoro panel. */
export function PomodoroLauncher({ run, now, musicOn, onToggleMusic, onOpen }: LauncherProps) {
  const step = run && !run.finished ? currentStep(run) : null;
  const remaining = run && step ? remainingMs(run, now) : 0;
  const fraction = step ? 1 - remaining / step.durationMs : 0;
  const state = !run || !step ? "idle" : run.waiting ? "waiting" : isRunning(run) ? "running" : "paused";
  const title = !run || !step ? "Pomodoro" : `${PHASE_LABEL[step.phase]}${state === "paused" ? " · paused" : state === "waiting" ? " · ready" : ""}`;
  return (
    <div className={`hud-panel pom-launcher ${step ? step.phase : "idle"} ${state}`}>
      <button className="pom-launcher-main" onClick={onOpen} aria-label={run ? `Open Pomodoro timer, ${title}, ${formatClock(remaining)} left` : "Open Pomodoro timer"} title="Pomodoro timer">
        <span className="pom-launcher-ring">
          <ProgressRing fraction={fraction} phase={step?.phase} />
          <Timer size={15} />
        </span>
        <span className="pom-launcher-text">
          <small>{title.toUpperCase()}</small>
          <strong>{run && step ? formatClock(remaining) : "Start focus"}</strong>
          {run && <em>{run.name}</em>}
        </span>
      </button>
      <button className={`pom-launcher-music ${musicOn ? "on" : ""}`} onClick={onToggleMusic} aria-pressed={musicOn} aria-label="Pomodoro music" title={musicOn ? "Pomodoro music on" : "Pomodoro music off"}>
        <Music2 size={14} />
      </button>
    </div>
  );
}

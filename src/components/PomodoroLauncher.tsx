import { Timer, Music2 } from "lucide-react";
import { PHASE_LABEL, currentStep, cycleStates, formatClock, isRunning, remainingMs, type PomodoroRun } from "../pomodoro";
import "./Pomodoro.css";

function arcPath(cx: number, cy: number, radius: number, start: number, end: number) {
  const x1 = cx + radius * Math.cos(start);
  const y1 = cy + radius * Math.sin(start);
  const x2 = cx + radius * Math.cos(end);
  const y2 = cy + radius * Math.sin(end);
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${end - start > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

export function ProgressRing({ fraction, size = 44, stroke = 4, phase, cycles, currentCycle }: {
  fraction: number; size?: number; stroke?: number; phase?: string; cycles?: number; currentCycle?: number;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const cycleRing = cycles && currentCycle ? cycleStates(cycles, currentCycle) : [];
  const innerStroke = Math.max(1.8, stroke * 0.5);
  const innerRadius = radius - stroke / 2 - Math.max(2, size * 0.035) - innerStroke / 2;
  const step = cycleRing.length ? (Math.PI * 2) / cycleRing.length : 0;
  const gapAngle = Math.min(0.16, step * 0.25);
  return (
    <svg className={`pom-ring ${phase ?? "idle"}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="pom-ring-track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" />
      <circle className="pom-ring-fill" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - Math.max(0, Math.min(1, fraction)))} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      {cycleRing.length > 0 && (
        <g className="pom-cycle-ring">
          {cycleRing.map((state, index) => (
            <path key={index} className={`pom-cycle-segment ${state}`} d={arcPath(size / 2, size / 2, innerRadius, -Math.PI / 2 + index * step + gapAngle / 2, -Math.PI / 2 + (index + 1) * step - gapAngle / 2)}
              strokeWidth={innerStroke} fill="none" strokeLinecap="round" />
          ))}
        </g>
      )}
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

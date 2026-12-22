import { BarChart3, CalendarDays, History, Music2, Timer, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { MusicLibrary } from "../pomodoroApi";
import type { usePomodoro } from "../usePomodoro";
import { AudioTab, CalendarTab, HistoryTab, ReportsTab } from "./PomodoroTabs";
import type { SpotifyHook } from "../useSpotify";
import { TimerTab } from "./PomodoroTimer";
import "./Pomodoro.css";

export type PomodoroTabId = "timer" | "calendar" | "history" | "reports" | "audio";
const TABS: Array<{ id: PomodoroTabId; label: string; icon: typeof Timer }> = [
  { id: "timer", label: "Timer", icon: Timer },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "history", label: "History", icon: History },
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "audio", label: "Audio", icon: Music2 },
];

interface PomodoroPanelProps {
  pomodoro: ReturnType<typeof usePomodoro>;
  realmName: string;
  villageMusicOn: boolean;
  soundEnabled: boolean;
  onToggleVillageMusic: () => void;
  music: { library: MusicLibrary | null; current: string | null; error: string; reload: () => Promise<unknown>; next: () => void };
  spotify: SpotifyHook;
  onOpenSpotify: () => void;
  onClose: () => void;
  initialTab?: PomodoroTabId;
  /** Starts a session; defaults to the hook's own start. */
  onStart?: ReturnType<typeof usePomodoro>["start"];
}

export function PomodoroPanel({ pomodoro, realmName, villageMusicOn, soundEnabled, onToggleVillageMusic, music, spotify, onOpenSpotify, onClose, onStart, initialTab = "timer" }: PomodoroPanelProps) {
  const [tab, setTab] = useState<PomodoroTabId>(initialTab);
  const { run, sessions } = pomodoro;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const actions = { onRename: pomodoro.rename, onDelete: (id: string) => void pomodoro.remove(id) };
  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="pom-modal" role="dialog" aria-modal="true" aria-labelledby="pom-heading">
        <header className="pom-header">
          <div className="quest-emblem"><Timer size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">THE TIMEKEEPER'S HOURGLASS</span><h2 id="pom-heading">Pomodoro</h2></div>
          <button className="icon-button" aria-label="Close Pomodoro" onClick={onClose}><X size={18} /></button>
        </header>
        <nav className="pom-tabs" role="tablist" aria-label="Pomodoro sections">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}><Icon size={14} />{label}{id === "timer" && run ? <i className="pom-live" /> : null}</button>
          ))}
        </nav>
        <div className="pom-body" role="tabpanel">
          {tab === "timer" && (
            <TimerTab run={run} now={pomodoro.now} prefs={pomodoro.prefs} setPrefs={pomodoro.setPrefs} realmName={realmName} agentCount={pomodoro.agentsNow.length}
              onStart={onStart ?? pomodoro.start} onPause={pomodoro.pause} onResume={pomodoro.resume} onSkip={pomodoro.skip} onAbandon={pomodoro.abandon} />
          )}
          {tab === "calendar" && <CalendarTab sessions={sessions} {...actions} />}
          {tab === "history" && <HistoryTab sessions={sessions} {...actions} />}
          {tab === "reports" && <ReportsTab sessions={sessions} />}
          {tab === "audio" && (
            <AudioTab prefs={pomodoro.prefs} setPrefs={pomodoro.setPrefs} villageMusicOn={villageMusicOn} soundEnabled={soundEnabled} onToggleVillageMusic={onToggleVillageMusic}
              library={music.library} current={music.current} error={music.error} onReload={music.reload} onNext={music.next} spotify={spotify} onOpenSpotify={onOpenSpotify} runActive={Boolean(run && !run.finished)} />
          )}
        </div>
      </section>
    </div>
  );
}

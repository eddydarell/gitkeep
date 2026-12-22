import { useEffect, useRef, useState, type ReactNode } from "react";
import { Boxes, Plug, Settings2, Timer, Volume2, X } from "lucide-react";
import "./SettingsWindow.css";

export type SettingsTab = "general" | "village" | "pomodoro" | "audio" | "integrations";
const TABS = [
  { id: "general", label: "General", detail: "App & diagnostics", icon: Settings2 },
  { id: "village", label: "Village", detail: "World & characters", icon: Boxes },
  { id: "pomodoro", label: "Pomodoro", detail: "Focus & breaks", icon: Timer },
  { id: "audio", label: "Audio", detail: "Music & sound", icon: Volume2 },
  { id: "integrations", label: "Integrations", detail: "Services & agents", icon: Plug },
] as const;

export function SettingsWindow({ sections, onClose, initialTab = "general" }: { sections: Record<SettingsTab, ReactNode>; onClose: () => void; initialTab?: SettingsTab }) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const tabs = useRef<HTMLButtonElement[]>([]);
  const dialog = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    tabs.current[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary, [tabindex="0"]')].filter((node) => node.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus(); };
  }, []);
  return <div className="modal-backdrop settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="settings-window" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header className="settings-header">
        <div className="setup-emblem"><Settings2 size={19} /></div>
        <div><span className="eyebrow">THE VILLAGE HANDBOOK</span><h2 id="settings-title">Settings</h2><p>Make this little world your own.</p></div>
        <button className="icon-button" aria-label="Close settings" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="settings-layout">
        <nav className="settings-tabs" role="tablist" aria-label="Settings sections" onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const index = TABS.findIndex((item) => item.id === tab);
          const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
          setTab(TABS[next].id); tabs.current[next]?.focus();
        }}>
          {TABS.map(({ id, label, detail, icon: Icon }, index) => <button ref={(node) => { if (node) tabs.current[index] = node; }} key={id} id={`settings-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls={`settings-panel-${id}`} tabIndex={tab === id ? 0 : -1} className={tab === id ? "on" : ""} onClick={() => setTab(id)}><Icon size={16} /><span><strong>{label}</strong><small>{detail}</small></span></button>)}
        </nav>
        <div className="settings-content" role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>{sections[tab]}</div>
      </div>
      <footer className="settings-footer"><span>YOUR SETTINGS · SAVED AS YOU GO</span><button className="text-button" onClick={onClose}>Done</button></footer>
    </section>
  </div>;
}

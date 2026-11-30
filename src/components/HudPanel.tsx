import type { ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";

interface HudPanelProps {
  title: string;
  eyebrow?: string;
  side: "left" | "right" | "bottom";
  collapsed: boolean;
  onToggle: () => void;
  icon: ReactNode;
  badge?: ReactNode;
  className?: string;
  children: ReactNode;
  actions?: ReactNode;
}

/** A floating glass panel that collapses to a small tab so the village stays in view. */
export function HudPanel({ title, eyebrow, side, collapsed, onToggle, icon, badge, className = "", children, actions }: HudPanelProps) {
  if (collapsed) {
    return (
      <button className={`hud-tab hud-tab-${side} ${className}`} onClick={onToggle} aria-label={`Show ${title}`} title={`Show ${title}`}>
        {icon}
        <span>{title}</span>
        {badge !== undefined && badge !== null && <em>{badge}</em>}
        {side === "left" ? <ChevronRight size={14} /> : side === "right" ? <ChevronLeft size={14} /> : <ChevronUp size={14} />}
      </button>
    );
  }
  return (
    <section className={`hud-panel hud-panel-${side} ${className}`} aria-label={title}>
      <header className="hud-panel-head">
        <span className="hud-panel-icon">{icon}</span>
        <div className="hud-panel-title">
          {eyebrow && <span className="micro-label">{eyebrow}</span>}
          <h2>{title}</h2>
        </div>
        {badge !== undefined && badge !== null && <em className="hud-badge">{badge}</em>}
        {actions}
        <button className="hud-collapse" onClick={onToggle} aria-label={`Hide ${title}`} title={`Hide ${title}`}>
          {side === "left" ? <ChevronLeft size={15} /> : side === "right" ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
      </header>
      <div className="hud-panel-body">{children}</div>
    </section>
  );
}

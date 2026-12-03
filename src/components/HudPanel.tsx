import type { ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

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
  center?: ReactNode;
}

/** A floating glass panel that folds vertically down to its header so the village stays in view. */
export function HudPanel({ title, eyebrow, side, collapsed, onToggle, icon, badge, className = "", children, actions, center }: HudPanelProps) {
  // Panels hang from the top on the sides and sit on the bottom edge below, so they fold towards their anchor.
  const foldsUp = side !== "bottom";
  const Chevron = collapsed === foldsUp ? ChevronDown : ChevronUp;
  return (
    <section className={`hud-panel hud-panel-${side} ${collapsed ? "collapsed" : ""} ${className}`} aria-label={title}>
      <header className="hud-panel-head">
        <span className="hud-panel-icon">{icon}</span>
        <div className="hud-panel-title">
          {eyebrow && <span className="micro-label">{eyebrow}</span>}
          <h2>{title}</h2>
        </div>
        {center && <div className="hud-panel-center">{center}</div>}
        {badge !== undefined && badge !== null && <em className="hud-badge">{badge}</em>}
        {actions}
        <button className="hud-collapse" onClick={onToggle} aria-expanded={!collapsed} aria-label={`${collapsed ? "Expand" : "Collapse"} ${title}`} title={`${collapsed ? "Expand" : "Collapse"} ${title}`}>
          <Chevron size={15} />
        </button>
      </header>
      <div className="hud-panel-fold" aria-hidden={collapsed}>
        <div className="hud-panel-body">{children}</div>
      </div>
    </section>
  );
}

import { Award, Crown, Lock, Medal, Trophy, X } from "lucide-react";
import { useMemo, useRef } from "react";
import { MAX_LEVEL, upcomingUnlocks, unlocksUpTo, xpForLevel, type LevelInfo } from "../progression";
import type { StatsPayload } from "../stats";
import { TIERS, type TrophyStatus, type TrophyTier } from "../trophies";
import type { Celebration } from "../stats";
import "./TrophyPanel.css";
import { useModalFocus } from "../useModalFocus";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export function formatTrophyValue(value: number, unit?: TrophyStatus["unit"]) {
  if (unit === "usd") return `$${value >= 100 ? Math.round(value) : value.toFixed(2)}`;
  return value >= 10_000 ? compact.format(value) : String(Math.round(value));
}

export function TierBadge({ tier }: { tier: TrophyTier | null }) {
  const Icon = tier === "platinum" ? Crown : tier === "gold" ? Trophy : tier ? Medal : Lock;
  return <span className={`tier-badge tier-${tier ?? "none"}`} title={tier ?? "Not yet earned"}><Icon size={13} /></span>;
}

interface TrophyPanelProps {
  stats: StatsPayload | null;
  realmId: string;
  realmName: string;
  onClose: () => void;
}

export function TrophyPanel({ stats, realmId, realmName, onClose }: TrophyPanelProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const realm = stats?.realms[realmId];
  const info: LevelInfo = realm ?? { level: 1, xpInto: 0, xpNeeded: xpForLevel(2), progress: 0, maxed: false };
  const groups = useMemo(() => {
    const map = new Map<string, TrophyStatus[]>();
    (stats?.trophies ?? []).forEach((item) => map.set(item.category, [...(map.get(item.category) ?? []), item]));
    return [...map.entries()];
  }, [stats?.trophies]);
  const earned = (stats?.trophies ?? []).filter((item) => item.tier).length;
  const upcoming = upcomingUnlocks(info.level, 5);
  const unlocked = unlocksUpTo(info.level);
  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="trophy-modal" role="dialog" aria-modal="true" aria-labelledby="trophy-heading">
        <header className="trophy-header">
          <div className="quest-emblem"><Trophy size={20} /></div>
          <div className="quest-header-title"><span className="eyebrow">THE KEEP’S ACHIEVEMENTS</span><h2 id="trophy-heading">Trophies</h2><small>{earned} of {stats?.trophies.length ?? 0} trophies earned</small></div>
          <button className="icon-button" aria-label="Close Trophies" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="trophy-body">
          <section className="realm-progress" aria-label="Realm progression">
            <div className="realm-level"><span className="level-chip big">Lv {info.level}</span><div><strong>{realmName}</strong><small>{info.maxed ? "Maximum level reached" : `${Math.round(info.xpInto)} / ${info.xpNeeded} XP to level ${Math.min(MAX_LEVEL, info.level + 1)}`}</small></div></div>
            <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(info.progress * 100)}><span style={{ width: `${info.progress * 100}%` }} /></div>
            <div className="unlock-columns">
              <div><h4>Next unlocks</h4>{upcoming.length ? <ul>{upcoming.map((unlock) => <li key={unlock.id}><span className="level-chip">Lv {unlock.level}</span>{unlock.label}</li>)}</ul> : <p className="muted">Everything is unlocked.</p>}</div>
              <div><h4>Unlocked ({unlocked.length})</h4>{unlocked.length ? <ul>{unlocked.slice(-5).reverse().map((unlock) => <li key={unlock.id}><span className="level-chip">Lv {unlock.level}</span>{unlock.label}</li>)}</ul> : <p className="muted">Complete sessions and commit to level up.</p>}</div>
            </div>
          </section>
          {!stats && <p className="muted">Stats are not available yet.</p>}
          {groups.map(([category, items]) => (
            <section key={category} className="trophy-group">
              <h3>{category}</h3>
              <div className="trophy-grid">
                {items.map((item) => (
                  <article key={item.id} className={`trophy-card ${item.tier ? `earned tier-${item.tier}` : "locked"}`}>
                    <TierBadge tier={item.tier} />
                    <div className="trophy-text">
                      <strong>{item.name}</strong>
                      <small>{item.description}</small>
                      <div className="progress-track small"><span style={{ width: `${item.progress * 100}%` }} /></div>
                      <small className="trophy-count">{formatTrophyValue(item.value, item.unit)}{item.next !== null ? ` / ${formatTrophyValue(item.next, item.unit)} for ${item.nextTier}` : " · platinum"}</small>
                    </div>
                    <div className="tier-dots" aria-hidden>{TIERS.map((tier) => <i key={tier} className={`dot tier-${tier} ${item.tier && TIERS.indexOf(item.tier) >= TIERS.indexOf(tier) ? "on" : ""}`} />)}</div>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      </section>
    </div>
  );
}

export function CelebrationToasts({ items, onDismiss }: { items: Celebration[]; onDismiss: (id: number) => void }) {
  if (!items.length) return null;
  return (
    <div className="celebration-stack" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`celebration ${item.kind} ${item.tier ? `tier-${item.tier}` : ""}`} role="status">
          {item.kind === "trophy" ? <Award size={18} /> : <Crown size={18} />}
          <div><strong>{item.title}</strong><small>{item.detail}</small></div>
          <button onClick={() => onDismiss(item.id)} aria-label="Dismiss"><X size={13} /></button>
          <span className="confetti" aria-hidden>{Array.from({ length: 10 }, (_, index) => <i key={index} style={{ ["--i" as string]: index }} />)}</span>
        </div>
      ))}
    </div>
  );
}

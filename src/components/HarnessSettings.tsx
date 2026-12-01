import { useEffect, useState } from "react";
import type { HarnessInfo } from "../types.js";
import { HARNESS_COLORS } from "../harness.js";

interface Props {
  /** Harnesses from the snapshot; the component also loads them itself when omitted. */
  harnesses?: HarnessInfo[];
  onChange?: (harnesses: HarnessInfo[]) => void;
}

export function HarnessSettings({ harnesses: provided, onChange }: Props) {
  const [loaded, setLoaded] = useState<HarnessInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = loaded ?? provided ?? null;

  useEffect(() => {
    if (provided) return;
    let cancelled = false;
    fetch("/api/harnesses")
      .then((response) => response.json() as Promise<{ harnesses: HarnessInfo[] }>)
      .then((data) => { if (!cancelled) setLoaded(data.harnesses); })
      .catch(() => { if (!cancelled) setError("Could not load harnesses"); });
    return () => { cancelled = true; };
  }, [provided]);

  async function toggle(harness: HarnessInfo) {
    setBusy(harness.id);
    setError(null);
    try {
      const response = await fetch(`/api/harnesses/${harness.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
        body: JSON.stringify({ enabled: !harness.enabled }),
      });
      const data = await response.json() as { harnesses?: HarnessInfo[]; error?: string };
      if (!response.ok || !data.harnesses) throw new Error(data.error ?? "Could not update harness");
      setLoaded(data.harnesses);
      onChange?.(data.harnesses);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update harness");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="harness-settings">
      <strong>Coding agents</strong>
      {list === null && !error && <small>Looking for coding agents…</small>}
      {list?.map((harness) => (
        <div className="diagnostic-row" key={harness.id}>
          <div>
            <strong><span aria-hidden style={{ color: HARNESS_COLORS[harness.id] }}>●</span> {harness.label}</strong>
            <small>{harness.detail ?? (harness.found ? "Detected" : "Not detected")}{harness.capabilities.dispatch ? " · can dispatch quests and answer permissions" : " · watch only"}</small>
          </div>
          <label className="harness-toggle">
            <span className={`diagnostic-status ${harness.found ? "ok" : ""}`}>{harness.found ? "DETECTED" : "NOT FOUND"}</span>
            <input
              type="checkbox"
              role="switch"
              aria-label={`Show ${harness.label} agents`}
              checked={harness.enabled}
              disabled={busy === harness.id}
              onChange={() => void toggle(harness)}
            />
          </label>
        </div>
      ))}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

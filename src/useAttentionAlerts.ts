import { useEffect, useRef } from "react";
import type { Agent } from "./types";

export const ATTENTION_REPEAT_MS = 30_000;

/** Whether the agents waiting on the user changed in a way that needs an immediate alert. */
export function hasNewAttention(previous: ReadonlySet<string>, waiting: readonly string[]) {
  return waiting.some((id) => !previous.has(id));
}

function describe(waiting: Agent[]) {
  const first = waiting[0];
  const what = first.permission ? "needs permission" : "has a question for you";
  const name = first.sessionTitle ? `${first.name} (${first.sessionTitle})` : first.name;
  return waiting.length === 1 ? `${name} ${what}` : `${waiting.length} agents are waiting for you`;
}

/**
 * While any agent waits on the user (a permission request or a question), plays `ding` and shows a notification when
 * one first starts waiting, then again every 30 seconds until all are answered.
 */
export function useAttentionAlerts(agents: Agent[], ding: () => void) {
  const known = useRef(new Set<string>());
  const timer = useRef<number | null>(null);
  const latest = useRef({ agents, ding });
  latest.current = { agents, ding };
  const waiting = agents.filter((agent) => agent.state === "attention");
  const key = waiting.map((agent) => agent.id).sort().join("|");

  useEffect(() => {
    const alert = () => {
      const now = latest.current.agents.filter((agent) => agent.state === "attention");
      if (!now.length) return;
      latest.current.ding();
      if (typeof Notification === "undefined") return;
      if (Notification.permission === "default") void Notification.requestPermission();
      if (Notification.permission === "granted") {
        const notice = new Notification("Gitkeep · needs your attention", { body: describe(now), tag: "gitkeep-attention", silent: true });
        notice.onclick = () => window.focus();
      }
    };
    const ids = key ? key.split("|") : [];
    if (hasNewAttention(known.current, ids)) alert();
    known.current = new Set(ids);
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = ids.length ? window.setInterval(alert, ATTENTION_REPEAT_MS) : null;
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
    };
  }, [key]);
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_ANNOUNCEMENTS, DEMO_PRS, demoAnnounceDelay } from "./demoPrs";
import type { Announcement, PrDashboard } from "./prTypes";
import { parsePrEvent } from "./starGirlLogic";

interface Options {
  demo: boolean;
  /** Receives PR news to hand to the star girl. */
  onAnnounce: (list: Announcement[]) => void;
}

/** PR dashboard state for the star girl: live from the bridge (GET + SSE) or scripted for the demo realm. */
export function usePrDashboard({ demo, onAnnounce }: Options) {
  const [live, setLive] = useState<PrDashboard | null>(null);
  const [unseen, setUnseen] = useState(0);
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/prs").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && data && Array.isArray(data.needsAttention)) setLive(data as PrDashboard); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!demo) return;
    let index = 0;
    let timer = window.setTimeout(function tick() {
      announceRef.current([{ ...DEMO_ANNOUNCEMENTS[index % DEMO_ANNOUNCEMENTS.length], id: `demo-${index}` }]);
      setUnseen((count) => count + 1);
      index += 1;
      timer = window.setTimeout(tick, demoAnnounceDelay());
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, [demo]);

  /** Feed every SSE message here; non-PR messages are ignored. */
  const handleEvent = useCallback((message: { type?: string; [key: string]: unknown }) => {
    const event = parsePrEvent(message);
    if (!event) return;
    if (event.kind === "dashboard") setLive(event.dashboard);
    else if (!demo) {
      announceRef.current(event.announcements);
      setUnseen((count) => count + event.announcements.length);
    }
  }, [demo]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/prs/refresh", { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
      const data = response.ok ? await response.json() : null;
      if (data && Array.isArray(data.needsAttention)) setLive(data as PrDashboard);
    } catch { /* the next poll will catch up */ }
  }, []);

  const dashboard = useMemo(() => (demo ? DEMO_PRS : live), [demo, live]);
  const markSeen = useCallback(() => setUnseen(0), []);
  return { dashboard, unseen, markSeen, handleEvent, refresh };
}

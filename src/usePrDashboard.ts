import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_ANNOUNCEMENTS, DEMO_PRS, demoAnnounceDelay } from "./demoPrs";
import type { Announcement, PrDashboard } from "./prTypes";
import { parsePrEvent } from "./starGirlLogic";
import { parseSeenPrs, prSeenKey, prSeenStorageKey, type SeenPrs } from "./prSeen";

interface Options {
  demo: boolean;
  resetVersion: number;
  /** Receives PR news to hand to the star girl. */
  onAnnounce: (list: Announcement[]) => void;
}

/** PR dashboard state for the star girl: live from the bridge (GET + SSE) or scripted for the demo realm. */
export function usePrDashboard({ demo, resetVersion, onAnnounce }: Options) {
  const [live, setLive] = useState<PrDashboard | null>(null);
  const [demoNews, setDemoNews] = useState<Set<string>>(() => new Set());
  const [marks, setMarks] = useState<{ scope: string; values: SeenPrs; ready: boolean }>({ scope: "", values: {}, ready: false });
  const dashboard = useMemo(() => (demo ? DEMO_PRS : live), [demo, live]);
  const scope = prSeenStorageKey(dashboard?.viewer?.login, demo);
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  useEffect(() => {
    if (demo) {
      setLive(null);
      return;
    }
    let cancelled = false;
    fetch("/api/prs").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && data && Array.isArray(data.needsAttention)) setLive(data as PrDashboard); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [demo]);

  useEffect(() => {
    if (!demo) return;
    setDemoNews(new Set());
    let index = 0;
    let timer = window.setTimeout(function tick() {
      const announcement = { ...DEMO_ANNOUNCEMENTS[index % DEMO_ANNOUNCEMENTS.length], id: `demo-${index}` };
      announceRef.current([announcement]);
      setDemoNews((current) => new Set([...current, prSeenKey(announcement.pr)]));
      index += 1;
      timer = window.setTimeout(tick, demoAnnounceDelay());
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, [demo, resetVersion]);

  /** Feed every SSE message here; non-PR messages are ignored. */
  const handleEvent = useCallback((message: { type?: string; [key: string]: unknown }) => {
    if (demo) return;
    const event = parsePrEvent(message);
    if (!event) return;
    if (event.kind === "dashboard") setLive(event.dashboard);
    else if (!demo) {
      announceRef.current(event.announcements);
    }
  }, [demo]);

  const refresh = useCallback(async () => {
    if (demo) return;
    try {
      const response = await fetch("/api/prs/refresh", { method: "POST", headers: { "X-Gitkeep-Request": "1" } });
      const data = response.ok ? await response.json() : null;
      if (data && Array.isArray(data.needsAttention)) setLive(data as PrDashboard);
    } catch { /* the next poll will catch up */ }
  }, [demo]);

  useEffect(() => {
    if (!dashboard) return;
    let cancelled = false;
    let changes = 0;
    setMarks({ scope, values: {}, ready: false });
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: string; marks: SeenPrs }>).detail;
      if (detail?.scope !== scope) return;
      changes++;
      setMarks({ scope, values: detail.marks, ready: true });
    };
    window.addEventListener("gitkeep-pr-seen", sync);
    const started = changes;
    void fetch(`/api/prs/seen?scope=${encodeURIComponent(scope)}`).then((response) => response.ok ? response.json() : null)
      .then((value) => { if (!cancelled && value && changes === started) setMarks({ scope, values: parseSeenPrs(JSON.stringify(value)), ready: true }); })
      .catch(() => undefined);
    return () => { cancelled = true; window.removeEventListener("gitkeep-pr-seen", sync); };
  }, [scope, Boolean(dashboard), resetVersion]);

  const unseen = useMemo(() => {
    if (!dashboard || marks.scope !== scope || !marks.ready) return 0;
    const items = [...dashboard.mine, ...dashboard.reviewRequests, ...(dashboard.mentioned ?? []), ...dashboard.closed];
    return new Set(items.filter((item) => !marks.values[prSeenKey(item)] && (demo ? demoNews.has(prSeenKey(item)) : item.activityRevision !== undefined)).map(prSeenKey)).size;
  }, [dashboard, marks, scope, demo, demoNews]);
  return { dashboard, unseen, handleEvent, refresh };
}

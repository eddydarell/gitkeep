import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { demoBoard } from "./demoSignals";
import { emptyBoard, type Signal, type SignalBoard } from "./signalTypes";

const post = (path: string, body?: unknown) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify(body ?? {}) });

const isBoard = (value: unknown): value is SignalBoard =>
  typeof value === "object" && value !== null && Array.isArray((value as SignalBoard).signals) && Array.isArray((value as SignalBoard).connectors);

/** Work signals from MCP connectors: live from the bridge (GET + SSE) or sample data for the demo village. */
export function useSignals({ demo, resetVersion, onAnnounce }: { demo: boolean; resetVersion: number; onAnnounce?: (text: string) => void }) {
  const [live, setLive] = useState<SignalBoard | null>(null);
  const [sample, setSample] = useState(demoBoard);
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/signals").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && isBoard(data)) setLive(data); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [demo]);

  useEffect(() => {
    if (demo) setSample(demoBoard());
  }, [demo, resetVersion]);

  /** Feed every SSE message here; anything that is not a signals update is ignored. */
  const handleEvent = useCallback((message: { type?: string; payload?: unknown }) => {
    if (message.type === "signals" && isBoard(message.payload)) setLive(message.payload);
    if (!demo && message.type === "signal.announce" && message.payload && typeof message.payload === "object" && "text" in message.payload && typeof message.payload.text === "string") announceRef.current?.(message.payload.text);
  }, [demo]);

  const send = useCallback(async (path: string, body?: unknown) => {
    try {
      const response = await post(path, body);
      const data = response.ok ? await response.json() : null;
      if (isBoard(data)) setLive(data);
    } catch { /* the next update will catch up */ }
  }, []);

  const refresh = useCallback(() => (demo ? Promise.resolve() : send("/api/signals/refresh")), [demo, send]);

  const dismiss = useCallback(async (key: string) => {
    if (demo) {
      setSample((board) => ({ ...board, signals: board.signals.filter((signal) => signal.key !== key), dismissed: board.dismissed + 1 }));
      return;
    }
    await send("/api/signals/dismiss", { key });
  }, [demo, send]);

  const markSeen = useCallback(async (signal: Signal, marked: boolean) => {
    if (demo) {
      setSample((board) => ({ ...board, signals: board.signals.map((entry) => entry.key === signal.key && entry.revision === signal.revision ? { ...entry, seen: marked, seenAt: marked ? new Date().toISOString() : null } : entry) }));
      return;
    }
    const response = await post("/api/signals/seen", { key: signal.key, revision: signal.revision, marked, sourceRevision: signal.watch?.sourceRevision });
    if (!response.ok) throw new Error("Could not save seen status");
    const data = await response.json();
    if (!isBoard(data)) throw new Error("Could not save seen status");
    setLive(data);
  }, [demo]);

  const setProjects = useCallback(async (id: string, projects: string[] | null) => {
    if (demo) {
      setSample((board) => ({ ...board, connectors: board.connectors.map((connector) => connector.id === id ? { ...connector, selectedProjects: projects } : connector) }));
      return;
    }
    const response = await post(`/api/connectors/${encodeURIComponent(id)}/projects`, { projects });
    if (!response.ok) throw new Error("Could not save project scope");
    const data = await response.json();
    if (!isBoard(data)) throw new Error("Could not save project scope");
    setLive(data);
  }, [demo]);

  const setEnabled = useCallback(async (id: string, enabled: boolean) => {
    if (demo) {
      setSample((board) => ({ ...board, connectors: board.connectors.map((connector) => (connector.id === id ? { ...connector, enabled, state: enabled ? "connected" : "disabled" } : connector)) }));
      return;
    }
    await send(`/api/connectors/${encodeURIComponent(id)}`, { enabled });
  }, [demo, send]);

  // Settings always manages real connections, even while the demo realm is selected.
  const setLiveConnector = useCallback(async (id: string, enabled: boolean) => {
    const response = await post(`/api/connectors/${encodeURIComponent(id)}`, { enabled });
    if (!response.ok) throw new Error("Could not update connector");
    const data = await response.json();
    if (!isBoard(data)) throw new Error("Could not update connector");
    setLive(data);
  }, []);
  const setLiveProjects = useCallback(async (id: string, projects: string[] | null) => {
    const response = await post(`/api/connectors/${encodeURIComponent(id)}/projects`, { projects });
    if (!response.ok) throw new Error("Could not save project scope");
    const data = await response.json();
    if (!isBoard(data)) throw new Error("Could not save project scope");
    setLive(data);
  }, []);

  const board = useMemo(() => {
    if (!demo) return live ?? emptyBoard();
    const filters = new Map(sample.connectors.map((connector) => [connector.id, connector.selectedProjects]));
    return { ...sample, signals: sample.signals.filter((signal) => !filters.get(signal.connectorId) || !signal.scope || filters.get(signal.connectorId)!.includes(signal.scope)) };
  }, [demo, sample, live]);
  return { board, liveBoard: live, handleEvent, refresh, dismiss, markSeen, setEnabled, setProjects, setLiveConnector, setLiveProjects };
}

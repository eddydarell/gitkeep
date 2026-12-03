import { useCallback, useEffect, useMemo, useState } from "react";
import { demoBoard } from "./demoSignals";
import { emptyBoard, type SignalBoard } from "./signalTypes";

const post = (path: string, body?: unknown) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" }, body: JSON.stringify(body ?? {}) });

const isBoard = (value: unknown): value is SignalBoard =>
  typeof value === "object" && value !== null && Array.isArray((value as SignalBoard).signals) && Array.isArray((value as SignalBoard).connectors);

/** Work signals from MCP connectors: live from the bridge (GET + SSE) or sample data for the demo village. */
export function useSignals({ demo }: { demo: boolean }) {
  const [live, setLive] = useState<SignalBoard | null>(null);
  const [sample, setSample] = useState(demoBoard);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/signals").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && isBoard(data)) setLive(data); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  /** Feed every SSE message here; anything that is not a signals update is ignored. */
  const handleEvent = useCallback((message: { type?: string; payload?: unknown }) => {
    if (message.type === "signals" && isBoard(message.payload)) setLive(message.payload);
  }, []);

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

  const setEnabled = useCallback(async (id: string, enabled: boolean) => {
    if (demo) {
      setSample((board) => ({ ...board, connectors: board.connectors.map((connector) => (connector.id === id ? { ...connector, enabled, state: enabled ? "connected" : "disabled" } : connector)) }));
      return;
    }
    await send(`/api/connectors/${encodeURIComponent(id)}`, { enabled });
  }, [demo, send]);

  const board = useMemo(() => (demo ? sample : live ?? emptyBoard()), [demo, sample, live]);
  return { board, handleEvent, refresh, dismiss, setEnabled };
}

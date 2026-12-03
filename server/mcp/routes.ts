import type { Express } from "express";
import type { ConnectorManager } from "./manager.js";

export function registerSignalRoutes(app: Express, manager: ConnectorManager): void {
  app.get("/api/signals", (_req, res) => {
    res.json(manager.board());
  });
  app.post("/api/signals/refresh", async (_req, res) => {
    res.json(await manager.refresh());
  });
  app.post("/api/signals/dismiss", async (req, res) => {
    const key = req.body?.key;
    if (typeof key !== "string" || key.length > 300) return res.status(400).json({ error: "Invalid signal" });
    if (!(await manager.dismiss(key))) return res.status(404).json({ error: "Signal not found" });
    res.json(manager.board());
  });
  // Turning a connector on or off is the only change the interface can make. Servers and commands come from mcp.json alone.
  app.post("/api/connectors/:id", async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
    if (!(await manager.setEnabled(req.params.id, req.body.enabled))) return res.status(404).json({ error: "Connector not found" });
    res.json(manager.board());
  });
}

/** SSE: type 'signals' carries a SignalBoard. */
export function onSignalEvents(manager: ConnectorManager, broadcast: (type: string, payload: unknown) => void): () => void {
  const onBoard = (board: unknown) => broadcast("signals", board);
  manager.on("board", onBoard);
  return () => manager.off("board", onBoard);
}

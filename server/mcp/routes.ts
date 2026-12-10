import type { Express } from "express";
import { WorkSeenConflict, type ConnectorManager } from "./manager.js";

export function registerSignalRoutes(app: Express, manager: ConnectorManager): void {
  app.get("/api/signals", (_req, res) => {
    res.json(manager.board());
  });
  app.post("/api/signals/refresh", async (_req, res) => {
    res.json(await manager.refresh());
  });
  app.post("/api/signals/seen", async (req, res) => {
    const { key, revision, marked, sourceRevision } = req.body ?? {};
    if (typeof key !== "string" || !key || key.length > 300 || typeof revision !== "string" || revision.length > 500 || typeof marked !== "boolean" || (sourceRevision !== undefined && (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1))) return res.status(400).json({ error: "Invalid seen mark" });
    try {
      if (!(await manager.markSeen(key, revision, marked, sourceRevision))) return res.status(404).json({ error: "Signal not found" });
      res.json(manager.board());
    } catch (error) {
      if (error instanceof WorkSeenConflict) return res.status(409).json({ error: "New ticket updates arrived; refresh before marking seen" });
      res.status(500).json({ error: "Could not save seen status" });
    }
  });
  app.post("/api/signals/dismiss", async (req, res) => {
    const key = req.body?.key;
    if (typeof key !== "string" || key.length > 300) return res.status(400).json({ error: "Invalid signal" });
    if (!(await manager.dismiss(key))) return res.status(404).json({ error: "Signal not found" });
    res.json(manager.board());
  });
  app.post("/api/connectors/:id/projects", async (req, res) => {
    const projects = req.body?.projects;
    if (projects !== null && (!Array.isArray(projects) || !projects.length || projects.length > 100 || projects.some((value: unknown) => typeof value !== "string" || !value.trim() || value.length > 200))) return res.status(400).json({ error: "Choose accessible projects or all projects" });
    try {
      if (!(await manager.setProjects(req.params.id, projects))) return res.status(400).json({ error: "Selected projects are unavailable" });
      res.json(manager.board());
    } catch { res.status(500).json({ error: "Could not save project scope" }); }
  });
  // Servers and commands come from mcp.json alone.
  app.post("/api/connectors/:id", async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be a boolean" });
    if (!(await manager.setEnabled(req.params.id, req.body.enabled))) return res.status(404).json({ error: "Connector not found" });
    res.json(manager.board());
  });
}

/** SSE: type 'signals' carries a SignalBoard. */
export function onSignalEvents(manager: ConnectorManager, broadcast: (type: string, payload: unknown) => void): () => void {
  const onBoard = (board: unknown) => broadcast("signals", board);
  const onAnnounce = (text: string) => broadcast("signal.announce", { text });
  manager.on("board", onBoard);
  manager.on("announce", onAnnounce);
  return () => { manager.off("board", onBoard); manager.off("announce", onAnnounce); };
}

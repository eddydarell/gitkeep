import type { Express } from "express";
import type { Announcement, PrDashboard } from "./model.js";
import type { PrPoller } from "./poller.js";

export interface PrRefreshable {
  latest: PrDashboard | null;
  refresh(): Promise<PrDashboard>;
}

export function registerPrRoutes(app: Express, poller: PrRefreshable): void {
  app.get("/api/prs", (_req, res) => {
    res.json(poller.latest ?? null);
  });
  app.post("/api/prs/refresh", async (_req, res) => {
    res.json(await poller.refresh());
  });
}

/** SSE payloads: type 'prs' carries a PrDashboard, 'pr.announce' carries { announcements }. */
export function onPrEvents(poller: PrPoller, broadcast: (type: string, payload: unknown) => void): () => void {
  const onDashboard = (d: PrDashboard) => broadcast("prs", d);
  const onAnnounce = (announcements: Announcement[]) => broadcast("pr.announce", { announcements });
  poller.on("dashboard", onDashboard);
  poller.on("announce", onAnnounce);
  return () => {
    poller.off("dashboard", onDashboard);
    poller.off("announce", onAnnounce);
  };
}

import type { Express } from "express";
import type { Announcement, PrDashboard } from "./model.js";
import type { PrPoller } from "./poller.js";
import { fetchPrDetail } from "./detail.js";
import { GithubError } from "./client.js";
import { resolveToken } from "./token.js";

export interface PrRefreshable {
  latest: PrDashboard | null;
  refresh(): Promise<PrDashboard>;
}

export function registerPrRoutes(app: Express, poller: PrRefreshable): void {
  app.get("/api/prs", (_req, res) => {
    res.json(poller.latest ?? null);
  });
  app.get("/api/prs/detail", async (req, res) => {
    const repo = String(req.query.repo ?? "");
    const number = Number(req.query.number);
    if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo) || !Number.isInteger(number) || number < 1) return res.status(400).json({ error: "Give a repo as owner/name and a pull request number" });
    const token = await resolveToken();
    if ("error" in token) return res.status(401).json({ error: token.message });
    try {
      res.json({ detail: await fetchPrDetail(token.token, repo, number) });
    } catch (error) {
      res.status(error instanceof GithubError && error.code === "rate-limited" ? 429 : 502).json({ error: error instanceof Error ? error.message : "Could not load the pull request" });
    }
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

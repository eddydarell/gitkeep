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

export interface PrSeenStore {
  read(scope: string): Promise<Record<string, string>>;
  update(scope: string, changes: Record<string, string | null>, onlyMissing?: boolean, expectedRevision?: number): Promise<Record<string, string>>;
}

export class PrSeenConflict extends Error {}

const validSeenScope = (value: unknown): value is string => typeof value === "string" && /^gitkeep:pr-seen:(demo|github:[a-z0-9._\[\]-]{1,100})$/.test(value);
const validSeenKey = (value: string) => /^[\w.-]{1,100}\/[\w.-]{1,100}#[1-9]\d{0,14}$/.test(value);

export function registerPrRoutes(app: Express, poller: PrRefreshable, seen?: PrSeenStore, onSeen?: (scope: string, marks: Record<string, string>) => void): void {
  app.get("/api/prs", (_req, res) => {
    res.json(poller.latest ?? null);
  });
  if (seen) {
    app.get("/api/prs/seen", async (req, res) => {
      const scope = req.query.scope;
      if (!validSeenScope(scope)) return res.status(400).json({ error: "Invalid account" });
      res.json(await seen.read(scope));
    });
    app.post("/api/prs/seen", async (req, res) => {
      const { scope, key, marked, revision } = req.body ?? {};
      if (!validSeenScope(scope) || typeof key !== "string" || !validSeenKey(key) || typeof marked !== "boolean" || (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0))) return res.status(400).json({ error: "Invalid seen mark" });
      try {
        const marks = await seen.update(scope, { [key]: marked ? new Date().toISOString() : null }, false, revision);
        onSeen?.(scope, marks);
        res.json(marks);
      } catch (error) {
        if (error instanceof PrSeenConflict) return res.status(409).json({ error: "New updates arrived; refresh before marking seen" });
        return res.status(500).json({ error: "Could not save seen status" });
      }
    });
    app.post("/api/prs/seen/import", async (req, res) => {
      const { scope, marks } = req.body ?? {};
      if (!validSeenScope(scope) || !marks || typeof marks !== "object" || Array.isArray(marks)) return res.status(400).json({ error: "Invalid seen marks" });
      const entries = Object.entries(marks);
      if (entries.length > 2000 || entries.some(([key, value]) => !validSeenKey(key) || typeof value !== "string" || !Number.isFinite(Date.parse(value)))) return res.status(400).json({ error: "Invalid seen marks" });
      const result = await seen.update(scope, Object.fromEntries(entries) as Record<string, string>, true);
      onSeen?.(scope, result);
      res.json(result);
    });
  }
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

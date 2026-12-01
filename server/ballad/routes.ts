import type { Express } from "express";
import type { Agent, ChronicleEntry, RepoFacts } from "../../src/types.js";
import { buildBalladInput } from "./input.js";
import { listModels } from "./ollama.js";
import { BalladService } from "./service.js";

export interface BalladRouteDeps {
  getEntries(): ChronicleEntry[] | Promise<ChronicleEntry[]>;
  getAgents(realmId: string): Agent[] | Promise<Agent[]>;
  getFacts(realmId: string): RepoFacts | null | undefined | Promise<RepoFacts | null | undefined>;
  getCommitSubjects(realmId: string, sinceTs: number): string[] | Promise<string[]>;
  getSelectedModel(): string | undefined | Promise<string | undefined>;
  getLastPerformance(realmId: string): number | undefined | Promise<number | undefined>;
  setLastPerformance(realmId: string, ts: number): void | Promise<void>;
  getRealmName?(realmId: string): string | undefined | Promise<string | undefined>;
  service?: BalladService;
}

const DAY = 24 * 60 * 60 * 1000;

export function registerBalladRoutes(app: Express, deps: BalladRouteDeps) {
  const service = deps.service ?? new BalladService();

  const request = async (realmId: string) => {
    const now = Date.now();
    const last = await deps.getLastPerformance(realmId);
    const since = last && last > 0 ? last : now - DAY;
    const [entries, agents, facts, commits, model, realm] = await Promise.all([
      deps.getEntries(), deps.getAgents(realmId), deps.getFacts(realmId), deps.getCommitSubjects(realmId, since), deps.getSelectedModel(), deps.getRealmName?.(realmId),
    ]);
    const relevant = entries.filter((entry) => entry.villageId === realmId);
    const input = buildBalladInput(relevant, agents, facts, since, { realm: realm ?? undefined, commitSubjects: commits, now });
    return { realmId, input, model: model || undefined };
  };

  app.get("/api/ollama/models", async (_req, res) => {
    const result = await listModels();
    res.json(result.ok ? { available: true, models: result.models } : { available: false, reason: result.reason, models: [] });
  });

  app.get("/api/ballad/:realmId", async (req, res) => {
    try {
      res.json(await service.compose(await request(req.params.realmId)));
    } catch {
      res.status(500).json({ error: "The bard lost his voice." });
    }
  });

  app.post("/api/ballad/:realmId", async (req, res) => {
    try {
      const params = await request(req.params.realmId);
      service.clear(params.realmId);
      res.json(await service.compose(params));
    } catch {
      res.status(500).json({ error: "The bard lost his voice." });
    }
  });

  app.post("/api/ballad/:realmId/performed", async (req, res) => {
    const realmId = req.params.realmId;
    await deps.setLastPerformance(realmId, Date.now());
    service.clear(realmId);
    res.json({ ok: true });
  });
}

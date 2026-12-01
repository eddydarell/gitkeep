import { StatsService, type StatsServiceOptions } from "./service.js";

export { StatsService, type StatsServiceOptions, type StatsSnapshot, type LevelUp } from "./service.js";
export { registerStatsRoutes, onStatsEvents } from "./routes.js";
export type * from "./types.js";

/**
 * Creates and loads the stats service (~/.gitkeep/stats.json).
 *
 * Wiring in server/index.ts:
 *   const stats = await createStatsService({ realmForCwd: (cwd) => villageForPath(cwd)?.id });
 *   registerStatsRoutes(app, stats);            // after express.json()
 *   onStatsEvents(stats, broadcast);
 *   harnessRegistry.on("activity", (record) => stats.record({ type: "activity", ...record }));
 *   // per village on registration/startup (non-blocking):
 *   void stats.backfillRealm(village.id, village.path, async () => ({ sessions, tokens, usd }));
 *   // commits seen by the git poller: stats.record({ type: "commit", realmId, sha, ts });
 *   // usage: stats.record({ type: "usage", tokens: allTime.tokens, usd: allTime.usd, total: true });
 *   // concurrency: stats.record({ type: "concurrency", n: working agents });
 *   // on shutdown: await stats.flush();
 */
export async function createStatsService(options: StatsServiceOptions = {}) {
  return new StatsService(options).load();
}

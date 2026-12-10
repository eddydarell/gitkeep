import type { Express } from "express";
import type { EarnedTrophy } from "../../src/trophies.js";
import type { LevelUp, StatsService } from "./service.js";

const SCENE_KINDS = new Set(["raid-repelled", "dragon-slain", "santa", "grave", "frog-prince"]);

export function registerStatsRoutes(app: Pick<Express, "get" | "post">, stats: StatsService) {
  app.get("/api/stats", (_req, res) => {
    res.json(stats.snapshot());
  });
  app.post("/api/stats/scene-event", (req, res) => {
    const body = (req.body ?? {}) as { kind?: unknown; realmId?: unknown };
    if (typeof body.kind !== "string" || !SCENE_KINDS.has(body.kind)) return res.status(400).json({ error: "Unknown scene event" });
    const realmId = typeof body.realmId === "string" && body.realmId.length < 100 && body.realmId !== "demo-village" ? body.realmId : undefined;
    stats.record({ type: "scene", kind: body.kind as "raid-repelled", realmId });
    res.json({ ok: true });
  });
}

/**
 * Forwards stats changes to SSE clients as `{type:"stats", stats}` (throttled), `{type:"trophy.unlocked", trophy, tier}`
 * and `{type:"level.up", realmId, level, unlocks}`. Returns an unsubscribe.
 */
export function onStatsEvents(stats: StatsService, broadcast: (payload: unknown) => void, throttleMs = 400) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const change = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      broadcast({ type: "stats", stats: stats.snapshot() });
    }, throttleMs);
    timer.unref?.();
  };
  const trophy = ({ trophy: item, tier }: EarnedTrophy) => broadcast({ type: "trophy.unlocked", trophy: item, tier });
  const levelUp = (event: LevelUp) => broadcast({ type: "level.up", ...event });
  stats.on("change", change);
  stats.on("trophy", trophy);
  stats.on("levelUp", levelUp);
  return () => {
    stats.off("change", change);
    stats.off("trophy", trophy);
    stats.off("levelUp", levelUp);
    if (timer) clearTimeout(timer);
  };
}

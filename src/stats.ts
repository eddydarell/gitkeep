import type { LevelInfo, Unlock } from "./progression";
import type { GlobalStats, RealmStats, SceneEventKind } from "./statsTypes";
import type { EarnedTrophy, TrophyStatus } from "./trophies";

export interface StatsPayload {
  global: GlobalStats;
  realms: Record<string, RealmStats & LevelInfo>;
  trophies: TrophyStatus[];
}

export type StatsMessage =
  | { type: "stats"; stats: StatsPayload }
  | ({ type: "trophy.unlocked" } & EarnedTrophy)
  | { type: "level.up"; realmId: string; level: number; unlocks: Unlock[] };

export async function fetchStats(): Promise<StatsPayload | null> {
  try {
    const response = await fetch("/api/stats");
    return response.ok ? (await response.json()) as StatsPayload : null;
  } catch {
    return null;
  }
}

export function reportSceneEvent(kind: SceneEventKind, realmId: string) {
  void fetch("/api/stats/scene-event", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Gitkeep-Request": "1" },
    body: JSON.stringify({ kind, realmId }),
  }).catch(() => undefined);
}

export interface Celebration {
  id: number;
  kind: "trophy" | "level";
  title: string;
  detail: string;
  tier?: string;
}

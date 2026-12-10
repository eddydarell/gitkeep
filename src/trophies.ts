import type { GlobalStats } from "./statsTypes.js";

export type TrophyTier = "bronze" | "silver" | "gold" | "platinum";
export const TIERS: readonly TrophyTier[] = ["bronze", "silver", "gold", "platinum"];

export type TrophyCategory = "Agents" | "Commits" | "Sessions" | "Reviews" | "Spend" | "Village" | "Quirky" | "Harnesses" | "Focus";

export interface TrophyDef {
  id: string;
  category: TrophyCategory;
  name: string;
  description: string;
  /** Four ascending thresholds: bronze, silver, gold, platinum. */
  thresholds: readonly [number, number, number, number];
  value: (stats: GlobalStats) => number;
  /** Formats a number for display (defaults to a plain integer). */
  unit?: "usd" | "tokens" | "days" | "hours";
}

export interface TrophyStatus {
  id: string;
  category: TrophyCategory;
  name: string;
  description: string;
  unit?: TrophyDef["unit"];
  value: number;
  /** Highest tier earned, or null. */
  tier: TrophyTier | null;
  /** Threshold of the next tier, or null when platinum. */
  next: number | null;
  nextTier: TrophyTier | null;
  /** 0 to 1 progress toward the next tier (1 once platinum). */
  progress: number;
}

/** Consecutive-day runs: the longest one across the given YYYY-MM-DD days. */
export function longestStreak(days: readonly string[]): number {
  const stamps = [...new Set(days)].map((day) => Date.parse(`${day}T00:00:00Z`)).filter(Number.isFinite).sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let previous = NaN;
  for (const stamp of stamps) {
    run = stamp - previous === 86_400_000 ? run + 1 : 1;
    previous = stamp;
    best = Math.max(best, run);
  }
  return best;
}

export const TROPHIES: readonly TrophyDef[] = [
  { id: "agents-spawned", category: "Agents", name: "Summoner", description: "Agents spawned", thresholds: [1, 10, 50, 100], value: (s) => s.agentsSpawned },
  { id: "agents-legion", category: "Agents", name: "Legion Master", description: "Agents spawned, a great host", thresholds: [250, 500, 1000, 2500], value: (s) => s.agentsSpawned },
  { id: "commits", category: "Commits", name: "Scribe", description: "Commits authored by you", thresholds: [1, 25, 100, 500], value: (s) => s.commitsByMe },
  { id: "sessions", category: "Sessions", name: "Questkeeper", description: "Sessions completed", thresholds: [1, 10, 50, 250], value: (s) => s.sessionsCompleted },
  { id: "prs", category: "Reviews", name: "Gatekeeper", description: "Pull requests merged", thresholds: [1, 5, 25, 100], value: (s) => s.prsMerged },
  { id: "reviews", category: "Reviews", name: "Sage Reviewer", description: "Reviews given", thresholds: [1, 10, 40, 150], value: (s) => s.reviewsGiven },
  { id: "tokens", category: "Spend", name: "Wordsmith", description: "Tokens spent", thresholds: [100_000, 1_000_000, 10_000_000, 100_000_000], value: (s) => s.tokens, unit: "tokens" },
  { id: "spend", category: "Spend", name: "Patron", description: "Dollars spent", thresholds: [1, 10, 100, 1000], value: (s) => s.spendUsd, unit: "usd" },
  { id: "raids", category: "Village", name: "Raid Breaker", description: "Raids repelled", thresholds: [1, 5, 20, 75], value: (s) => s.raidsRepelled },
  { id: "dragons", category: "Village", name: "Dragonslayer", description: "Dragons driven off", thresholds: [1, 3, 10, 30], value: (s) => s.dragonsSlain },
  { id: "santa", category: "Village", name: "Nice List", description: "Times Santa was caught", thresholds: [1, 3, 10, 25], value: (s) => s.santaCaught },
  { id: "graves", category: "Village", name: "Gravedigger", description: "Fallen agents laid to rest", thresholds: [1, 5, 20, 50], value: (s) => s.graves },
  { id: "frog-prince", category: "Village", name: "Fairy Tale Ending", description: "Frog princes freed from their curse", thresholds: [1, 3, 10, 25], value: (s) => s.princesFound },
  { id: "night-owl", category: "Quirky", name: "Night Owl", description: "Days worked after midnight", thresholds: [1, 5, 15, 40], value: (s) => s.nightDays.length, unit: "days" },
  { id: "weekend", category: "Quirky", name: "Weekend Warrior", description: "Weekend days worked", thresholds: [1, 4, 12, 40], value: (s) => s.weekendDays.length, unit: "days" },
  { id: "streak", category: "Quirky", name: "Unbroken Chain", description: "Longest streak of days", thresholds: [3, 7, 14, 30], value: (s) => longestStreak(s.activeDays), unit: "days" },
  { id: "frog-prince-days", category: "Quirky", name: "Rainy-Day Romantic", description: "Different days you freed a frog prince", thresholds: [2, 5, 10, 20], value: (s) => s.princeDays.length, unit: "days" },
  { id: "concurrency", category: "Quirky", name: "Crowded Hall", description: "Agents at once", thresholds: [2, 3, 5, 8], value: (s) => s.maxConcurrentAgents },
  { id: "harnesses", category: "Harnesses", name: "Polyglot", description: "Different harnesses used", thresholds: [2, 3, 4, 5], value: (s) => s.harnesses.length },
  { id: "focus-first-bell", category: "Focus", name: "First Bell", description: "Pomodoro sessions completed", thresholds: [1, 10, 50, 200], value: (s) => s.pomodoroSessions },
  { id: "focus-deep", category: "Focus", name: "Deep Focus", description: "Hours of completed focus", thresholds: [5, 25, 50, 100], value: (s) => s.pomodoroFocusMinutes / 60, unit: "hours" },
  { id: "focus-rhythm", category: "Focus", name: "Unbroken Rhythm", description: "Longest streak of focus days", thresholds: [3, 7, 14, 30], value: (s) => longestStreak(s.pomodoroDays), unit: "days" },
  { id: "focus-chronicler", category: "Focus", name: "Chronicler", description: "Different session types focused on", thresholds: [2, 3, 4, 6], value: (s) => s.pomodoroKinds.length },
  { id: "focus-party", category: "Focus", name: "Party Focus", description: "Focus sessions with agents at work", thresholds: [1, 10, 40, 150], value: (s) => s.pomodoroAgentSessions },
  { id: "focus-keeper", category: "Focus", name: "Village Keeper", description: "Realms you have focused in", thresholds: [2, 3, 5, 8], value: (s) => s.pomodoroRealms.length },
];

export function evaluateTrophy(def: TrophyDef, stats: GlobalStats): TrophyStatus {
  const value = def.value(stats);
  let earned = -1;
  def.thresholds.forEach((threshold, index) => {
    if (value >= threshold) earned = index;
  });
  const nextIndex = earned + 1;
  const next = nextIndex < TIERS.length ? def.thresholds[nextIndex] : null;
  const floor = earned >= 0 ? def.thresholds[earned] : 0;
  const progress = next === null ? 1 : Math.max(0, Math.min(1, (value - floor) / (next - floor)));
  return {
    id: def.id, category: def.category, name: def.name, description: def.description, unit: def.unit,
    value, tier: earned >= 0 ? TIERS[earned] : null, next, nextTier: next === null ? null : TIERS[nextIndex], progress,
  };
}

export function evaluateTrophies(stats: GlobalStats): TrophyStatus[] {
  return TROPHIES.map((def) => evaluateTrophy(def, stats));
}

export interface EarnedTrophy {
  trophy: TrophyStatus;
  tier: TrophyTier;
}

/** Tiers reached in `next` that were not reached in `prev`; one entry per trophy at its new highest tier. */
export function newlyEarned(prev: readonly TrophyStatus[], next: readonly TrophyStatus[]): EarnedTrophy[] {
  const before = new Map(prev.map((item) => [item.id, item.tier ? TIERS.indexOf(item.tier) : -1]));
  const earned: EarnedTrophy[] = [];
  for (const item of next) {
    const now = item.tier ? TIERS.indexOf(item.tier) : -1;
    if (now > (before.get(item.id) ?? -1) && item.tier) earned.push({ trophy: item, tier: item.tier });
  }
  return earned;
}

/** Shapes shared by the stats server, the progression tables and the client. */

export type SceneEventKind = "raid-repelled" | "dragon-slain" | "santa" | "grave" | "frog-prince";

export interface GlobalStats {
  agentsSpawned: number;
  sessionsCompleted: number;
  commitsByMe: number;
  prsMerged: number;
  reviewsGiven: number;
  tokens: number;
  spendUsd: number;
  raidsRepelled: number;
  dragonsSlain: number;
  santaCaught: number;
  graves: number;
  /** Frog princes freed from their curse by clicking the enchanted frog in the rain. */
  princesFound: number;
  /** Local days on which a frog prince was freed. */
  princeDays: string[];
  maxConcurrentAgents: number;
  /** Harness ids that have produced at least one session. */
  harnesses: string[];
  /** Local calendar days (YYYY-MM-DD) with any agent activity. */
  activeDays: string[];
  /** Local days with activity between midnight and 5am. */
  nightDays: string[];
  /** Local weekend days with activity. */
  weekendDays: string[];
  /** Pomodoro sessions that ran every phase. */
  pomodoroSessions: number;
  /** Minutes in focus phases that ran to the end, from any session. */
  pomodoroFocusMinutes: number;
  /** Local days with at least one completed focus phase. */
  pomodoroDays: string[];
  /** Session types (work, study, ...) with completed focus time. */
  pomodoroKinds: string[];
  /** Completed sessions that ran while coding agents were present. */
  pomodoroAgentSessions: number;
  /** Realm ids that have had completed focus time. */
  pomodoroRealms: string[];
}

export interface RealmCounters {
  agentsSpawned: number;
  sessionsCompleted: number;
  commits: number;
  prsMerged: number;
  reviewsGiven: number;
  raidsRepelled: number;
  dragonsSlain: number;
  santaCaught: number;
  graves: number;
  princesFound: number;
}

export interface RealmStats {
  xp: number;
  counters: RealmCounters;
  /** Epoch ms of the last event seen for the realm. */
  lastSeen: number;
  backfilled: boolean;
}

export const emptyGlobalStats = (): GlobalStats => ({
  agentsSpawned: 0, sessionsCompleted: 0, commitsByMe: 0, prsMerged: 0, reviewsGiven: 0, tokens: 0, spendUsd: 0,
  raidsRepelled: 0, dragonsSlain: 0, santaCaught: 0, graves: 0, princesFound: 0, princeDays: [], maxConcurrentAgents: 0,
  harnesses: [], activeDays: [], nightDays: [], weekendDays: [],
  pomodoroSessions: 0, pomodoroFocusMinutes: 0, pomodoroDays: [], pomodoroKinds: [], pomodoroAgentSessions: 0, pomodoroRealms: [],
});

export const emptyRealmCounters = (): RealmCounters => ({
  agentsSpawned: 0, sessionsCompleted: 0, commits: 0, prsMerged: 0, reviewsGiven: 0,
  raidsRepelled: 0, dragonsSlain: 0, santaCaught: 0, graves: 0, princesFound: 0,
});

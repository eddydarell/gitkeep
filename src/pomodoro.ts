/** Pomodoro model shared by the server, the UI and the village scene. Pure: no DOM, no I/O. */

export type PomodoroPhase = "focus" | "short-break" | "long-break";

export const PHASE_LABEL: Record<PomodoroPhase, string> = { focus: "Focus", "short-break": "Short break", "long-break": "Long break" };

export const SESSION_KINDS = ["work", "study", "reading", "writing", "planning", "other"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export const KIND_LABEL: Record<SessionKind, string> = {
  work: "Work", study: "Study", reading: "Reading", writing: "Writing", planning: "Planning", other: "Other",
};

export const POMODORO_MUSIC_PRESETS = [
  { id: "lofi", label: "LoFI", url: "https://www.youtube.com/watch?v=rFZHOHl-L8A" },
  { id: "synthwave", label: "SynthWave", url: "https://www.youtube.com/watch?v=4xDzrJKXOOY" },
  { id: "lofi-house", label: "LoFi House", url: "https://www.youtube.com/watch?v=3PFJ9SETS4M" },
  { id: "christmas-lofi", label: "Christmas LoFi", url: "https://www.youtube.com/watch?v=4t4AQ15yj1M" },
  { id: "deep-deep", label: "Deep Deep", url: "https://www.youtube.com/watch?v=SzXRVyrazYs" },
  { id: "lofi-hiphop", label: "LoFi HipHop", url: "https://www.youtube.com/watch?v=JD-kMIpDfnY" },
  { id: "lofi-jazz", label: "LoFI Jazz", url: "https://www.youtube.com/watch?v=E2vONfzoyRI" },
  { id: "halloween-lofi", label: "LoFi Halloween", url: "https://www.youtube.com/watch?v=0sfDth4lMLc" },
  { id: "lofi-asian", label: "LoFi Asian", url: "https://www.youtube.com/watch?v=1Tl2FtV06qo" },
  { id: "lofi-sleep", label: "LoFi Sleep", url: "https://www.youtube.com/watch?v=VAlMDl00mYY" },
  { id: "synthwave-sleep", label: "SynthWave Sleep", url: "https://www.youtube.com/watch?v=GSfT7H87zq4" },
] as const;
export type PomodoroMusicPreset = (typeof POMODORO_MUSIC_PRESETS)[number]["id"] | "custom";

export function musicLinkForPreset(preset: PomodoroMusicPreset, customLink: string): string {
  return POMODORO_MUSIC_PRESETS.find((item) => item.id === preset)?.url ?? customLink;
}

export function cycleMusicPreset(preset: PomodoroMusicPreset, direction: -1 | 1): PomodoroMusicPreset {
  const index = POMODORO_MUSIC_PRESETS.findIndex((item) => item.id === preset);
  const current = index < 0 ? (direction > 0 ? -1 : 0) : index;
  return POMODORO_MUSIC_PRESETS[(current + direction + POMODORO_MUSIC_PRESETS.length) % POMODORO_MUSIC_PRESETS.length].id;
}

export interface PomodoroConfig {
  focusMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  /** Focus rounds in the session. */
  rounds: number;
  /** A long break follows every this many focus rounds. */
  longBreakEvery: number;
}

export const PRESETS: Record<SessionKind, PomodoroConfig> = {
  work: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 4, longBreakEvery: 4 },
  study: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 4, longBreakEvery: 4 },
  reading: { focusMin: 45, shortBreakMin: 10, longBreakMin: 30, rounds: 3, longBreakEvery: 3 },
  writing: { focusMin: 50, shortBreakMin: 10, longBreakMin: 20, rounds: 3, longBreakEvery: 3 },
  planning: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 2, longBreakEvery: 4 },
  other: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 4, longBreakEvery: 4 },
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

export function clampConfig(config: Partial<PomodoroConfig> | undefined, base: PomodoroConfig = PRESETS.work): PomodoroConfig {
  return {
    focusMin: clampInt(config?.focusMin, 1, 180, base.focusMin),
    shortBreakMin: clampInt(config?.shortBreakMin, 1, 60, base.shortBreakMin),
    longBreakMin: clampInt(config?.longBreakMin, 1, 120, base.longBreakMin),
    rounds: clampInt(config?.rounds, 1, 12, base.rounds),
    longBreakEvery: clampInt(config?.longBreakEvery, 2, 8, base.longBreakEvery),
  };
}

export interface PlanStep { phase: PomodoroPhase; durationMs: number; round: number }

/** Focus, break, focus, ..., ending on the last focus round (no trailing break). */
export function buildPlan(config: PomodoroConfig): PlanStep[] {
  const plan: PlanStep[] = [];
  for (let round = 1; round <= config.rounds; round += 1) {
    plan.push({ phase: "focus", durationMs: config.focusMin * 60_000, round });
    if (round < config.rounds) {
      const long = round % config.longBreakEvery === 0;
      plan.push({ phase: long ? "long-break" : "short-break", durationMs: (long ? config.longBreakMin : config.shortBreakMin) * 60_000, round });
    }
  }
  return plan;
}

export function planDurationMs(config: PomodoroConfig) {
  return buildPlan(config).reduce((sum, step) => sum + step.durationMs, 0);
}

/** What a coding agent looked like when a session ran alongside it. Never includes prompts or output. */
export interface AgentSnapshot {
  sessionId: string;
  name: string;
  role: string;
  harness?: string;
  model?: string;
  parentSessionId?: string;
  /** The session's title when it was last seen. */
  sessionTitle?: string;
  /** Epoch ms at which the agent was first seen during the session. */
  seenAt: number;
}

export interface PhaseLogEntry {
  phase: PomodoroPhase;
  round: number;
  startedAt: number;
  endedAt: number;
  /** Milliseconds the timer actually ran (pauses excluded). */
  activeMs: number;
  /** The phase ran its full length; skipped or abandoned phases are false. */
  completed: boolean;
}

export interface PomodoroRun {
  id: string;
  name: string;
  kind: SessionKind;
  goal?: string;
  config: PomodoroConfig;
  /** Start the next phase automatically instead of waiting for the user. */
  autoStart: boolean;
  realmId: string;
  realmName: string;
  startedAt: number;
  /** Index into the plan. */
  step: number;
  /** Running milliseconds already spent on this step before the current segment. */
  stepActiveMs: number;
  /** When the current running segment began; null while paused or waiting. */
  segmentStartedAt: number | null;
  /** When the step first started running; null before that. */
  stepStartedAt: number | null;
  /** The step is queued and has not been started yet. */
  waiting: boolean;
  /** Every step has ended. */
  finished: boolean;
  log: PhaseLogEntry[];
  agents: AgentSnapshot[];
}

export interface RunInput {
  id: string;
  name: string;
  kind: SessionKind;
  goal?: string;
  config: PomodoroConfig;
  autoStart: boolean;
  realmId: string;
  realmName: string;
  agents: AgentSnapshot[];
}

/** Late by more than this and the next phase waits for the user rather than silently counting time away from the machine. */
export const STALE_MS = 90_000;

export function createRun(input: RunInput, now: number): PomodoroRun {
  return {
    ...input, config: clampConfig(input.config), startedAt: now, step: 0, stepActiveMs: 0,
    segmentStartedAt: now, stepStartedAt: now, waiting: false, finished: false, log: [], agents: input.agents,
  };
}

export const currentStep = (run: PomodoroRun): PlanStep => {
  const plan = buildPlan(run.config);
  return plan[Math.min(run.step, plan.length - 1)];
};

export type CycleState = "passed" | "current" | "upcoming";

/** Classifies each focus round in the session relative to the active round. */
export function cycleStates(total: number, current: number): CycleState[] {
  return Array.from({ length: Math.max(0, Math.floor(total)) }, (_, index) => {
    const round = index + 1;
    return round < current ? "passed" : round === current ? "current" : "upcoming";
  });
}

export const isRunning = (run: PomodoroRun) => !run.finished && run.segmentStartedAt !== null;

export function elapsedMs(run: PomodoroRun, now: number) {
  return run.stepActiveMs + (run.segmentStartedAt === null ? 0 : Math.max(0, now - run.segmentStartedAt));
}

export function remainingMs(run: PomodoroRun, now: number) {
  return Math.max(0, currentStep(run).durationMs - elapsedMs(run, now));
}

export type PomodoroEvent =
  | { type: "phase"; from: PomodoroPhase; to: PomodoroPhase; round: number; at: number; waiting: boolean }
  | { type: "complete"; at: number };

function closeStep(run: PomodoroRun, at: number, completed: boolean): PomodoroRun {
  const step = currentStep(run);
  const activeMs = completed ? step.durationMs : Math.min(step.durationMs, elapsedMs(run, at));
  if (activeMs <= 0 && !completed) return run;
  const entry: PhaseLogEntry = { phase: step.phase, round: step.round, startedAt: run.stepStartedAt ?? at, endedAt: at, activeMs, completed };
  return { ...run, log: [...run.log, entry] };
}

function advance(run: PomodoroRun, at: number, completed: boolean, continueRunning: boolean): { run: PomodoroRun; events: PomodoroEvent[] } {
  const plan = buildPlan(run.config);
  const from = currentStep(run).phase;
  const closed = closeStep(run, at, completed);
  const next = plan[run.step + 1];
  if (!next) {
    return { run: { ...closed, step: run.step, stepActiveMs: 0, segmentStartedAt: null, stepStartedAt: null, waiting: false, finished: true }, events: [{ type: "complete", at }] };
  }
  const go = continueRunning && run.autoStart;
  return {
    run: { ...closed, step: run.step + 1, stepActiveMs: 0, segmentStartedAt: go ? at : null, stepStartedAt: go ? at : null, waiting: !go },
    events: [{ type: "phase", from, to: next.phase, round: next.round, at, waiting: !go }],
  };
}

/** Moves the run forward to `now`, closing every phase whose time has run out. */
export function tick(run: PomodoroRun, now: number): { run: PomodoroRun; events: PomodoroEvent[] } {
  let current = run;
  const events: PomodoroEvent[] = [];
  let guard = 64;
  while (!current.finished && current.segmentStartedAt !== null && guard-- > 0) {
    const duration = currentStep(current).durationMs;
    if (duration - elapsedMs(current, now) > 0) break;
    const endedAt = current.segmentStartedAt + (duration - current.stepActiveMs);
    const result = advance(current, endedAt, true, now - endedAt <= STALE_MS);
    current = result.run;
    events.push(...result.events);
  }
  return { run: current, events };
}

export function pause(run: PomodoroRun, now: number): PomodoroRun {
  if (run.finished || run.segmentStartedAt === null) return run;
  return { ...run, stepActiveMs: elapsedMs(run, now), segmentStartedAt: null };
}

export function resume(run: PomodoroRun, now: number): PomodoroRun {
  if (run.finished || run.segmentStartedAt !== null) return run;
  return { ...run, segmentStartedAt: now, stepStartedAt: run.stepStartedAt ?? now, waiting: false };
}

/** Ends the current phase early and moves to the next; a skipped phase does not count as completed. */
export function skip(run: PomodoroRun, now: number): { run: PomodoroRun; events: PomodoroEvent[] } {
  if (run.finished) return { run, events: [] };
  return advance(run, now, false, run.segmentStartedAt !== null);
}

export interface SessionRecord {
  id: string;
  name: string;
  kind: SessionKind;
  goal?: string;
  notes?: string;
  config: PomodoroConfig;
  startedAt: number;
  endedAt: number;
  status: "completed" | "interrupted";
  roundsPlanned: number;
  roundsCompleted: number;
  /** Time in focus phases that ran to the end. Only this counts toward reports and trophies. */
  focusMs: number;
  /** Focus time in phases that were skipped or abandoned. */
  interruptedFocusMs: number;
  breakMs: number;
  pausedMs: number;
  phases: PhaseLogEntry[];
  realmId: string;
  realmName: string;
  agents: AgentSnapshot[];
}

/** Closes a run into its saved record. Completed means every focus round ran to the end; skipped or abandoned work is interrupted. */
export function finishRun(run: PomodoroRun, now: number): SessionRecord {
  const closed = run.finished ? run : closeStep(run, now, false);
  const endedAt = run.finished ? (closed.log[closed.log.length - 1]?.endedAt ?? now) : now;
  const phases = closed.log;
  const focus = phases.filter((entry) => entry.phase === "focus");
  const focusMs = focus.filter((entry) => entry.completed).reduce((sum, entry) => sum + entry.activeMs, 0);
  const interruptedFocusMs = focus.filter((entry) => !entry.completed).reduce((sum, entry) => sum + entry.activeMs, 0);
  const breakMs = phases.filter((entry) => entry.phase !== "focus").reduce((sum, entry) => sum + entry.activeMs, 0);
  const active = phases.reduce((sum, entry) => sum + entry.activeMs, 0);
  return {
    id: run.id, name: run.name, kind: run.kind, goal: run.goal, config: run.config, startedAt: run.startedAt, endedAt,
    status: run.finished && focus.length === run.config.rounds && focus.every((entry) => entry.completed) ? "completed" : "interrupted",
    roundsPlanned: run.config.rounds, roundsCompleted: focus.filter((entry) => entry.completed).length,
    focusMs, interruptedFocusMs, breakMs, pausedMs: Math.max(0, endedAt - run.startedAt - active),
    phases, realmId: run.realmId, realmName: run.realmName, agents: run.agents,
  };
}

/** Agents that are present now, minus anything private. Only real coding agents are recorded, not villagers or pets. */
export function snapshotAgents(
  agents: ReadonlyArray<{ kind: string; state: string; sessionId: string; name: string; role: string; harness?: string; model?: { providerID: string; id: string }; parentSessionId?: string; sessionTitle?: string }>,
  now: number,
): AgentSnapshot[] {
  return agents
    .filter((agent) => agent.kind === "agent" && agent.state !== "complete")
    .map((agent) => ({
      sessionId: agent.sessionId, name: agent.name, role: agent.role, harness: agent.harness ?? "opencode",
      model: agent.model ? `${agent.model.providerID}/${agent.model.id}` : undefined, parentSessionId: agent.parentSessionId, sessionTitle: agent.sessionTitle, seenAt: now,
    }));
}

/** Adds agents not yet recorded, keeping the first sighting of each. */
export function mergeAgents(existing: readonly AgentSnapshot[], seen: readonly AgentSnapshot[]): AgentSnapshot[] {
  const known = new Set(existing.map((agent) => agent.sessionId));
  const fresh = seen.filter((agent) => !known.has(agent.sessionId));
  const titles = new Map(seen.filter((agent) => agent.sessionTitle).map((agent) => [agent.sessionId, agent.sessionTitle]));
  const retitled = existing.some((agent) => titles.has(agent.sessionId) && titles.get(agent.sessionId) !== agent.sessionTitle);
  if (!fresh.length && !retitled) return existing as AgentSnapshot[];
  const updated = existing.map((agent) => (titles.has(agent.sessionId) ? { ...agent, sessionTitle: titles.get(agent.sessionId) } : agent));
  return [...updated, ...fresh].slice(0, 50);
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const finite = (value: unknown, min: number, max: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : null;
};

/** Validates a record from the network. Returns null when it cannot be a real session. */
export function sanitizeSession(input: unknown): SessionRecord | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const id = typeof raw.id === "string" && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : null;
  const kind = SESSION_KINDS.find((item) => item === raw.kind);
  const status = raw.status === "completed" || raw.status === "interrupted" ? raw.status : null;
  const startedAt = finite(raw.startedAt, 0, 4e12);
  const endedAt = finite(raw.endedAt, 0, 4e12);
  if (!id || !kind || !status || startedAt === null || endedAt === null || endedAt < startedAt) return null;
  const config = clampConfig(raw.config as Partial<PomodoroConfig> | undefined, PRESETS[kind]);
  const phases: PhaseLogEntry[] = (Array.isArray(raw.phases) ? raw.phases : []).slice(0, 100).flatMap((entry) => {
    const item = entry as Record<string, unknown>;
    const phase = (["focus", "short-break", "long-break"] as const).find((value) => value === item?.phase);
    const start = finite(item?.startedAt, 0, 4e12);
    const end = finite(item?.endedAt, 0, 4e12);
    const active = finite(item?.activeMs, 0, 12 * 3_600_000);
    if (!phase || start === null || end === null || active === null) return [];
    return [{ phase, round: Math.round(finite(item.round, 1, 12) ?? 1), startedAt: start, endedAt: end, activeMs: active, completed: item.completed === true }];
  });
  const agents: AgentSnapshot[] = (Array.isArray(raw.agents) ? raw.agents : []).slice(0, 50).flatMap((entry) => {
    const item = entry as Record<string, unknown>;
    const sessionId = text(item?.sessionId, 80);
    if (!sessionId) return [];
    return [{
      sessionId, name: text(item.name, 60) || "Agent", role: text(item.role, 60), harness: text(item.harness, 30) || undefined,
      model: text(item.model, 100) || undefined, parentSessionId: text(item.parentSessionId, 80) || undefined, sessionTitle: text(item.sessionTitle, 120) || undefined, seenAt: finite(item.seenAt, 0, 4e12) ?? startedAt,
    }];
  });
  const focus = phases.filter((entry) => entry.phase === "focus");
  const focusMs = focus.filter((entry) => entry.completed).reduce((sum, entry) => sum + entry.activeMs, 0);
  const interruptedFocusMs = focus.filter((entry) => !entry.completed).reduce((sum, entry) => sum + entry.activeMs, 0);
  const breakMs = phases.filter((entry) => entry.phase !== "focus").reduce((sum, entry) => sum + entry.activeMs, 0);
  const active = phases.reduce((sum, entry) => sum + entry.activeMs, 0);
  return {
    id, name: text(raw.name, 80) || KIND_LABEL[kind], kind, goal: text(raw.goal, 200) || undefined, notes: text(raw.notes, 1000) || undefined,
    config, startedAt, endedAt, status, roundsPlanned: config.rounds, roundsCompleted: focus.filter((entry) => entry.completed).length,
    focusMs, interruptedFocusMs, breakMs, pausedMs: Math.max(0, endedAt - startedAt - active), phases,
    realmId: text(raw.realmId, 100), realmName: text(raw.realmName, 100), agents,
  };
}

/* ---------- dates ---------- */

const pad = (value: number) => String(value).padStart(2, "0");

export function localDay(ts: number | Date): string {
  const date = typeof ts === "number" ? new Date(ts) : ts;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/* ---------- reports ---------- */

export interface DayTotals { day: string; focusMs: number; sessions: number; completed: number; interrupted: number }

export function dayTotals(sessions: readonly SessionRecord[]): Map<string, DayTotals> {
  const map = new Map<string, DayTotals>();
  for (const session of sessions) {
    const day = localDay(session.startedAt);
    const entry = map.get(day) ?? { day, focusMs: 0, sessions: 0, completed: 0, interrupted: 0 };
    entry.focusMs += session.focusMs;
    entry.sessions += 1;
    if (session.status === "completed") entry.completed += 1;
    else entry.interrupted += 1;
    map.set(day, entry);
  }
  return map;
}

export type ReportRange = "day" | "week" | "month";

export interface RangeBounds { from: number; to: number; days: string[]; label: string }

/** Local-time bounds of the day, the Monday-to-Sunday week or the calendar month containing `anchor`. */
export function rangeBounds(range: ReportRange, anchor: Date): RangeBounds {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  let first = start;
  let count = 1;
  if (range === "week") {
    first = new Date(start.getFullYear(), start.getMonth(), start.getDate() - ((start.getDay() + 6) % 7));
    count = 7;
  } else if (range === "month") {
    first = new Date(start.getFullYear(), start.getMonth(), 1);
    count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  }
  const days = Array.from({ length: count }, (_, index) => localDay(new Date(first.getFullYear(), first.getMonth(), first.getDate() + index)));
  const end = new Date(first.getFullYear(), first.getMonth(), first.getDate() + count);
  const label = range === "month"
    ? first.toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : range === "week"
      ? `${first.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${new Date(end.getTime() - 86_400_000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
      : first.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  return { from: first.getTime(), to: end.getTime(), days, label };
}

export function shiftAnchor(range: ReportRange, anchor: Date, direction: -1 | 1): Date {
  if (range === "day") return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + direction);
  if (range === "week") return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + direction * 7);
  return new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1);
}

export interface Report {
  range: ReportRange;
  bounds: RangeBounds;
  sessions: number;
  completed: number;
  interrupted: number;
  completionRate: number;
  focusMs: number;
  breakMs: number;
  averageFocusMs: number;
  longestFocusMs: number;
  withAgents: number;
  byKind: Array<{ kind: SessionKind; sessions: number; focusMs: number }>;
  byDay: DayTotals[];
  byAgent: Array<{ name: string; model?: string; harness?: string; sessionTitle?: string; sessions: number; focusMs: number }>;
  streak: number;
}

/** Consecutive days with focus, counted back from today (or yesterday, so an evening off does not read as a broken chain). */
export function currentStreak(days: Iterable<string>, today: Date): number {
  const set = new Set(days);
  let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!set.has(localDay(cursor))) cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1);
  let streak = 0;
  while (set.has(localDay(cursor))) {
    streak += 1;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1);
  }
  return streak;
}

export function buildReport(all: readonly SessionRecord[], range: ReportRange, anchor: Date, today = new Date()): Report {
  const bounds = rangeBounds(range, anchor);
  const sessions = all.filter((session) => session.startedAt >= bounds.from && session.startedAt < bounds.to);
  const totals = dayTotals(sessions);
  const focusMs = sessions.reduce((sum, session) => sum + session.focusMs, 0);
  const completed = sessions.filter((session) => session.status === "completed").length;
  const kinds = new Map<SessionKind, { kind: SessionKind; sessions: number; focusMs: number }>();
  const agents = new Map<string, { name: string; model?: string; harness?: string; sessionTitle?: string; sessions: number; focusMs: number }>();
  for (const session of sessions) {
    const kind = kinds.get(session.kind) ?? { kind: session.kind, sessions: 0, focusMs: 0 };
    kind.sessions += 1;
    kind.focusMs += session.focusMs;
    kinds.set(session.kind, kind);
    for (const agent of session.agents) {
      const key = `${agent.harness ?? ""}:${agent.name}:${agent.model ?? ""}`;
      const entry = agents.get(key) ?? { name: agent.name, model: agent.model, harness: agent.harness, sessions: 0, focusMs: 0 };
      entry.sessions += 1;
      entry.focusMs += session.focusMs;
      if (agent.sessionTitle) entry.sessionTitle = agent.sessionTitle;
      agents.set(key, entry);
    }
  }
  const focusDays = new Set(all.filter((session) => session.focusMs > 0).map((session) => localDay(session.startedAt)));
  return {
    range, bounds, sessions: sessions.length, completed, interrupted: sessions.length - completed,
    completionRate: sessions.length ? completed / sessions.length : 0,
    focusMs, breakMs: sessions.reduce((sum, session) => sum + session.breakMs, 0),
    averageFocusMs: sessions.length ? focusMs / sessions.length : 0,
    longestFocusMs: sessions.reduce((max, session) => Math.max(max, session.focusMs), 0),
    withAgents: sessions.filter((session) => session.agents.length > 0).length,
    byKind: [...kinds.values()].sort((a, b) => b.focusMs - a.focusMs),
    byDay: bounds.days.map((day) => totals.get(day) ?? { day, focusMs: 0, sessions: 0, completed: 0, interrupted: 0 }),
    byAgent: [...agents.values()].sort((a, b) => b.focusMs - a.focusMs || b.sessions - a.sessions),
    streak: currentStreak(focusDays, today),
  };
}

/* ---------- CSV ---------- */

/** Quotes a cell, and defuses spreadsheet formulas (a leading = + - @ would otherwise run when the file is opened). */
export function csvCell(value: string | number | undefined): string {
  let cell = value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export const CSV_HEADER = ["id", "name", "type", "goal", "status", "started", "ended", "focus_minutes", "interrupted_focus_minutes", "break_minutes", "paused_minutes", "rounds_completed", "rounds_planned", "realm", "agents", "agent_session_ids", "notes"];

export function toCsv(sessions: readonly SessionRecord[]): string {
  const minutes = (ms: number) => (ms / 60_000).toFixed(1);
  const rows = [...sessions].sort((a, b) => a.startedAt - b.startedAt).map((session) => [
    session.id, session.name, session.kind, session.goal, session.status,
    new Date(session.startedAt).toISOString(), new Date(session.endedAt).toISOString(),
    minutes(session.focusMs), minutes(session.interruptedFocusMs), minutes(session.breakMs), minutes(session.pausedMs),
    session.roundsCompleted, session.roundsPlanned, session.realmName,
    session.agents.map((agent) => `${agent.name}${agent.sessionTitle ? ` "${agent.sessionTitle}"` : ""}${agent.model ? ` (${agent.model})` : ""}`).join("; "),
    session.agents.map((agent) => agent.sessionId).join("; "), session.notes,
  ].map((cell) => csvCell(cell as string | number | undefined)).join(","));
  return [CSV_HEADER.join(","), ...rows].join("\n");
}

/* ---------- scene ---------- */

/** What the village needs to draw the sky countdown. `remainingMs` is as of `sentAt`; the scene counts down from there. */
export interface PomodoroSceneState {
  phase: PomodoroPhase;
  name: string;
  round: number;
  rounds: number;
  totalMs: number;
  remainingMs: number;
  running: boolean;
  /** Next phase is queued and waiting for the user to start it. */
  waiting: boolean;
  sentAt: number;
}

export function sceneState(run: PomodoroRun | null, now: number): PomodoroSceneState | null {
  if (!run || run.finished) return null;
  const step = currentStep(run);
  return {
    phase: step.phase, name: run.name, round: step.round, rounds: run.config.rounds, totalMs: step.durationMs,
    remainingMs: remainingMs(run, now), running: isRunning(run), waiting: run.waiting, sentAt: now,
  };
}

export type Announcement = { text: string; tone: "focus" | "break" | "done" | "info" };

/** What the village timekeeper says for a phase change. */
export function announcementFor(event: PomodoroEvent, run: Pick<PomodoroRun, "name" | "config">): Announcement {
  if (event.type === "complete") return { text: `All ${run.config.rounds} rounds of ${run.name} are done. Splendid work!`, tone: "done" };
  const queued = event.waiting ? " Start it when you are ready." : "";
  if (event.to === "focus") return { text: `Focus time: ${run.name}, round ${event.round} of ${run.config.rounds}.${queued}`, tone: "focus" };
  const minutes = event.to === "long-break" ? run.config.longBreakMin : run.config.shortBreakMin;
  return { text: `${event.to === "long-break" ? "A long rest" : "A short break"}: ${minutes} minutes. Well done!${queued}`, tone: "break" };
}

/* ---------- music links ---------- */

export interface MusicLink { provider: "youtube" | "spotify"; embedUrl: string; openUrl: string }

/** Accepts YouTube video/playlist and Spotify track/album/playlist/episode/show links and nothing else. */
export function parseMusicLink(input: string): MusicLink | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\.|^m\.|^music\./, "");
  if (host === "youtube.com" || host === "youtu.be") {
    const list = url.searchParams.get("list");
    const video = host === "youtu.be" ? url.pathname.slice(1) : url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.startsWith("/embed/") ? url.pathname.slice(7) : null;
    if (video && /^[\w-]{6,20}$/.test(video)) {
      const query = list && /^[\w-]{8,64}$/.test(list) ? `?list=${list}&autoplay=0` : "?autoplay=0";
      return { provider: "youtube", embedUrl: `https://www.youtube-nocookie.com/embed/${video}${query}`, openUrl: `https://www.youtube.com/watch?v=${video}${list ? `&list=${list}` : ""}` };
    }
    if (url.pathname === "/playlist" && list && /^[\w-]{8,64}$/.test(list)) {
      return { provider: "youtube", embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${list}`, openUrl: `https://www.youtube.com/playlist?list=${list}` };
    }
    return null;
  }
  if (host === "open.spotify.com") {
    const match = url.pathname.match(/^\/(?:intl-[a-z]{2}\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{10,30})\/?$/);
    if (match) return { provider: "spotify", embedUrl: `https://open.spotify.com/embed/${match[1]}/${match[2]}`, openUrl: `https://open.spotify.com/${match[1]}/${match[2]}` };
  }
  return null;
}

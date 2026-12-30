import { useCallback, useEffect, useRef, useState } from "react";
import {
  PRESETS, clampConfig, createRun, finishRun, announcementFor, mergeAgents, pause, resume, skip, snapshotAgents, tick,
  POMODORO_MUSIC_PRESETS, type AgentSnapshot, type Announcement, type PomodoroConfig, type PomodoroEvent, type PomodoroMusicPreset, type PomodoroPhase, type PomodoroRun, type SessionKind, type SessionRecord,
} from "./pomodoro";
import { deleteSession, fetchSessions, patchSession, saveSession } from "./pomodoroApi";

const RUN_KEY = "gitkeep-pomodoro-run";
const PENDING_KEY = "gitkeep-pomodoro-pending";
const PREFS_KEY = "gitkeep-pomodoro-prefs";
const AGENT_SCAN_MS = 20_000;

/** An idle timer needs no interval; paused sessions only need the occasional agent scan. */
export const pomodoroIntervalMs = (run: Pick<PomodoroRun, "segmentStartedAt"> | null) =>
  !run ? null : run.segmentStartedAt === null ? AGENT_SCAN_MS : 250;

export interface PomodoroTemplate { id: string; name: string; kind: SessionKind; config: PomodoroConfig }

export interface PomodoroPrefs {
  autoStart: boolean;
  notifications: boolean;
  musicOn: boolean;
  musicSource: "folder" | "link" | "spotify";
  musicLink: string;
  musicPreset: PomodoroMusicPreset;
  /** An album, playlist or song to start the Spotify source with; empty continues the last one. */
  spotifyContext: string;
  musicVolume: number;
  musicInBreaks: boolean;
  /** Hide the interface and run the cinematic camera when a session starts. */
  cinematicOnStart: boolean;
  kind: SessionKind;
  config: PomodoroConfig;
  templates: PomodoroTemplate[];
}

export const DEFAULT_PREFS: PomodoroPrefs = {
  autoStart: true, notifications: false, musicOn: false, musicSource: "folder", musicLink: "", musicPreset: "lofi", spotifyContext: "", musicVolume: 0.5, musicInBreaks: false, cinematicOnStart: true,
  kind: "work", config: PRESETS.work, templates: [],
};

export function loadPrefs(): PomodoroPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<PomodoroPrefs>;
    const kind = (Object.keys(PRESETS) as SessionKind[]).includes(raw.kind as SessionKind) ? (raw.kind as SessionKind) : DEFAULT_PREFS.kind;
    const musicPreset = raw.musicPreset === "custom" || POMODORO_MUSIC_PRESETS.some((item) => item.id === raw.musicPreset)
      ? raw.musicPreset as PomodoroMusicPreset
      : raw.musicLink?.trim() ? "custom" : DEFAULT_PREFS.musicPreset;
    return {
      ...DEFAULT_PREFS, ...raw, kind, config: clampConfig(raw.config, PRESETS[kind]),
      musicPreset,
      musicVolume: Math.max(0, Math.min(1, Number(raw.musicVolume ?? DEFAULT_PREFS.musicVolume))),
      templates: (Array.isArray(raw.templates) ? raw.templates : []).slice(0, 20).map((item) => ({ ...item, config: clampConfig(item.config) })),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function loadRun(): PomodoroRun | null {
  try {
    const raw = window.localStorage.getItem(RUN_KEY);
    if (!raw) return null;
    const run = JSON.parse(raw) as PomodoroRun;
    return run && typeof run.id === "string" && Array.isArray(run.log) ? { ...run, config: clampConfig(run.config) } : null;
  } catch {
    return null;
  }
}

function pendingSaves(): SessionRecord[] {
  try {
    return JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? "[]") as SessionRecord[];
  } catch {
    return [];
  }
}

const setPending = (list: SessionRecord[]) => window.localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-50)));

export interface StartOptions { name: string; kind: SessionKind; goal?: string; config: PomodoroConfig }

export interface UsePomodoroOptions {
  agents: ReadonlyArray<Parameters<typeof snapshotAgents>[0][number]>;
  realm: { id: string; name: string };
  /** A phase changed or the session finished: the village announces it. */
  onAnnounce?: (announcement: Announcement, phase: PomodoroPhase | "done") => void;
  /** A session was saved (completed or interrupted). */
  onSaved?: (record: SessionRecord) => void;
}

export function usePomodoro({ agents, realm, onAnnounce, onSaved }: UsePomodoroOptions) {
  const [prefs, setPrefsState] = useState<PomodoroPrefs>(loadPrefs);
  const [run, setRunState] = useState<PomodoroRun | null>(loadRun);
  const [now, setNow] = useState(() => Date.now());
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const runRef = useRef(run);
  const agentsRef = useRef(agents);
  const realmRef = useRef(realm);
  const callbacks = useRef({ onAnnounce, onSaved });
  const lastScan = useRef(0);
  const intervalMs = pomodoroIntervalMs(run);
  agentsRef.current = agents;
  realmRef.current = realm;
  callbacks.current = { onAnnounce, onSaved };

  const setRun = useCallback((next: PomodoroRun | null) => {
    runRef.current = next;
    setRunState(next);
    if (next) window.localStorage.setItem(RUN_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(RUN_KEY);
  }, []);

  const setPrefs = useCallback((update: Partial<PomodoroPrefs> | ((current: PomodoroPrefs) => PomodoroPrefs)) => {
    setPrefsState((current) => {
      const next = typeof update === "function" ? update(current) : { ...current, ...update };
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    const list = await fetchSessions();
    if (list) setSessions(list);
    setLoaded(true);
  }, []);

  const flushPending = useCallback(async () => {
    const queue = pendingSaves();
    if (!queue.length) return;
    const left: SessionRecord[] = [];
    for (const record of queue) if (!(await saveSession(record))) left.push(record);
    setPending(left);
    if (left.length < queue.length) await refresh();
  }, [refresh]);

  useEffect(() => { void refresh().then(() => flushPending()); }, [refresh, flushPending]);

  const persist = useCallback(async (record: SessionRecord) => {
    setSessions((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    if (!(await saveSession(record))) setPending([...pendingSaves().filter((item) => item.id !== record.id), record]);
    callbacks.current.onSaved?.(record);
  }, []);

  const close = useCallback((current: PomodoroRun, at: number) => {
    const record = finishRun({ ...current, agents: mergeAgents(current.agents, snapshotAgents(agentsRef.current, at)) }, at);
    setRun(null);
    void persist(record);
    return record;
  }, [persist, setRun]);

  const announceEvents = useCallback((before: PomodoroRun, events: PomodoroEvent[]) => {
    const last = events[events.length - 1];
    if (!last) return;
    const announcement = announcementFor(last, before);
    callbacks.current.onAnnounce?.(announcement, last.type === "complete" ? "done" : last.to);
  }, []);

  const apply = useCallback((current: PomodoroRun, events: PomodoroEvent[], at: number) => {
    announceEvents(current, events);
    if (events.some((event) => event.type === "complete")) return close(current, at);
    setRun(current);
    return null;
  }, [announceEvents, close, setRun]);

  useEffect(() => {
    if (intervalMs === null) return;
    const step = () => {
      const current = runRef.current;
      if (!current) return;
      const at = Date.now();
      if (current.segmentStartedAt !== null) setNow(at);
      const { run: next, events } = tick(current, at);
      let updated = next;
      if (at - lastScan.current >= AGENT_SCAN_MS || events.length) {
        lastScan.current = at;
        const merged = mergeAgents(updated.agents, snapshotAgents(agentsRef.current, at));
        if (merged !== updated.agents) updated = { ...updated, agents: merged };
      }
      if (events.length) apply(updated, events, at);
      else if (updated !== current) setRun(updated);
    };
    const id = window.setInterval(step, intervalMs);
    document.addEventListener("visibilitychange", step);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", step);
    };
  }, [apply, setRun, intervalMs, run?.id]);

  const start = useCallback((options: StartOptions) => {
    if (runRef.current) return;
    const at = Date.now();
    const config = clampConfig(options.config, PRESETS[options.kind]);
    const created = createRun({
      id: `pom-${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: options.name.trim().slice(0, 80) || "Focus session", kind: options.kind, goal: options.goal?.trim().slice(0, 200) || undefined,
      config, autoStart: prefs.autoStart, realmId: realmRef.current.id, realmName: realmRef.current.name,
      agents: snapshotAgents(agentsRef.current, at),
    }, at);
    lastScan.current = at;
    setRun(created);
    setNow(at);
    callbacks.current.onAnnounce?.(announcementFor({ type: "phase", from: "short-break", to: "focus", round: 1, at, waiting: false }, created), "focus");
    setPrefs({ kind: options.kind, config });
  }, [prefs.autoStart, setPrefs, setRun]);

  const pauseRun = useCallback(() => {
    const current = runRef.current;
    if (current) setRun(pause(current, Date.now()));
  }, [setRun]);

  const resumeRun = useCallback(() => {
    const current = runRef.current;
    if (!current) return;
    const at = Date.now();
    const resumed = resume(current, at);
    setRun(resumed);
    setNow(at);
  }, [setRun]);

  const skipPhase = useCallback(() => {
    const current = runRef.current;
    if (!current) return;
    const at = Date.now();
    const result = skip(current, at);
    apply(result.run, result.events, at);
    setNow(at);
  }, [apply]);

  /** Ends the session now. Time already focused is saved as an interrupted session. */
  const abandon = useCallback(() => {
    const current = runRef.current;
    if (current) close(current, Date.now());
  }, [close]);

  const rename = useCallback(async (id: string, patch: { name?: string; notes?: string; goal?: string }) => {
    const updated = await patchSession(id, patch);
    if (updated) setSessions((current) => current.map((item) => (item.id === id ? updated : item)));
    return updated !== null;
  }, []);

  const remove = useCallback(async (id: string) => {
    if (await deleteSession(id)) setSessions((current) => current.filter((item) => item.id !== id));
  }, []);

  const agentsNow: AgentSnapshot[] = snapshotAgents(agents, now);

  return {
    prefs, setPrefs, run, now, sessions, loaded, agentsNow, refresh,
    start, pause: pauseRun, resume: resumeRun, skip: skipPhase, abandon, rename, remove,
  };
}

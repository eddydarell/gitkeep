import { EventEmitter } from "node:events";
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { levelInfo, unlocksAt, xpFromCounters, type Unlock } from "../../src/progression.js";
import { emptyGlobalStats, emptyRealmCounters, type GlobalStats, type RealmStats, type SceneEventKind } from "../../src/statsTypes.js";
import { evaluateTrophies, newlyEarned, type EarnedTrophy, type TrophyStatus } from "../../src/trophies.js";
import type { BackfillExtra, GitRunner, StatsEvent } from "./types.js";

const execFileAsync = promisify(execFile);
const defaultGit: GitRunner = async (args, cwd) => (await execFileAsync("git", args, { cwd, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 })).stdout;

const MAX_SESSIONS = 20_000;
const MAX_SHAS = 500;
const MAX_DAYS = 1500;

interface SessionRecord { realmId?: string; completed: boolean }

interface StatsFile {
  version: 1;
  global: GlobalStats;
  realms: Record<string, RealmStats & { shas?: string[]; backfilledAt?: number }>;
  sessions: Record<string, SessionRecord>;
}

export interface StatsServiceOptions {
  /** Directory holding stats.json; defaults to ~/.gitkeep. */
  dir?: string;
  git?: GitRunner;
  /** Maps a session's working directory to a realm (village) id. */
  realmForCwd?: (cwd: string) => string | null | undefined;
  /** Milliseconds to wait before writing after a change. */
  debounceMs?: number;
  now?: () => number;
}

export interface StatsSnapshot {
  global: GlobalStats;
  realms: Record<string, RealmStats & ReturnType<typeof levelInfo>>;
  trophies: TrophyStatus[];
}

export interface LevelUp { realmId: string; level: number; unlocks: Unlock[] }

/**
 * Lifetime counters, realm XP and trophies. Events: "change" (), "trophy" (EarnedTrophy),
 * "levelUp" (LevelUp).
 */
export class StatsService extends EventEmitter {
  private readonly dir: string;
  private readonly git: GitRunner;
  private readonly options: StatsServiceOptions;
  private data: StatsFile = { version: 1, global: emptyGlobalStats(), realms: {}, sessions: {} };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly backfilling = new Set<string>();

  constructor(options: StatsServiceOptions = {}) {
    super();
    this.options = options;
    this.dir = options.dir ?? join(homedir(), ".gitkeep");
    this.git = options.git ?? defaultGit;
  }

  get path() {
    return join(this.dir, "stats.json");
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.path, "utf8")) as Partial<StatsFile>;
      this.data = {
        version: 1,
        global: { ...emptyGlobalStats(), ...parsed.global },
        realms: parsed.realms ?? {},
        sessions: parsed.sessions ?? {},
      };
      for (const realm of Object.values(this.data.realms)) realm.counters = { ...emptyRealmCounters(), ...realm.counters };
    } catch {
      // First run or unreadable file: start fresh.
    }
    return this;
  }

  snapshot(): StatsSnapshot {
    const realms: StatsSnapshot["realms"] = {};
    for (const [id, realm] of Object.entries(this.data.realms)) {
      realms[id] = { xp: realm.xp, counters: realm.counters, lastSeen: realm.lastSeen, backfilled: realm.backfilled, ...levelInfo(realm.xp) };
    }
    return { global: this.data.global, realms, trophies: evaluateTrophies(this.data.global) };
  }

  realm(realmId: string) {
    return this.data.realms[realmId];
  }

  private ensureRealm(realmId: string) {
    return this.data.realms[realmId] ??= { xp: 0, counters: emptyRealmCounters(), lastSeen: 0, backfilled: false };
  }

  /** Applies a mutation, then emits trophy / level-up events for whatever it crossed. */
  private apply(realmId: string | undefined, mutate: () => void, silent = false) {
    const realm = realmId ? this.ensureRealm(realmId) : undefined;
    const levelBefore = realm ? levelInfo(realm.xp).level : 0;
    const trophiesBefore = evaluateTrophies(this.data.global);
    mutate();
    if (realm) realm.xp = xpFromCounters(realm.counters);
    this.schedule();
    this.emit("change");
    if (silent) return;
    for (const earned of newlyEarned(trophiesBefore, evaluateTrophies(this.data.global))) this.emit("trophy", earned as EarnedTrophy);
    if (realm && realmId) {
      const levelAfter = levelInfo(realm.xp).level;
      for (let level = levelBefore + 1; level <= levelAfter; level += 1) this.emit("levelUp", { realmId, level, unlocks: unlocksAt(level) } satisfies LevelUp);
    }
  }

  private static day(date: Date) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  private addDay(list: string[], day: string) {
    if (list.includes(day)) return;
    list.push(day);
    if (list.length > MAX_DAYS) list.splice(0, list.length - MAX_DAYS);
  }

  private noteActivity(ts: number, harness: string) {
    const global = this.data.global;
    const date = new Date(ts);
    const day = StatsService.day(date);
    this.addDay(global.activeDays, day);
    if (date.getHours() < 5) this.addDay(global.nightDays, day);
    if (date.getDay() === 0 || date.getDay() === 6) this.addDay(global.weekendDays, day);
    if (harness && !global.harnesses.includes(harness)) global.harnesses.push(harness);
  }

  private touchRealm(realmId: string | undefined, ts: number) {
    if (!realmId) return;
    const realm = this.ensureRealm(realmId);
    realm.lastSeen = Math.max(realm.lastSeen, ts);
  }

  private trimSessions() {
    const keys = Object.keys(this.data.sessions);
    if (keys.length <= MAX_SESSIONS) return;
    for (const key of keys.slice(0, keys.length - MAX_SESSIONS)) delete this.data.sessions[key];
  }

  record(event: StatsEvent) {
    const now = this.options.now?.() ?? Date.now();
    const global = this.data.global;
    switch (event.type) {
      case "activity": {
        const key = `${event.harness}:${event.sessionId}`;
        const realmId = event.realmId ?? (event.cwd ? this.options.realmForCwd?.(event.cwd) ?? undefined : undefined);
        const known = this.data.sessions[key];
        const spawning = !known;
        const completing = event.kind === "complete" && !(known?.completed);
        this.apply(realmId, () => {
          this.noteActivity(event.ts || now, String(event.harness));
          this.touchRealm(realmId, event.ts || now);
          const session = known ?? (this.data.sessions[key] = { realmId, completed: false });
          const realm = realmId ? this.ensureRealm(realmId) : undefined;
          if (spawning) {
            global.agentsSpawned += 1;
            if (realm) realm.counters.agentsSpawned += 1;
            this.trimSessions();
          }
          if (completing) {
            session.completed = true;
            global.sessionsCompleted += 1;
            if (realm) realm.counters.sessionsCompleted += 1;
          }
        });
        return;
      }
      case "commit": {
        const realm = this.ensureRealm(event.realmId);
        const shas = (realm.shas ??= []);
        if (shas.includes(event.sha) || (realm.backfilledAt !== undefined && event.ts <= realm.backfilledAt)) return;
        this.apply(event.realmId, () => {
          shas.push(event.sha);
          if (shas.length > MAX_SHAS) shas.splice(0, shas.length - MAX_SHAS);
          global.commitsByMe += 1;
          realm.counters.commits += 1;
          this.touchRealm(event.realmId, event.ts || now);
        });
        return;
      }
      case "pr":
        this.apply(event.realmId, () => {
          const merged = event.kind === "merged";
          if (merged) global.prsMerged += 1;
          else global.reviewsGiven += 1;
          if (event.realmId) this.ensureRealm(event.realmId).counters[merged ? "prsMerged" : "reviewsGiven"] += 1;
        });
        return;
      case "scene": {
        const map: Record<SceneEventKind, [keyof GlobalStats, "raidsRepelled" | "dragonsSlain" | "santaCaught" | "graves" | "princesFound"]> = {
          "raid-repelled": ["raidsRepelled", "raidsRepelled"],
          "dragon-slain": ["dragonsSlain", "dragonsSlain"],
          santa: ["santaCaught", "santaCaught"],
          grave: ["graves", "graves"],
          "frog-prince": ["princesFound", "princesFound"],
        };
        const entry = map[event.kind];
        if (!entry) return;
        this.apply(event.realmId, () => {
          (global[entry[0]] as number) += 1;
          if (event.kind === "frog-prince") this.addDay(global.princeDays, StatsService.day(new Date(now)));
          if (event.realmId) this.ensureRealm(event.realmId).counters[entry[1]] += 1;
        });
        return;
      }
      case "usage": {
        const tokens = Math.max(0, event.tokens || 0);
        const usd = Math.max(0, event.usd || 0);
        if (event.total ? tokens <= global.tokens && usd <= global.spendUsd : tokens === 0 && usd === 0) return;
        this.apply(undefined, () => {
          global.tokens = event.total ? Math.max(global.tokens, tokens) : global.tokens + tokens;
          global.spendUsd = event.total ? Math.max(global.spendUsd, usd) : global.spendUsd + usd;
        });
        return;
      }
      case "pomodoro": {
        const completed = event.status === "completed";
        const focusMs = Math.max(0, event.focusMs || 0);
        if (!completed && focusMs <= 0) return;
        this.apply(undefined, () => {
          const day = StatsService.day(new Date(event.endedAt || now));
          if (focusMs > 0) {
            global.pomodoroFocusMinutes += Math.round(focusMs / 60_000);
            this.addDay(global.pomodoroDays, day);
            if (!global.pomodoroKinds.includes(event.kind)) global.pomodoroKinds.push(event.kind);
            if (event.realmId && !global.pomodoroRealms.includes(event.realmId)) global.pomodoroRealms.push(event.realmId);
          }
          if (completed) {
            global.pomodoroSessions += 1;
            if (event.withAgents) global.pomodoroAgentSessions += 1;
          }
        });
        return;
      }
      case "concurrency":
        if (event.n > global.maxConcurrentAgents) this.apply(undefined, () => { global.maxConcurrentAgents = Math.floor(event.n); });
        return;
    }
  }

  /**
   * One-off catch-up for a realm: your commits in the repo plus whatever sessions and usage the caller already knows.
   * Silent (no trophy or level-up events); safe to call on every start.
   */
  async backfillRealm(realmId: string, repoPath: string, extra?: BackfillExtra | (() => Promise<BackfillExtra> | BackfillExtra)) {
    if (this.data.realms[realmId]?.backfilled || this.backfilling.has(realmId)) return;
    this.backfilling.add(realmId);
    try {
      let shas: string[] = [];
      try {
        const email = (await this.git(["config", "user.email"], repoPath)).trim();
        if (email) {
          const out = await this.git(["log", "--all", "--regexp-ignore-case", "-F", `--author=<${email}>`, "--format=%H"], repoPath);
          shas = [...new Set(out.split("\n").map((line) => line.trim()).filter(Boolean))];
        }
      } catch {
        // Not a git repo or no identity: nothing to count.
      }
      const found = typeof extra === "function" ? await extra() : extra;
      this.apply(realmId, () => {
        const realm = this.ensureRealm(realmId);
        const global = this.data.global;
        const known = new Set(realm.shas ?? []);
        const fresh = shas.filter((sha) => !known.has(sha));
        realm.counters.commits += fresh.length;
        global.commitsByMe += fresh.length;
        realm.shas = [...(realm.shas ?? []), ...fresh].slice(-MAX_SHAS);
        realm.backfilledAt = this.options.now?.() ?? Date.now();
        for (const session of found?.sessions ?? []) {
          const key = `${session.harness}:${session.sessionId}`;
          const existing = this.data.sessions[key];
          if (existing && (existing.completed || !session.completed)) continue;
          if (!existing) {
            this.data.sessions[key] = { realmId, completed: false };
            global.agentsSpawned += 1;
            realm.counters.agentsSpawned += 1;
          }
          if (session.completed) {
            this.data.sessions[key].completed = true;
            global.sessionsCompleted += 1;
            realm.counters.sessionsCompleted += 1;
          }
          if (session.ts) this.noteActivity(session.ts, session.harness);
          else if (!global.harnesses.includes(session.harness)) global.harnesses.push(session.harness);
          realm.lastSeen = Math.max(realm.lastSeen, session.ts ?? 0);
        }
        global.tokens = Math.max(global.tokens, found?.tokens ?? 0);
        global.spendUsd = Math.max(global.spendUsd, found?.usd ?? 0);
        realm.backfilled = true;
        this.trimSessions();
      }, true);
    } finally {
      this.backfilling.delete(realmId);
    }
  }

  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.options.debounceMs ?? 1500);
    this.timer.unref?.();
  }

  /** Writes stats.json now (atomically: temp file then rename). */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.queue = this.queue.then(async () => {
      try {
        await mkdir(this.dir, { recursive: true, mode: 0o700 });
        const temporary = `${this.path}.tmp`;
        await writeFile(temporary, JSON.stringify(this.data), { mode: 0o600 });
        await rename(temporary, this.path);
      } catch (error) {
        this.emit("error-write", error);
      }
    });
    return this.queue;
  }
}

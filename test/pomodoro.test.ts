import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  PRESETS, STALE_MS, announcementFor, buildPlan, buildReport, clampConfig, createRun, csvCell, currentStreak, cycleStates, finishRun, formatClock, localDay, mergeAgents,
  POMODORO_MUSIC_PRESETS, cycleMusicPreset, musicLinkForPreset, parseMusicLink, pause, rangeBounds, remainingMs, resume, sanitizeSession, skip, snapshotAgents, tick, toCsv, type PomodoroRun, type RunInput,
} from "../src/pomodoro.js";
import { emptyGlobalStats } from "../src/statsTypes.js";
import { evaluateTrophies } from "../src/trophies.js";
import { StatsService } from "../server/stats/service.js";
import { PomodoroStore, listTracks, trackId, trackPath } from "../server/pomodoro/store.js";

const MIN = 60_000;
const T0 = Date.parse("2026-03-02T09:00:00");
/** Ticks once a second like the UI does, so phases chain without looking stale. */
function play(start: PomodoroRun, from: number, to: number) {
  let run = start;
  const events: ReturnType<typeof tick>["events"] = [];
  for (let at = from; at <= to; at += 1000) {
    const result = tick(run, at);
    run = result.run;
    events.push(...result.events);
  }
  return { run, events };
}

const input = (overrides: Partial<RunInput> = {}): RunInput => ({
  id: "pom-1", name: "Deep work", kind: "work", config: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 3, longBreakEvery: 2 },
  autoStart: true, realmId: "r1", realmName: "Realm", agents: [], ...overrides,
});

test("default music presets include the supplied YouTube links and preserve personal links", () => {
  assert.equal(POMODORO_MUSIC_PRESETS.length, 11);
  for (const preset of POMODORO_MUSIC_PRESETS) assert.equal(parseMusicLink(preset.url)?.provider, "youtube", preset.label);
  const personal = "https://www.youtube.com/watch?v=abcdefghijk";
  assert.equal(musicLinkForPreset("lofi", personal), POMODORO_MUSIC_PRESETS[0].url);
  assert.equal(musicLinkForPreset("custom", personal), personal);
  assert.equal(cycleMusicPreset("lofi", -1), POMODORO_MUSIC_PRESETS.at(-1)?.id);
  assert.equal(cycleMusicPreset("synthwave-sleep", 1), POMODORO_MUSIC_PRESETS[0].id);
  assert.equal(cycleMusicPreset("custom", 1), POMODORO_MUSIC_PRESETS[0].id);
});

test("plan alternates focus and breaks, with a long break every Nth round and no trailing break", () => {
  const plan = buildPlan(input().config);
  assert.deepEqual(plan.map((step) => step.phase), ["focus", "short-break", "focus", "long-break", "focus"]);
  assert.equal(plan[3].durationMs, 15 * MIN);
  assert.equal(plan.at(-1)?.phase, "focus");
  assert.equal(clampConfig({ focusMin: 9999, rounds: 0 }, PRESETS.work).focusMin, 180);
  assert.equal(clampConfig({ rounds: 0 }, PRESETS.work).rounds, 1);
});

test("cycle states mark passed rounds indigo and the current round for a glow", () => {
  assert.deepEqual(cycleStates(4, 2), ["passed", "current", "upcoming", "upcoming"]);
  assert.deepEqual(cycleStates(1, 1), ["current"]);
});

test("the timer counts down, advances phases at exact boundaries and completes", () => {
  let run = createRun(input(), T0);
  assert.equal(remainingMs(run, T0 + 5 * MIN), 20 * MIN);
  let result = tick(run, T0 + 24 * MIN);
  assert.equal(result.events.length, 0);
  result = tick(run, T0 + 26 * MIN);
  assert.deepEqual(result.events.map((event) => event.type), ["phase"]);
  run = result.run;
  assert.equal(run.step, 1);
  assert.equal(run.segmentStartedAt, T0 + 25 * MIN, "the next phase starts when the last one ended, not when we noticed");
  assert.equal(remainingMs(run, T0 + 26 * MIN), 4 * MIN);
  const rest = play(run, T0 + 26 * MIN, T0 + 25 * MIN + 5 * MIN + 25 * MIN + 15 * MIN + 25 * MIN);
  assert.ok(rest.events.some((event) => event.type === "complete"));
  assert.equal(rest.run.finished, true);
});

test("pausing stops the clock and resuming continues from the same place", () => {
  let run = createRun(input(), T0);
  run = pause(run, T0 + 10 * MIN);
  assert.equal(remainingMs(run, T0 + 90 * MIN), 15 * MIN);
  assert.equal(tick(run, T0 + 90 * MIN).events.length, 0);
  run = resume(run, T0 + 100 * MIN);
  assert.equal(remainingMs(run, T0 + 105 * MIN), 10 * MIN);
});

test("a machine that was asleep does not bank hours of focus: the next phase waits for the user", () => {
  const run = createRun(input(), T0);
  const result = tick(run, T0 + 25 * MIN + STALE_MS + 1000);
  assert.equal(result.run.step, 1);
  assert.equal(result.run.waiting, true);
  assert.equal(result.run.segmentStartedAt, null);
  assert.equal(result.events.length, 1);
  const resumed = resume(result.run, T0 + 200 * MIN);
  assert.equal(remainingMs(resumed, T0 + 200 * MIN), 5 * MIN);
});

test("with auto start off, each phase waits to be started", () => {
  const run = createRun(input({ autoStart: false }), T0);
  const result = tick(run, T0 + 25 * MIN);
  assert.equal(result.run.waiting, true);
  assert.equal(result.events[0].type === "phase" && result.events[0].waiting, true);
});

test("a fully run session is completed and counts only completed focus", () => {
  let run = createRun(input({ config: { focusMin: 10, shortBreakMin: 2, longBreakMin: 5, rounds: 2, longBreakEvery: 4 } }), T0);
  run = play(run, T0, T0 + 12 * MIN + 10 * MIN + 1000).run;
  assert.equal(run.finished, true);
  const record = finishRun(run, T0 + 23 * MIN);
  assert.equal(record.status, "completed");
  assert.equal(record.focusMs, 20 * MIN);
  assert.equal(record.breakMs, 2 * MIN);
  assert.equal(record.roundsCompleted, 2);
});

test("abandoning keeps finished focus rounds but marks the session interrupted, with the partial phase excluded", () => {
  let run = createRun(input(), T0);
  run = play(run, T0, T0 + 25 * MIN + 5 * MIN + 10 * MIN).run;
  const record = finishRun(run, T0 + 25 * MIN + 5 * MIN + 10 * MIN);
  assert.equal(record.status, "interrupted");
  assert.equal(record.focusMs, 25 * MIN);
  assert.equal(record.interruptedFocusMs, 10 * MIN);
  assert.equal(record.roundsCompleted, 1);
});

test("skipping a focus phase does not count it, and skipping every phase never yields a completed session", () => {
  let run = createRun(input({ config: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 1, longBreakEvery: 4 } }), T0);
  const result = skip(run, T0 + 3 * MIN);
  assert.equal(result.run.finished, true);
  run = result.run;
  const record = finishRun(run, T0 + 3 * MIN);
  assert.equal(record.status, "interrupted");
  assert.equal(record.focusMs, 0);
  assert.equal(record.interruptedFocusMs, 3 * MIN);
});

test("agent snapshots keep only real agents and no private fields, and merge without duplicates", () => {
  const snapshot = snapshotAgents([
    { kind: "agent", state: "working", sessionId: "s1", name: "Orion", role: "Build", harness: "claude", model: { providerID: "anthropic", id: "sonnet" } },
    { kind: "villager", state: "idle", sessionId: "v", name: "Mara", role: "Baker" },
    { kind: "agent", state: "complete", sessionId: "s2", name: "Done", role: "Plan" },
  ], T0);
  assert.equal(snapshot.length, 1);
  assert.equal(snapshot[0].model, "anthropic/sonnet");
  assert.deepEqual(Object.keys(snapshot[0]).sort(), ["harness", "model", "name", "parentSessionId", "role", "seenAt", "sessionId", "sessionTitle"]);
  const same = mergeAgents(snapshot, snapshot);
  assert.equal(same, snapshot);
  assert.equal(mergeAgents(snapshot, [{ ...snapshot[0], sessionId: "s3" }]).length, 2);
});

test("sanitizeSession rejects junk and clamps what it keeps", () => {
  assert.equal(sanitizeSession(null), null);
  assert.equal(sanitizeSession({ id: "../x", kind: "work", status: "completed", startedAt: 1, endedAt: 2 }), null);
  assert.equal(sanitizeSession({ id: "a", kind: "nope", status: "completed", startedAt: 1, endedAt: 2 }), null);
  assert.equal(sanitizeSession({ id: "a", kind: "work", status: "completed", startedAt: 5, endedAt: 2 }), null);
  const real = finishRun(tick(createRun(input({ agents: [{ sessionId: "s1", name: "Orion", role: "Build", seenAt: T0 }] }), T0), T0 + 25 * MIN).run, T0 + 26 * MIN);
  const clean = sanitizeSession({ ...real, name: `${"x".repeat(500)}\u0007`, focusMs: 9e12, prompt: "secret", agents: [{ ...real.agents[0], prompt: "secret" }] });
  assert.ok(clean);
  assert.equal(clean.name.length, 80);
  assert.equal(clean.focusMs, real.focusMs, "totals are recomputed from the phase log, not trusted");
  assert.equal("prompt" in clean, false);
  assert.equal("prompt" in clean.agents[0], false);
});

test("reports total the period, split by type and agent, and count streaks", () => {
  const make = (id: string, offsetDays: number, kind: "work" | "study", focus: number, withAgent: boolean) => {
    const start = T0 + offsetDays * 86_400_000;
    const run: PomodoroRun = createRun(input({ id, kind, config: { focusMin: focus, shortBreakMin: 5, longBreakMin: 15, rounds: 1, longBreakEvery: 4 }, agents: withAgent ? [{ sessionId: "s1", name: "Orion", role: "Build", model: "x/y", seenAt: start }] : [] }), start);
    return finishRun(tick(run, start + focus * MIN).run, start + focus * MIN);
  };
  const sessions = [make("a", 0, "work", 25, true), make("b", 1, "study", 60, false), make("c", 2, "work", 25, true)];
  const report = buildReport(sessions, "week", new Date(T0), new Date(T0 + 2 * 86_400_000));
  assert.equal(report.sessions, 3);
  assert.equal(report.focusMs, 110 * MIN);
  assert.equal(report.byDay.length, 7);
  assert.equal(report.byKind[0].kind, "study");
  assert.equal(report.byKind.find((item) => item.kind === "study")?.focusMs, 60 * MIN);
  assert.equal(report.byAgent[0].name, "Orion");
  assert.equal(report.byAgent[0].sessions, 2);
  assert.equal(report.withAgents, 2);
  assert.equal(report.streak, 3);
  assert.equal(buildReport(sessions, "day", new Date(T0)).sessions, 1);
  const bounds = rangeBounds("week", new Date("2026-03-04T10:00:00"));
  assert.equal(bounds.days[0], "2026-03-02", "weeks start on Monday");
  assert.equal(rangeBounds("month", new Date("2026-02-10T10:00:00")).days.length, 28);
});

test("streak survives an evening off but not a missed day", () => {
  const today = new Date("2026-03-10T20:00:00");
  assert.equal(currentStreak(["2026-03-08", "2026-03-09"], today), 2);
  assert.equal(currentStreak(["2026-03-07", "2026-03-09"], today), 1);
  assert.equal(currentStreak([], today), 0);
});

test("CSV quotes cells and defuses spreadsheet formulas", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvCell("+1"), "'+1");
  const run = tick(createRun(input({ name: "=HYPERLINK(\"x\")" }), T0), T0 + 25 * MIN).run;
  const csv = toCsv([finishRun(run, T0 + 26 * MIN)]);
  assert.ok(csv.split("\n")[1].includes("'=HYPERLINK"));
});

test("clock formatting and announcements", () => {
  assert.equal(formatClock(25 * MIN), "25:00");
  assert.equal(formatClock(1), "00:01");
  assert.equal(formatClock(61 * MIN), "1:01:00");
  const run = createRun(input(), T0);
  assert.match(announcementFor({ type: "phase", from: "focus", to: "short-break", round: 1, at: T0, waiting: false }, run).text, /short break: 5 minutes/i);
  assert.equal(announcementFor({ type: "complete", at: T0 }, run).tone, "done");
  assert.equal(localDay(new Date("2026-03-02T23:59:00")), "2026-03-02");
});

test("music links accept only YouTube and Spotify over https", () => {
  assert.equal(parseMusicLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.provider, "youtube");
  assert.match(parseMusicLink("https://youtu.be/dQw4w9WgXcQ")!.embedUrl, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.equal(parseMusicLink("https://www.youtube.com/playlist?list=PLabcdefghijk")?.provider, "youtube");
  assert.equal(parseMusicLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x")?.embedUrl, "https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M");
  assert.equal(parseMusicLink("http://www.youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseMusicLink("https://evil.example/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseMusicLink("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseMusicLink("javascript:alert(1)"), null);
});

test("focus trophies track completed sessions, hours, streaks, types, agents and realms", () => {
  const stats = emptyGlobalStats();
  assert.ok(evaluateTrophies(stats).filter((item) => item.category === "Focus").every((item) => item.tier === null));
  Object.assign(stats, { pomodoroSessions: 10, pomodoroFocusMinutes: 300, pomodoroDays: ["2026-03-01", "2026-03-02", "2026-03-03"], pomodoroKinds: ["work", "study"], pomodoroAgentSessions: 1, pomodoroRealms: ["a", "b"] });
  const tiers = Object.fromEntries(evaluateTrophies(stats).filter((item) => item.category === "Focus").map((item) => [item.id, item.tier]));
  assert.deepEqual(tiers, {
    "focus-first-bell": "silver", "focus-deep": "bronze", "focus-rhythm": "bronze", "focus-chronicler": "bronze", "focus-party": "bronze", "focus-keeper": "bronze",
  });
});

test("stats record completed sessions once and count interrupted focus time without a completed session", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitkeep-pom-stats-"));
  const stats = new StatsService({ dir, debounceMs: 10 });
  stats.record({ type: "pomodoro", status: "completed", kind: "work", focusMs: 50 * MIN, endedAt: T0, withAgents: true, realmId: "r1" });
  stats.record({ type: "pomodoro", status: "interrupted", kind: "study", focusMs: 25 * MIN, endedAt: T0 + 86_400_000, withAgents: false });
  stats.record({ type: "pomodoro", status: "interrupted", kind: "reading", focusMs: 0, endedAt: T0, withAgents: false });
  const { global } = stats.snapshot();
  assert.equal(global.pomodoroSessions, 1);
  assert.equal(global.pomodoroFocusMinutes, 75);
  assert.equal(global.pomodoroAgentSessions, 1);
  assert.deepEqual(global.pomodoroKinds, ["work", "study"]);
  assert.deepEqual(global.pomodoroRealms, ["r1"]);
  assert.equal(global.pomodoroDays.length, 2);
});

test("the session store persists, never double-saves an id, and edits safely", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitkeep-pom-"));
  const store = await new PomodoroStore({ dir }).load();
  const record = finishRun(tick(createRun(input(), T0), T0 + 25 * MIN).run, T0 + 26 * MIN);
  assert.equal((await store.add(record)).created, true);
  assert.equal((await store.add(record)).created, false);
  await store.update(record.id, { name: "  Renamed\u0000  ", notes: "n" });
  const reloaded = await new PomodoroStore({ dir }).load();
  assert.equal(reloaded.list().length, 1);
  assert.equal(reloaded.list()[0].name, "Renamed");
  assert.equal(await reloaded.remove(record.id), true);
  assert.equal(reloaded.list().length, 0);
});

test("the music folder lists audio only and refuses paths outside it", async () => {
  const root = await mkdtemp(join(tmpdir(), "gitkeep-music-"));
  await mkdir(join(root, "album"));
  await writeFile(join(root, "a.mp3"), "x");
  await writeFile(join(root, "album", "b.ogg"), "x");
  await writeFile(join(root, "notes.txt"), "x");
  await writeFile(join(root, ".hidden.mp3"), "x");
  const outside = join(root, "..", `outside-${Date.now()}.mp3`);
  await writeFile(outside, "x");
  const tracks = await listTracks(root);
  assert.deepEqual(tracks.map((track) => track.name), ["a", "album / b"]);
  assert.ok(await trackPath(root, tracks[0].id));
  assert.equal(await trackPath(root, trackId("../" + outside.split("/").pop())), null);
  assert.equal(await trackPath(root, trackId("notes.txt")), null);
  assert.equal(await trackPath(root, trackId("/etc/passwd")), null);
});

test("agent session titles are recorded and the CSV exports session ids", () => {
  const seen = snapshotAgents([{ kind: "agent", state: "working", sessionId: "ses_abc", name: "Agent abc", role: "build", sessionTitle: "Fix login" }], T0);
  assert.equal(seen[0].sessionTitle, "Fix login");
  const late = mergeAgents(snapshotAgents([{ kind: "agent", state: "working", sessionId: "ses_abc", name: "Agent abc", role: "build" }], T0), seen);
  assert.equal(late[0].sessionTitle, "Fix login");
  const run = tick(createRun(input(), T0), T0 + 25 * MIN).run;
  const csv = toCsv([{ ...finishRun(run, T0 + 26 * MIN), agents: seen }]);
  const [header, row] = csv.split("\n");
  assert.ok(header.includes("agent_session_ids"));
  assert.ok(row.includes("ses_abc") && row.includes('"Fix login"'));
});

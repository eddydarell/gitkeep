import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { levelInfo, MAX_LEVEL, UNLOCKS, XP_TABLE, effectsAt, unlocksAt, xpForLevel } from "../src/progression.js";
import { emptyGlobalStats } from "../src/statsTypes.js";
import { evaluateTrophies, longestStreak, newlyEarned } from "../src/trophies.js";
import { StatsService } from "../server/stats/service.js";

const tmp = () => mkdtemp(join(tmpdir(), "gitkeep-stats-"));

test("level curve is monotonic and levelInfo is consistent", () => {
  assert.equal(xpForLevel(1), 0);
  for (let level = 2; level <= MAX_LEVEL; level += 1) assert.ok(xpForLevel(level) > xpForLevel(level - 1));
  assert.equal(levelInfo(0).level, 1);
  assert.equal(levelInfo(xpForLevel(5)).level, 5);
  assert.equal(levelInfo(xpForLevel(5) - 1).level, 4);
  const info = levelInfo(xpForLevel(3) + 10);
  assert.equal(info.xpInto, 10);
  assert.equal(info.xpNeeded, xpForLevel(4) - xpForLevel(3));
  assert.equal(levelInfo(1e9).level, MAX_LEVEL);
  assert.equal(levelInfo(1e9).maxed, true);
  assert.equal(XP_TABLE.dragonSlain, 40);
});

test("unlock table is consistent", () => {
  const ids = new Set<string>();
  for (const unlock of UNLOCKS) {
    assert.ok(unlock.level >= 2 && unlock.level <= MAX_LEVEL);
    assert.ok(!ids.has(unlock.id), `duplicate ${unlock.id}`);
    ids.add(unlock.id);
    assert.ok(unlock.label);
  }
  assert.ok(unlocksAt(10).some((unlock) => unlock.kind === "defender"));
  const high = effectsAt(MAX_LEVEL);
  assert.ok(high.villagers > 0 && high.extraGuards > 0 && high.defenderStrength > 1);
  assert.equal(effectsAt(1).defenderStrength, 1);
});

test("trophy tiers evaluate and newlyEarned reports crossings", () => {
  const stats = emptyGlobalStats();
  const first = evaluateTrophies(stats);
  assert.ok(first.every((item) => item.tier === null));
  stats.agentsSpawned = 10;
  const second = evaluateTrophies(stats);
  const spawned = second.find((item) => item.id === "agents-spawned")!;
  assert.equal(spawned.tier, "silver");
  assert.equal(spawned.next, 50);
  assert.equal(spawned.nextTier, "gold");
  const earned = newlyEarned(first, second);
  assert.deepEqual(earned.map((item) => item.trophy.id), ["agents-spawned"]);
  assert.equal(earned[0].tier, "silver");
  assert.deepEqual(newlyEarned(second, second), []);
  stats.agentsSpawned = 100;
  assert.equal(evaluateTrophies(stats).find((item) => item.id === "agents-spawned")!.tier, "platinum");
});

test("streak finds the longest run of consecutive days", () => {
  assert.equal(longestStreak([]), 0);
  assert.equal(longestStreak(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-05", "2026-01-06"]), 3);
  assert.equal(longestStreak(["2026-02-28", "2026-03-01"]), 2);
});

test("stats service dedupes sessions and persists across restarts", async () => {
  const dir = await tmp();
  const stats = new StatsService({ dir, debounceMs: 10, realmForCwd: (cwd) => (cwd === "/repo" ? "r1" : null) });
  const spawn = { type: "activity", harness: "opencode", sessionId: "s1", cwd: "/repo", kind: "spawn", ts: Date.parse("2026-03-07T02:00:00") } as const;
  stats.record(spawn);
  stats.record(spawn);
  stats.record({ ...spawn, kind: "tool" });
  stats.record({ ...spawn, kind: "complete" });
  stats.record({ ...spawn, kind: "complete" });
  stats.record({ ...spawn, harness: "claude", sessionId: "s2", cwd: "/elsewhere" });
  stats.record({ type: "pr", kind: "merged", id: 1 });
  stats.record({ type: "scene", kind: "dragon-slain", realmId: "r1" });
  stats.record({ type: "concurrency", n: 5 });
  stats.record({ type: "usage", tokens: 100, usd: 0.5 });
  const { global, realms } = stats.snapshot();
  assert.equal(global.agentsSpawned, 2);
  assert.equal(global.sessionsCompleted, 1);
  assert.deepEqual(global.harnesses.sort(), ["claude", "opencode"]);
  assert.equal(global.maxConcurrentAgents, 5);
  assert.equal(global.nightDays.length, 1);
  assert.equal(global.weekendDays.length, 1);
  assert.equal(realms.r1.xp, XP_TABLE.agentSpawned + XP_TABLE.sessionCompleted + XP_TABLE.dragonSlain);
  await stats.flush();
  const reloaded = await new StatsService({ dir }).load();
  assert.deepEqual(reloaded.snapshot().global, global);
  reloaded.record(spawn);
  assert.equal(reloaded.snapshot().global.agentsSpawned, 2);
  assert.ok((await readFile(join(dir, "stats.json"), "utf8")).includes("opencode:s1"));
});

test("stats service emits trophy and level-up events", () => {
  const stats = new StatsService({ dir: "/nonexistent-unused", debounceMs: 60_000 });
  const trophies: string[] = [];
  const levels: number[] = [];
  stats.on("trophy", (earned) => trophies.push(earned.trophy.id));
  stats.on("levelUp", (event) => levels.push(event.level));
  for (let index = 0; index < 8; index += 1) stats.record({ type: "pr", kind: "merged", id: index, realmId: "r" });
  assert.ok(trophies.includes("prs"));
  assert.ok(levels.length > 0 && levels[0] === 2);
});

test("backfill counts your commits once, with a mocked git runner", async () => {
  const dir = await tmp();
  const calls: string[][] = [];
  const git = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "config") return "me@example.com\n";
    return "aaa\nbbb\nccc\n";
  };
  const stats = new StatsService({ dir, git, debounceMs: 60_000 });
  const trophies: string[] = [];
  stats.on("trophy", (earned) => trophies.push(earned.trophy.id));
  await stats.backfillRealm("r1", "/repo", { sessions: [{ harness: "opencode", sessionId: "old", completed: true }], tokens: 5000, usd: 2 });
  await stats.backfillRealm("r1", "/repo");
  assert.equal(calls.filter((args) => args[0] === "log").length, 1);
  assert.ok(calls.some((args) => args.some((arg) => arg.includes("me@example.com"))));
  const { global, realms } = stats.snapshot();
  assert.equal(global.commitsByMe, 3);
  assert.equal(global.agentsSpawned, 1);
  assert.equal(global.sessionsCompleted, 1);
  assert.equal(global.tokens, 5000);
  assert.equal(realms.r1.backfilled, true);
  assert.equal(realms.r1.xp, 3 * XP_TABLE.commit + XP_TABLE.agentSpawned + XP_TABLE.sessionCompleted);
  assert.deepEqual(trophies, []);
  stats.record({ type: "commit", realmId: "r1", sha: "aaa", ts: Date.now() + 1000 });
  stats.record({ type: "commit", realmId: "r1", sha: "ddd", ts: Date.now() + 1000 });
  stats.record({ type: "commit", realmId: "r1", sha: "ddd", ts: Date.now() + 1000 });
  assert.equal(stats.snapshot().global.commitsByMe, 4);
  stats.record({ type: "activity", harness: "opencode", sessionId: "old", kind: "spawn", ts: Date.now(), realmId: "r1" });
  assert.equal(stats.snapshot().global.agentsSpawned, 1);
});

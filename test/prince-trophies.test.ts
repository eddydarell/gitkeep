import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyGlobalStats } from "../src/statsTypes.js";
import { evaluateTrophies, TROPHIES } from "../src/trophies.js";
import { StatsService } from "../server/stats/service.js";

test("freeing a frog prince counts globally and per realm, and unlocks its trophies", async () => {
  const stats = new StatsService({ dir: await mkdtemp(join(tmpdir(), "gitkeep-prince-")), debounceMs: 60_000, now: () => Date.parse("2026-06-02T10:00:00") });
  const earned: Array<[string, string]> = [];
  stats.on("trophy", ({ trophy, tier }) => earned.push([trophy.id, tier]));
  stats.record({ type: "scene", kind: "frog-prince", realmId: "r1" });
  const { global, realms } = stats.snapshot();
  assert.equal(global.princesFound, 1);
  assert.deepEqual(global.princeDays, ["2026-06-02"]);
  assert.equal(realms.r1.counters.princesFound, 1);
  assert.deepEqual(earned, [["frog-prince", "bronze"]]);
  stats.record({ type: "scene", kind: "frog-prince", realmId: "r1" });
  assert.deepEqual(stats.snapshot().global.princeDays, ["2026-06-02"], "the same day is only counted once");
  assert.equal(stats.snapshot().global.princesFound, 2);
});

test("the prince trophies have ascending tiers and read the new counters", () => {
  const stats = emptyGlobalStats();
  stats.princesFound = 10;
  stats.princeDays = ["2026-06-01", "2026-06-02"];
  const byId = new Map(evaluateTrophies(stats).map((item) => [item.id, item]));
  assert.equal(byId.get("frog-prince")?.tier, "gold");
  assert.equal(byId.get("frog-prince-days")?.tier, "bronze");
  for (const id of ["frog-prince", "frog-prince-days"]) {
    const { thresholds } = TROPHIES.find((item) => item.id === id)!;
    assert.deepEqual([...thresholds], [...thresholds].sort((a, b) => a - b));
  }
});

test("stats saved before the prince existed still load", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gitkeep-prince-old-"));
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(dir, "stats.json"), JSON.stringify({ version: 1, global: { agentsSpawned: 3 }, realms: { r1: { xp: 0, counters: { commits: 2 }, lastSeen: 0, backfilled: true } }, sessions: {} }));
  const stats = await new StatsService({ dir, debounceMs: 60_000 }).load();
  const snapshot = stats.snapshot();
  assert.equal(snapshot.global.agentsSpawned, 3);
  assert.equal(snapshot.global.princesFound, 0);
  assert.deepEqual(snapshot.global.princeDays, []);
  assert.equal(snapshot.realms.r1.counters.princesFound, 0);
});

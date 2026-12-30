import assert from "node:assert/strict";
import { test } from "node:test";
import { lyricsFrequency, scheduleLyrics } from "../src/lyricsSchedule.js";
import { fetchLyrics, type SpotifyTrack } from "../src/spotify.js";

test("lyrics are off by default and unknown settings are disabled", () => {
  assert.equal(lyricsFrequency(null), "off");
  assert.equal(lyricsFrequency("invalid"), "off");
  assert.equal(lyricsFrequency("sometimes"), "sometimes");
  assert.equal(lyricsFrequency("often"), "often");
});

test("off schedules no lookups", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  scheduleLyrics("off", () => calls++);
  t.mock.timers.tick(60 * 60_000);
  assert.equal(calls, 0);
});

for (const [frequency, min, max] of [["sometimes", 5, 10], ["often", 2, 5]] as const) {
  test(`${frequency} fetches at newly randomized intervals and stops on cleanup`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const random = t.mock.method(Math, "random", () => 0);
    const fetched: string[] = [];
    let current = "first";
    const stop = scheduleLyrics(frequency, () => fetched.push(current));
    t.mock.timers.tick(min * 60_000 - 1);
    assert.deepEqual(fetched, []);
    current = "second";
    random.mock.mockImplementation(() => 0.999999);
    t.mock.timers.tick(1);
    assert.deepEqual(fetched, ["second"]);
    t.mock.timers.tick((max - 1) * 60_000);
    assert.equal(fetched.length, 1);
    t.mock.timers.tick(60_000);
    assert.deepEqual(fetched, ["second", "second"]);
    stop();
    t.mock.timers.tick(max * 60_000);
    assert.equal(fetched.length, 2);
  });
}

test("an in-flight lyrics request can be aborted", async (t) => {
  const controller = new AbortController();
  const track: SpotifyTrack = { uri: "song", name: "Song", duration_ms: 1000, artists: [{ name: "Artist" }] };
  t.mock.method(globalThis, "fetch", (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  }));
  const result = fetchLyrics(track, controller.signal);
  controller.abort();
  assert.equal(await result, null);
});

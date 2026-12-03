import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { LyricsService, cleanTitle } from "../server/spotify/lyrics.js";
import { buildParagraphs, paragraphIndexAt, parseLrc } from "../src/lyrics.js";
import { spotifyUriFromLink } from "../src/spotify.js";
import { Priestess, PRIESTESS_ID, bubbleMs, livePosition, type MusicSceneState } from "../src/scene/world/Priestess.js";

const SYNCED = [
  "[00:10.00] Line one", "[00:13.00] Line two", "[00:16.00] Line three", "[00:19.00] Line four", "[00:22.00] Line five",
  "[00:25.00] ", "[00:40.00] Chorus a", "[00:43.00] Chorus b",
].join("\n");

test("LRC lines are parsed with their times", () => {
  const lines = parseLrc("[ti:Song]\n[01:02.50] Hello <00:03.00>there\n[00:01.5][00:09] Twice");
  assert.deepEqual(lines.map((line) => [line.timeMs, line.text]), [[1500, "Twice"], [9000, "Twice"], [62500, "Hello there"]]);
});

test("synced lyrics become stanzas split on blank lines, pauses and four lines", () => {
  const paragraphs = buildParagraphs({ synced: SYNCED, plain: null, instrumental: false }, 60_000);
  assert.deepEqual(paragraphs.map((p) => p.text), ["Line one\nLine two\nLine three\nLine four", "Line five", "Chorus a\nChorus b"]);
  assert.equal(paragraphs[0].startMs, 10_000);
  assert.equal(paragraphs[1].startMs, 22_000);
  assert.ok(paragraphs[0].endMs <= paragraphs[1].startMs);
});

test("plain lyrics are chunked and spread over the song", () => {
  const plain = "a\nb\n\nc\nd\ne\nf\ng\nh";
  const paragraphs = buildParagraphs({ synced: null, plain, instrumental: false }, 100_000);
  assert.deepEqual(paragraphs.map((p) => p.text.split("\n").length), [2, 4, 2]);
  assert.ok(paragraphs[0].startMs > 0 && paragraphs[2].startMs > paragraphs[1].startMs);
  assert.deepEqual(buildParagraphs({ synced: null, plain: "x", instrumental: true }, 1000), []);
  assert.deepEqual(buildParagraphs(null, 1000), []);
});

test("the current stanza follows the playback position", () => {
  const paragraphs = buildParagraphs({ synced: SYNCED, plain: null, instrumental: false }, 60_000);
  assert.equal(paragraphIndexAt(paragraphs, 5000), -1);
  assert.equal(paragraphIndexAt(paragraphs, 15_000), 0);
  assert.equal(paragraphIndexAt(paragraphs, 41_000), 2);
  assert.equal(livePosition({ playing: true, positionMs: 1000, stamp: 5000 }, 7500), 3500);
  assert.equal(livePosition({ playing: false, positionMs: 1000, stamp: 5000 }, 7500), 1000);
  assert.equal(bubbleMs(paragraphs, 0, 10_000), 12_000);
  assert.equal(bubbleMs(paragraphs, 1, 22_000), 3500);
});

test("Spotify links become URIs", () => {
  assert.equal(spotifyUriFromLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"), "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M");
  assert.equal(spotifyUriFromLink("https://open.spotify.com/intl-sv/album/4aawyAB9vmqN3uQ7FjRGTy"), "spotify:album:4aawyAB9vmqN3uQ7FjRGTy");
  assert.equal(spotifyUriFromLink("spotify:track:3vkQ5DAB1qQMYO4Mr9zJN6"), "spotify:track:3vkQ5DAB1qQMYO4Mr9zJN6");
  assert.equal(spotifyUriFromLink("https://evil.example/playlist/37i9dQZF1DXcBWIGoYBM5M"), null);
  assert.equal(spotifyUriFromLink("https://open.spotify.com/show/37i9dQZF1DXcBWIGoYBM5M"), null);
});

test("lyrics lookups clean titles, fall back to search and cache", async () => {
  assert.equal(cleanTitle("Dancing Queen - 2011 Remaster"), "Dancing Queen");
  assert.equal(cleanTitle("Song (feat. Someone)"), "Song");
  const urls: string[] = [];
  const service = new LyricsService(async (url) => {
    urls.push(url);
    if (url.includes("/get?")) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify([{ duration: 400, plainLyrics: "far" }, { duration: 231, syncedLyrics: "[00:01.00] hi", plainLyrics: "hi" }]), { status: 200 });
  });
  const found = await service.find({ track: "Dancing Queen - Remastered", artist: "ABBA", durationSec: 230 });
  assert.equal(found?.synced, "[00:01.00] hi");
  assert.match(urls[0], /track_name=Dancing\+Queen&/);
  await service.find({ track: "Dancing Queen - Remastered", artist: "ABBA", durationSec: 230 });
  assert.equal(urls.length, 2);
  const offline = new LyricsService(async () => { throw new Error("down"); });
  assert.equal(await offline.find({ track: "x", artist: "y" }), null);
});


function fakeWorld() {
  const said: string[] = [];
  const routes: string[] = [];
  const removed: string[] = [];
  let clock = 0;
  let attack = false;
  const clicks: Array<(click: { actor: { id: string } | null }) => boolean> = [];
  const actors = new Map<string, any>();
  const ctx: any = {
    actors, center: { x: 0, z: 0 }, now: () => clock, random: () => 0.5, landmark: () => ({ x: 5, z: 5 }),
    get underAttack() { return attack; },
    nav: { bestCellNear: (x: number, z: number) => ({ x, z }), groundAt: () => 0 },
    loco: {
      occupied: () => false, stop: (actor: any) => { actor.moving = false; }, freeSpot: (spot: any) => spot,
      route: (_actor: any, spot: any, options: any) => { routes.push(`${options?.speed}:${spot.x},${spot.z}`); return true; },
    },
    sparks: { burst: () => undefined, emit: () => undefined },
    onClick: (handler: any) => { clicks.push(handler); },
    say: (_actor: any, text: string) => { said.push(text); },
    spawn: (agent: any, options: any) => {
      const actor = { id: agent.id, mode: options.mode, fadeTarget: 1, disposed: false, moving: false, rig: null, faceTarget: null,
        object: new THREE.Group(), tilt: new THREE.Group(), species: { radius: 0.3 } };
      actors.set(agent.id, actor);
      return actor;
    },
    remove: (actor: any) => { removed.push(actor.id); actor.disposed = true; actors.delete(actor.id); },
  };
  return {
    ctx, said, routes, removed, clicks, actors,
    tick: (seconds: number, step = 0.5) => ({ run: (priestess: Priestess) => { for (let t = 0; t < seconds; t += step) { clock += step; priestess.update(step, clock); } } }),
    setAttack: (value: boolean) => { attack = value; },
  };
}

const song = (playing: boolean, lines: MusicSceneState["lines"] = null): MusicSceneState => ({ uri: "spotify:track:abc", playing, positionMs: 12_000, stamp: Date.now(), lines });

test("the priestess appears while music plays and leaves when it stops", () => {
  const world = fakeWorld();
  let opened = 0;
  const priestess = new Priestess(world.ctx, () => ({ x: 5, z: 5 }), () => { opened += 1; }, () => ({ x: 9, z: 9 }));
  world.tick(5).run(priestess);
  assert.equal(world.actors.size, 0);
  priestess.setMusic(song(true));
  world.tick(5).run(priestess);
  assert.ok(world.actors.has(PRIESTESS_ID));
  assert.equal(world.clicks[0]({ actor: { id: PRIESTESS_ID } }), true);
  assert.equal(world.clicks[0]({ actor: { id: "someone" } }), false);
  assert.equal(opened, 1);
  priestess.setMusic(song(false));
  world.tick(10).run(priestess);
  assert.deepEqual(world.removed, [PRIESTESS_ID]);
});

test("she sings the lyrics a stanza at a time", () => {
  const world = fakeWorld();
  const priestess = new Priestess(world.ctx, () => ({ x: 5, z: 5 }), () => undefined, () => null);
  const lines = [{ startMs: 0, endMs: 20_000, text: "first\nstanza" }, { startMs: 20_000, endMs: 40_000, text: "second" }];
  priestess.setMusic(song(true, lines));
  world.tick(4).run(priestess);
  assert.deepEqual(world.said, ["first\nstanza"]);
  priestess.setMusic({ ...song(true, lines), positionMs: 25_000, stamp: Date.now() });
  world.tick(1).run(priestess);
  assert.deepEqual(world.said, ["first\nstanza", "second"]);
});

test("she raises the alarm and runs for the chapel when the village is attacked, then returns", () => {
  const world = fakeWorld();
  const priestess = new Priestess(world.ctx, () => ({ x: 5, z: 5 }), () => undefined, () => ({ x: 9, z: 9 }));
  priestess.setMusic(song(true));
  world.tick(3).run(priestess);
  world.setAttack(true);
  world.tick(3).run(priestess);
  assert.equal(world.said.length, 1);
  assert.ok(world.routes.some((route) => route.startsWith("run:9,9")));
  world.setAttack(false);
  world.actors.get(PRIESTESS_ID).object.position.set(9, 0, 9);
  world.tick(4).run(priestess);
  assert.equal(world.said.length, 2);
  assert.ok(world.routes.some((route) => route.startsWith("walk:")));
});

test("after a scare she walks back and picks the song up again", () => {
  const world = fakeWorld();
  const priestess = new Priestess(world.ctx, () => ({ x: 5, z: 5 }), () => undefined, () => ({ x: 9, z: 9 }));
  const lines = [{ startMs: 0, endMs: 600_000, text: "la la la" }];
  priestess.setMusic(song(true, lines));
  world.tick(3).run(priestess);
  assert.deepEqual(world.said, ["la la la"]);
  world.setAttack(true);
  world.tick(3).run(priestess);
  world.setAttack(false);
  world.tick(1).run(priestess);
  const actor = world.actors.get(PRIESTESS_ID);
  actor.object.position.set(5 + Math.cos(-Math.PI / 4) * 1.7, 0, 5 + Math.sin(-Math.PI / 4) * 1.7);
  world.tick(4).run(priestess);
  assert.equal(world.said.filter((line) => line === "la la la").length, 2);
  assert.ok(actor.extraPose);
});

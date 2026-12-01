import test from "node:test";
import assert from "node:assert/strict";
import { buildBalladInput } from "../server/ballad/input.js";
import { templateBallad } from "../server/ballad/template.js";
import { buildPrompt, parseBalladLines } from "../server/ballad/llm.js";
import { generate, listModels, type FetchLike } from "../server/ballad/ollama.js";
import { BalladService } from "../server/ballad/service.js";
import type { Agent, ChronicleEntry } from "../src/types.js";

const now = Date.now();
const entry = (over: Partial<ChronicleEntry>): ChronicleEntry => ({ id: "1", at: new Date(now - 1000).toISOString(), sessionId: "s1", agentName: "Ada", state: "working", villageId: "v", summary: "tool called", ...over });
const agent = { id: "a", name: "Ada", role: "Fix login", state: "complete", sessionId: "s1", kind: "agent", color: "#fff" } as Agent;
const input = buildBalladInput(
  [entry({ toolName: "edit", activity: "editing" }), entry({ id: "2", summary: "execution failed", state: "complete" }), entry({ id: "3", at: new Date(now - 9e9).toISOString(), sessionId: "old" })],
  [agent], null, now - 3600_000, { realm: "Gitkeep", commitSubjects: ["feat: add bard"], now },
);

test("input excludes old entries and has no extra fields", () => {
  assert.equal(input.sessions.length, 1);
  assert.equal(input.counts.tools.editing, 1);
  assert.equal(input.counts.failures, 1);
  assert.deepEqual(Object.keys(input).sort(), ["commits", "counts", "realm", "sessions", "window"]);
});

test("template respects line constraints", () => {
  for (let i = 0; i < 50; i++) {
    for (const data of [input, buildBalladInput([], [], null, 0, { now })]) {
      const lines = templateBallad(data, Math.random);
      assert.ok(lines.length >= 4 && lines.length <= 10, String(lines.length));
      lines.forEach((l) => assert.ok(l.length > 0 && l.length <= 60, l));
    }
  }
});

test("prompt contains only whitelisted data", () => {
  const prompt = buildPrompt(input);
  const json = JSON.parse(prompt.split("\n").at(-1)!);
  assert.deepEqual(Object.keys(json).sort(), ["commits", "failures", "filesChanged", "raidsRepelled", "realm", "sessions", "sessionsFinished", "tools"]);
  assert.deepEqual(Object.keys(json.sessions[0]).sort(), ["agent", "harness", "outcome", "title"]);
  assert.match(prompt, /no markdown/i);
});

test("parseBalladLines sanitizes", () => {
  const lines = parseBalladLines("```x```\n1. **Hark**, \"the bells\"\n- a line\n\n# Title\n" + "word ".repeat(30) + "\n" + Array(20).fill("x").join("\n"));
  assert.equal(lines[0], "Hark, the bells");
  assert.equal(lines[1], "a line");
  assert.ok(lines.length <= 10);
  lines.forEach((l) => assert.ok(l.length <= 60 && !/[*`#]/.test(l)));
});

const mock = (body: unknown, ok = true): FetchLike => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });

test("listModels filters embeddings", async () => {
  const r = await listModels({ fetchImpl: mock({ models: [
    { name: "llama3:8b", size: 5e9, details: { family: "llama" } },
    { name: "nomic-embed-text", details: { family: "nomic-bert" } },
    { name: "bge", details: { family: "bert" } },
    { name: "llava:7b", capabilities: ["completion", "vision"] },
  ] }) });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.models.map((m) => m.name), ["llama3:8b", "llava:7b"]);
});

test("ollama never throws", async () => {
  const boom: FetchLike = async () => { throw new Error("ECONNREFUSED"); };
  assert.deepEqual(await listModels({ fetchImpl: boom }), { ok: false, reason: "ECONNREFUSED" });
  assert.equal((await generate("m", "p", { fetchImpl: mock({}, false) })).ok, false);
  const r = await generate("m", "p", { fetchImpl: mock({ response: " hi " }) });
  assert.deepEqual(r, { ok: true, text: "hi" });
});

test("service uses ollama then falls back and caches", async () => {
  let calls = 0;
  const svc = new BalladService({ generate: async () => { calls++; return { ok: true, text: "a\nb\nc\nd\ne\nf" }; } });
  const b = await svc.compose({ realmId: "v", input, model: "m" });
  assert.equal(b.source, "ollama");
  await svc.compose({ realmId: "v", input, model: "m" });
  assert.equal(calls, 1);
  const fallback = new BalladService({ generate: async () => ({ ok: false, reason: "x" }) });
  const t = await fallback.compose({ realmId: "v", input, model: "m" });
  assert.equal(t.source, "template");
  assert.equal(t.coverage.sessions[0].agent, "Ada");
});

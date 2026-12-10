import assert from "node:assert/strict";
import { test } from "node:test";
import { extractFailureContext } from "../server/failure-context.js";
import { parseGraveRecords } from "../src/scene/world/graveRecords.js";
import { interpretEvent } from "../server/events.js";

test("captures the last prompt and assistant text before failure, not reasoning, tools, or later messages", () => {
  const messages = [
    { type: "user", time: { created: 1 }, text: "old" },
    { type: "assistant", time: { created: 2 }, content: [{ type: "text", text: "old answer" }] },
    { type: "user", time: { created: 3 }, text: "fix this" },
    { type: "assistant", time: { created: 4 }, content: [{ type: "reasoning", text: "private" }, { type: "text", text: "trying" }, { type: "tool", input: { token: "secret" } }] },
    { type: "user", time: { created: 6 }, text: "later" },
  ];
  const result = extractFailureContext(messages, { type: "network", message: "connection failed", status: 503, response: { body: "secret" } }, 5);
  assert.deepEqual(result, { prompt: "fix this", responses: ["trying"], error: { type: "network", message: "connection failed", status: 503 } });
  assert.deepEqual(extractFailureContext([], {}, 5), { prompt: undefined, responses: [], error: undefined });
});

test("limits excerpts and preserves them in grave storage", () => {
  const context = extractFailureContext([{ type: "user", time: { created: 1 }, text: "x".repeat(9000) },
    ...Array.from({ length: 5 }, (_, i) => ({ type: "assistant", time: { created: i + 2 }, content: [{ type: "text", text: `${i}`.repeat(5000) }] }))], {}, 10);
  assert.equal(context.prompt?.length, 8000);
  assert.equal(context.responses.length, 3);
  assert.equal(context.responses[0].length, 4000);
  const graves = parseGraveRecords(JSON.stringify({ v: [{ id: "g", slot: 0, failedAt: 1, failureContext: context }] }));
  assert.deepEqual(graves.v[0].failureContext?.responses, context.responses);
});

test("execution failures produce an outcome", () => {
  assert.equal(interpretEvent({ type: "session.execution.failed", data: { sessionID: "s", error: { message: "out of memory" } } }, new Map())?.outcome, "failure");
});

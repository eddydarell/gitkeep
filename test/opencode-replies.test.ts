import assert from "node:assert/strict";
import test from "node:test";
import { cancelOpenCodeForm, replyToForm, replyToPermission } from "../server/opencode.js";

test("form replies and rejection validate against the session's pending forms", async () => {
  const calls: unknown[] = [];
  const source = {
    session: { form: {
      list: async (input: unknown) => { calls.push(["list", input]); return [{ id: "form-1", sessionID: "session-1" }]; },
      reply: async (input: unknown) => { calls.push(["reply", input]); },
      cancel: async (input: unknown) => { calls.push(["cancel", input]); },
    } },
  };
  await replyToForm("session-1", "form-1", { choice: "yes" }, source as never);
  await cancelOpenCodeForm("session-1", "form-1", source as never);
  await assert.rejects(replyToForm("session-2", "form-1", {}, source as never), /no longer pending/);
  assert.deepEqual(calls, [
    ["list", { sessionID: "session-1" }],
    ["reply", { sessionID: "session-1", formID: "form-1", answer: { choice: "yes" } }],
    ["list", { sessionID: "session-1" }],
    ["cancel", { sessionID: "session-1", formID: "form-1", message: "Rejected by user" }],
    ["list", { sessionID: "session-2" }],
  ]);
});

test("permission replies validate against the session's pending requests", async () => {
  const calls: unknown[] = [];
  const source = { permission: {
    list: async (input: unknown) => { calls.push(["list", input]); return [{ id: "request-1", sessionID: "session-1" }]; },
    reply: async (input: unknown) => { calls.push(["reply", input]); },
  } };
  await replyToPermission("session-1", "request-1", "once", source as never);
  await assert.rejects(replyToPermission("session-1", "missing", "reject", source as never), /no longer pending/);
  assert.deepEqual(calls, [
    ["list", { sessionID: "session-1" }],
    ["reply", { sessionID: "session-1", requestID: "request-1", decision: "once" }],
    ["list", { sessionID: "session-1" }],
  ]);
});

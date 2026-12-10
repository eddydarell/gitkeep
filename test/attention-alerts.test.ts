import assert from "node:assert/strict";
import test from "node:test";
import { hasNewAttention, ATTENTION_REPEAT_MS } from "../src/useAttentionAlerts.js";

test("only agents newly waiting trigger an immediate alert", () => {
  assert.equal(hasNewAttention(new Set(), ["a"]), true);
  assert.equal(hasNewAttention(new Set(["a"]), ["a"]), false);
  assert.equal(hasNewAttention(new Set(["a"]), ["a", "b"]), true);
  assert.equal(hasNewAttention(new Set(["a"]), []), false);
  assert.equal(ATTENTION_REPEAT_MS, 30_000);
});

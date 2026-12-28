import assert from "node:assert/strict";
import test from "node:test";
import { formatChronicleContent, retainChronicle } from "../src/chronicle.js";

test("Chronicle JSON details display with indentation while plain text stays unchanged", () => {
  assert.equal(formatChronicleContent('{"command":"npm test","meta":{"exit":0}}'), '{\n  "command": "npm test",\n  "meta": {\n    "exit": 0\n  }\n}');
  assert.equal(formatChronicleContent("agent reply"), "agent reply");
});

test("Chronicle retention removes only valid entries older than the selected window", () => {
  const now = Date.parse("2026-12-28T00:00:00.000Z");
  const entries = [
    { at: "2026-12-01T00:00:00.000Z", id: "recent" },
    { at: "2026-10-01T00:00:00.000Z", id: "old" },
    { at: "not-a-date", id: "unknown-date" },
  ];
  assert.deepEqual(retainChronicle(entries, "90", now).map((entry) => entry.id), ["recent", "old", "unknown-date"]);
  assert.deepEqual(retainChronicle(entries, "30", now).map((entry) => entry.id), ["recent", "unknown-date"]);
  assert.deepEqual(retainChronicle(entries, "invalid", now), entries);
  assert.deepEqual(retainChronicle(entries, "unlimited", now), entries);
});

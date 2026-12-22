import assert from "node:assert/strict";
import test from "node:test";
import { formatChronicleContent } from "../src/chronicle.js";

test("Chronicle JSON details display with indentation while plain text stays unchanged", () => {
  assert.equal(formatChronicleContent('{"command":"npm test","meta":{"exit":0}}'), '{\n  "command": "npm test",\n  "meta": {\n    "exit": 0\n  }\n}');
  assert.equal(formatChronicleContent("agent reply"), "agent reply");
});

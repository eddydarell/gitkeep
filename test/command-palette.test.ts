import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterCommands, type Command } from "../src/commandPalette.js";
import { CommandPalette } from "../src/components/CommandPalette.js";

const commands: Command[] = [
  { id: "quests", label: "Quest Board", description: "Browse issues", keywords: "tasks", run() {} },
  { id: "focus", label: "Pomodoro", description: "Start a focus session", keywords: "timer", run() {} },
];

test("command search matches all words across labels, descriptions and keywords", () => {
  assert.deepEqual(filterCommands(commands, "").map((item) => item.id), ["quests", "focus"]);
  assert.deepEqual(filterCommands(commands, "  FOCUS   TIMER  ").map((item) => item.id), ["focus"]);
  assert.deepEqual(filterCommands(commands, "tasks issue").map((item) => item.id), ["quests"]);
  assert.deepEqual(filterCommands(commands, "unavailable"), []);
});

test("command palette renders an accessible search dialog", () => {
  const html = renderToStaticMarkup(createElement(CommandPalette, { commands, onClose() {} }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /aria-label="Search commands"/);
  assert.match(html, /Quest Board/);
  assert.match(html, /Pomodoro/);
});

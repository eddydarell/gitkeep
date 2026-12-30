import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayPanel } from "../src/components/TodayPanel.js";
import type { IntegrationEventNotice } from "../src/integrationTypes.js";
import { emptyBoard } from "../src/signalTypes.js";
import { nextMeeting, parsePriorities, prioritiesKey, PRIORITY_MAX_LENGTH } from "../src/today.js";

test("priorities are limited, validated and scoped to a realm", () => {
  assert.notEqual(prioritiesKey("one"), prioritiesKey("two"));
  assert.deepEqual(parsePriorities("not json"), Array.from({ length: 3 }, () => ({ text: "", done: false })));
  assert.deepEqual(parsePriorities(JSON.stringify([
    { text: "Review", done: true }, { text: "   ", done: true }, { text: "x".repeat(250), done: "yes" }, { text: "extra" },
  ])), [
    { text: "Review", done: true }, { text: "   ", done: false }, { text: "x".repeat(PRIORITY_MAX_LENGTH), done: false },
  ]);
});

test("the next meeting ignores past, all-day and invalid events", () => {
  const event = (title: string, start: string, allDay = false): IntegrationEventNotice =>
    ({ kind: "calendar", id: title, accountId: "a", provider: "google", accountEmail: "sample@example.com", title, start, allDay });
  const now = Date.parse("2026-05-14T12:00:00Z");
  const events = [event("past", "2026-05-14T11:00:00Z"), event("holiday", "2026-05-14", true), event("invalid", "bad"), event("later", "2026-05-14T15:00:00Z"), event("next", "2026-05-14T13:00:00Z")];
  assert.equal(nextMeeting(events, now)?.title, "next");
  assert.equal(nextMeeting(events, Date.parse("2026-05-15T00:00:00Z")), null);
  assert.equal(events[0].title, "past", "the input order stays unchanged");
});

test("Today remains usable with missing integrations", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(TodayPanel, {
    realmId: "sample", realmName: "Sample realm", demo: false, agents: [], dashboard: null, board: emptyBoard(), notices: null,
    onClose: noop, onWork: noop, onPullRequests: noop, onCalendar: noop, onFocus: noop, onAgent: noop,
  }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /Priority 1/);
  assert.match(html, /Pull requests unavailable/);
  assert.match(html, /Calendar unavailable/);
  assert.match(html, /No live work connectors configured/);
});

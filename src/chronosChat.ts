import { buildReport, formatDuration, KIND_LABEL, type ReportRange, type SessionRecord } from "./pomodoro";

function rangeFor(question: string): ReportRange | "all" {
  if (/\b(today|daily)\b/.test(question)) return "day";
  if (/\b(month|monthly)\b/.test(question)) return "month";
  if (/\b(week|weekly)\b/.test(question)) return "week";
  return "all";
}

function sessionsForRange(sessions: readonly SessionRecord[], range: ReportRange | "all", now: number) {
  if (range === "all") return sessions;
  const report = buildReport(sessions, range, new Date(now), new Date(now));
  return sessions.filter((session) => session.startedAt >= report.bounds.from && session.startedAt < report.bounds.to);
}

function summary(sessions: readonly SessionRecord[], range: ReportRange | "all", now: number): string {
  const selected = sessionsForRange(sessions, range, now);
  if (!selected.length) return `No saved Pomodoro sessions for ${range === "all" ? "all time" : range === "day" ? "today" : `this ${range}`} yet.`;

  const focusMs = selected.reduce((total, session) => total + session.focusMs, 0);
  const completed = selected.filter((session) => session.status === "completed").length;
  const breaksMs = selected.reduce((total, session) => total + session.breakMs, 0);
  const label = range === "all" ? "All time" : range === "day" ? "Today" : range === "week" ? "This week" : "This month";
  const average = formatDuration(focusMs / selected.length);
  const streak = buildReport(sessions, "week", new Date(now), new Date(now)).streak;
  return `${label}: ${selected.length} session${selected.length === 1 ? "" : "s"}, ${completed} completed, with ${formatDuration(focusMs)} focus and ${formatDuration(breaksMs)} on breaks. Average focus is ${average} per session; your current streak is ${streak} day${streak === 1 ? "" : "s"}.`;
}

function recentSessions(sessions: readonly SessionRecord[]): string {
  const recent = [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, 5);
  if (!recent.length) return "There are no saved sessions in the chronicle yet. Finish a Pomodoro and I’ll keep its record.";
  return `Your ${recent.length} most recent session${recent.length === 1 ? "" : "s"}:\n${recent.map((session) =>
    `• ${new Date(session.startedAt).toLocaleDateString()} — ${session.name} (${KIND_LABEL[session.kind]}): ${formatDuration(session.focusMs)} focus, ${session.status}.`,
  ).join("\n")}`;
}

/** Answers from saved Pomodoro records only; unknown questions are directed to supported topics. */
export function chronosReply(question: string, sessions: readonly SessionRecord[], now = Date.now()): string {
  const query = question.toLowerCase();
  if (/\b(recent|history|historical|latest|last sessions?)\b/.test(query)) return recentSessions(sessions);

  const range = rangeFor(query);
  if (/\bstreak\b/.test(query)) {
    const streak = buildReport(sessions, "week", new Date(now), new Date(now)).streak;
    return `Your current focus streak is ${streak} day${streak === 1 ? "" : "s"}. I count consecutive days with recorded focus, allowing yesterday as the start if you haven’t focused today.`;
  }
  if (/\b(average|avg)\b/.test(query)) {
    const selected = sessionsForRange(sessions, range, now);
    if (!selected.length) return `I don’t have saved sessions for ${range === "all" ? "all time" : range === "day" ? "today" : `this ${range}`} to calculate an average yet.`;
    const focusMs = selected.reduce((total, session) => total + session.focusMs, 0);
    return `Your average completed focus time is ${formatDuration(focusMs / selected.length)} per saved session across ${selected.length} session${selected.length === 1 ? "" : "s"}. ${range === "all" ? "That’s all time." : `That’s for ${range === "day" ? "today" : `this ${range}`}.`}`;
  }
  if (/\b(report|summary|progress|session|sessions|focus|break|productive|today|daily|week|weekly|month|monthly)\b/.test(query)) {
    return summary(sessions, range, now);
  }
  return "Ask me about today, this week, this month, your averages, focus streak, or recent sessions. I can also open your full reports and history.";
}

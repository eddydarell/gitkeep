import type { Ballad } from "./ballad";

/** Seconds each verse stays on screen. */
export const LINE_SECONDS = 4;
/** Seconds before the first verse is sung. */
export const LEAD_IN_SECONDS = 1;
export const BALLAD_TIMEOUT_MS = 5000;
export const MAX_BALLAD_LINES = 24;

export const FALLBACK_LINES = [
  "Oh, the lanterns glow on the village green,",
  "And the quill-hands work where none are seen,",
  "Through thinking, reading, and tools of old,",
  "Brave little agents, so I'm told!",
  "So raise a cup and a hearty cheer,",
  "For the work gets done when the realm is here.",
];

export function fallbackBallad(): Ballad {
  return { lines: [...FALLBACK_LINES], source: "template", coverage: { since: 0, sessions: [] } };
}

export interface BubbleSlot {
  /** Seconds after the performance starts. */
  at: number;
  /** Index into the ballad's lines. */
  index: number;
}

export interface BubbleSchedule {
  slots: BubbleSlot[];
  /** Total performance length in seconds: the last verse finishes before this. */
  duration: number;
}

/**
 * One verse at a time, looping from the start while the song is still going.
 * The song is never shorter than `minSeconds`, and always ends after a verse has been fully sung.
 */
export function bubbleSchedule(lineCount: number, minSeconds: number, lineSeconds = LINE_SECONDS, leadIn = LEAD_IN_SECONDS): BubbleSchedule {
  if (lineCount <= 0) return { slots: [], duration: Math.max(0, minSeconds) };
  const needed = Math.max(lineCount, Math.ceil(Math.max(0, minSeconds - leadIn) / lineSeconds));
  const slots: BubbleSlot[] = [];
  for (let i = 0; i < needed; i += 1) slots.push({ at: leadIn + i * lineSeconds, index: i % lineCount });
  return { slots, duration: leadIn + needed * lineSeconds };
}

/** Returns a usable ballad from an unknown payload, or null when it has no lines. */
export function normalizeBallad(raw: unknown): Ballad | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Partial<Ballad>;
  const lines = Array.isArray(data.lines)
    ? data.lines.filter((line): line is string => typeof line === "string").map((line) => line.trim()).filter(Boolean).slice(0, MAX_BALLAD_LINES)
    : [];
  if (!lines.length) return null;
  const sessions = Array.isArray(data.coverage?.sessions)
    ? data.coverage.sessions
      .filter((item) => item && typeof item.title === "string")
      .map((item) => ({ title: item.title, agent: String(item.agent ?? ""), outcome: String(item.outcome ?? "") }))
    : [];
  const since = typeof data.coverage?.since === "number" ? data.coverage.since : 0;
  return {
    lines,
    source: data.source === "ollama" ? "ollama" : "template",
    model: typeof data.model === "string" ? data.model : undefined,
    coverage: { since, sessions },
  };
}

/** Resolves with the ballad, or the fallback verse if it fails, is empty, or takes longer than `ms`. */
export function balladOrFallback(request: Promise<Ballad>, ms = BALLAD_TIMEOUT_MS): Promise<Ballad> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallbackBallad()), ms);
    request.then((ballad) => resolve(normalizeBallad(ballad) ?? fallbackBallad()), () => resolve(fallbackBallad())).finally(() => clearTimeout(timer));
  });
}

export function balladSourceLabel(ballad: Pick<Ballad, "source" | "model">): string {
  return ballad.source === "ollama" ? `written by ${ballad.model ?? "a local model"} via Ollama` : "folk template";
}

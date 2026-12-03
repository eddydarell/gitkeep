export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricParagraph {
  startMs: number;
  endMs: number;
  text: string;
}

export interface LyricsResult {
  synced: string | null;
  plain: string | null;
  instrumental: boolean;
}

const MAX_LINES = 4;
const MAX_CHARS = 360;

/** Parses LRC text ("[01:23.45] words") into timed lines; an empty line keeps its time as a paragraph break. */
export function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = [...row.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const words = row.replace(/\[[^\]]*\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    for (const stamp of stamps) {
      const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
      lines.push({ timeMs: Math.round((Number(stamp[1]) * 60 + Number(stamp[2]) + fraction) * 1000), text: words });
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function clip(text: string): string {
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text;
}

/** Groups timed lines into stanzas: a blank line, a long pause or four lines end one. */
function fromSynced(lines: LyricLine[], durationMs: number): LyricParagraph[] {
  const gaps: number[] = [];
  for (let index = 1; index < lines.length; index += 1) gaps.push(lines[index].timeMs - lines[index - 1].timeMs);
  const pause = Math.max(4000, median(gaps) * 1.8);
  const paragraphs: LyricParagraph[] = [];
  let current: LyricLine[] = [];
  const flush = (endMs: number) => {
    if (!current.length) return;
    paragraphs.push({ startMs: current[0].timeMs, endMs, text: clip(current.map((line) => line.text).join("\n")) });
    current = [];
  };
  lines.forEach((line, index) => {
    const previous = lines[index - 1];
    if (!line.text) {
      flush(line.timeMs);
      return;
    }
    if (current.length && (current.length >= MAX_LINES || (previous && line.timeMs - previous.timeMs > pause))) flush(line.timeMs);
    current.push(line);
  });
  flush(durationMs || (lines.at(-1)?.timeMs ?? 0) + 5000);
  for (let index = 0; index < paragraphs.length - 1; index += 1) paragraphs[index].endMs = Math.min(paragraphs[index].endMs, paragraphs[index + 1].startMs);
  return paragraphs;
}

/** Without timestamps, paragraphs are spread over the song by how many lines each holds. */
function fromPlain(plain: string, durationMs: number): LyricParagraph[] {
  const lines = plain.split(/\r?\n/).map((line) => line.trim());
  const blocks: string[][] = [];
  let block: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (block.length) blocks.push(block);
      block = [];
    } else {
      block.push(line);
    }
  }
  if (block.length) blocks.push(block);
  const stanzas = blocks.flatMap((lyricBlock) => {
    const parts: string[][] = [];
    for (let index = 0; index < lyricBlock.length; index += MAX_LINES) parts.push(lyricBlock.slice(index, index + MAX_LINES));
    return parts;
  });
  const total = stanzas.reduce((sum, stanza) => sum + stanza.length, 0);
  if (!total || durationMs <= 0) return [];
  const intro = durationMs * 0.06;
  const span = durationMs * 0.88;
  let seen = 0;
  return stanzas.map((stanza) => {
    const startMs = Math.round(intro + (seen / total) * span);
    seen += stanza.length;
    return { startMs, endMs: Math.round(intro + (seen / total) * span), text: clip(stanza.join("\n")) };
  });
}

/** The song's lyrics as paragraphs with the time each is sung; empty for instrumentals and unknown songs. */
export function buildParagraphs(result: LyricsResult | null, durationMs: number): LyricParagraph[] {
  if (!result || result.instrumental) return [];
  if (result.synced) {
    const lines = parseLrc(result.synced);
    if (lines.some((line) => line.text)) return fromSynced(lines, durationMs);
  }
  return result.plain ? fromPlain(result.plain, durationMs) : [];
}

/** Index of the paragraph being sung at `positionMs`, or -1 before the first and between stanzas. */
export function paragraphIndexAt(paragraphs: readonly LyricParagraph[], positionMs: number): number {
  let found = -1;
  for (let index = 0; index < paragraphs.length; index += 1) {
    if (paragraphs[index].startMs <= positionMs) found = index;
    else break;
  }
  return found;
}

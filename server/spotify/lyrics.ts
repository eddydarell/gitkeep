import type { LyricsResult } from "../../src/lyrics.js";

const LRCLIB = "https://lrclib.net/api";
const USER_AGENT = "Gitkeep village (local app)";
const CACHE_LIMIT = 200;

export type LyricsFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface LyricsQuery {
  track: string;
  artist: string;
  album?: string;
  durationSec?: number;
}

interface LrcLibEntry {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

/** "Song - 2011 Remaster" and "Song (feat. X)" are listed as plain "Song" by most lyric sources. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[-–]\s*(?:\d{4}\s+)?(?:remaster(?:ed)?|live|mono|stereo|single version|radio edit)\b.*$/i, "")
    .replace(/\s*\((?:feat|with|remaster)[^)]*\)\s*$/i, "")
    .trim();
}

const toResult = (entry: LrcLibEntry): LyricsResult => ({
  synced: entry.syncedLyrics || null,
  plain: entry.plainLyrics || null,
  instrumental: Boolean(entry.instrumental),
});

/** Looks lyrics up on LRCLIB, a free community lyrics database; only the song, artist and length are sent. Results are cached. */
export class LyricsService {
  private readonly cache = new Map<string, LyricsResult | null>();

  constructor(private readonly doFetch: LyricsFetch = fetch) {}

  private async get(path: string): Promise<Response> {
    return this.doFetch(`${LRCLIB}${path}`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
  }

  async find(query: LyricsQuery): Promise<LyricsResult | null> {
    const track = cleanTitle(query.track);
    const key = `${query.artist}|${track}|${Math.round(query.durationSec ?? 0)}`.toLowerCase();
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    let result: LyricsResult | null = null;
    try {
      const exact = new URLSearchParams({ track_name: track, artist_name: query.artist });
      if (query.album) exact.set("album_name", query.album);
      if (query.durationSec) exact.set("duration", String(Math.round(query.durationSec)));
      const response = await this.get(`/get?${exact.toString()}`);
      if (response.ok) {
        result = toResult((await response.json()) as LrcLibEntry);
      } else if (response.status === 404) {
        const search = await this.get(`/search?${new URLSearchParams({ track_name: track, artist_name: query.artist }).toString()}`);
        if (search.ok) {
          const entries = ((await search.json()) as LrcLibEntry[]).filter((entry) => entry.syncedLyrics || entry.plainLyrics || entry.instrumental);
          const close = entries.filter((entry) => !query.durationSec || !entry.duration || Math.abs(entry.duration - query.durationSec) <= 6);
          const best = close.find((entry) => entry.syncedLyrics) ?? close[0];
          if (best) result = toResult(best);
        }
      } else {
        return null;
      }
    } catch {
      return null;
    }
    if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, result);
    return result;
  }
}

import { useEffect, useRef, useState } from "react";
import { buildParagraphs, type LyricParagraph } from "./lyrics";
import { scheduleLyrics, type LyricsFrequency } from "./lyricsSchedule";
import { fetchLyrics, type SpotifyTrack } from "./spotify";

/** The current song's lyrics as paragraphs; null while loading or when there are none. */
export function useLyrics(track: SpotifyTrack | null, active: boolean, frequency: LyricsFrequency): { uri: string; lines: LyricParagraph[] | null } {
  const [state, setState] = useState<{ uri: string; lines: LyricParagraph[] | null }>({ uri: "", lines: null });
  const currentTrack = useRef(track);
  currentTrack.current = track;
  const request = useRef<AbortController | null>(null);
  const uri = track?.uri ?? "";
  const hasTrack = Boolean(uri);

  useEffect(() => {
    setState({ uri: "", lines: null });
    return () => { request.current?.abort(); };
  }, [uri]);

  useEffect(() => {
    if (frequency === "off") setState({ uri: "", lines: null });
    if (!active || !hasTrack || frequency === "off") return;
    const stop = scheduleLyrics(frequency, () => {
      const current = currentTrack.current;
      if (!current) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setState({ uri: current.uri, lines: null });
      void fetchLyrics(current, controller.signal).then((result) => {
        if (!controller.signal.aborted && currentTrack.current?.uri === current.uri) {
          setState({ uri: current.uri, lines: buildParagraphs(result, current.duration_ms) });
        }
      });
    });
    return () => { stop(); request.current?.abort(); };
  }, [active, frequency, hasTrack]);

  return frequency !== "off" && state.uri === uri ? state : { uri, lines: null };
}

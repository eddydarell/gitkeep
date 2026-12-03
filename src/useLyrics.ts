import { useEffect, useRef, useState } from "react";
import { buildParagraphs, type LyricParagraph } from "./lyrics";
import { fetchLyrics, type SpotifyTrack } from "./spotify";

/** The current song's lyrics as paragraphs, fetched once per song; null while loading or when there are none. */
export function useLyrics(track: SpotifyTrack | null, active: boolean): { uri: string; lines: LyricParagraph[] | null } {
  const [state, setState] = useState<{ uri: string; lines: LyricParagraph[] | null }>({ uri: "", lines: null });
  const asked = useRef("");
  const uri = track?.uri ?? "";

  useEffect(() => {
    if (!track || !active || asked.current === track.uri) return;
    asked.current = track.uri;
    let cancelled = false;
    setState({ uri: track.uri, lines: null });
    void fetchLyrics(track).then((result) => {
      if (!cancelled) setState({ uri: track.uri, lines: buildParagraphs(result, track.duration_ms) });
    });
    return () => { cancelled = true; asked.current = ""; };
  }, [track?.uri, active]); // eslint-disable-line react-hooks/exhaustive-deps

  return state.uri === uri ? state : { uri, lines: null };
}

import { useEffect, useRef, useState } from "react";
import { spotifyUriFromLink } from "./spotify";
import type { SpotifyHook } from "./useSpotify";

export interface UsePomodoroSpotifyOptions {
  /** The Pomodoro music switch. */
  enabled: boolean;
  source: "folder" | "link" | "spotify";
  /** The timer is running in a phase that should have music. */
  playing: boolean;
  volume: number;
  /** An album, playlist or song link to start with; empty continues whatever Spotify last played. */
  context: string;
  spotify: SpotifyHook;
}

const RETRY_MS = 6000;

/** Plays Spotify while a focus phase runs and pauses it for breaks, using the village's own player or any device on the account. */
export function usePomodoroSpotify({ enabled, source, playing, volume, context, spotify }: UsePomodoroSpotifyOptions) {
  const wanted = enabled && source === "spotify" && playing;
  const { status, playback, localDeviceId, control, enableLocalPlayer } = spotify;
  const ready = Boolean(status?.ok);
  const started = useRef(false);
  const done = useRef(false);
  const lastTry = useRef(0);
  const sessionContext = useRef<string | null>(null);
  const controlRef = useRef(control);
  controlRef.current = control;
  const isPlaying = Boolean(playback?.is_playing);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!wanted) return;
    const timer = window.setInterval(() => setRetry((value) => value + 1), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [wanted]);

  useEffect(() => {
    if (enabled && source === "spotify" && ready) void enableLocalPlayer();
  }, [enabled, source, ready, enableLocalPlayer]);

  useEffect(() => {
    if (!ready) return;
    if (!wanted) {
      if (started.current) {
        started.current = false;
        if (isPlaying) void controlRef.current({ action: "pause" });
      }
      done.current = false;
      sessionContext.current = null;
      return;
    }
    // Start once per focus phase; a pause by the user in the middle of it is left alone.
    if (done.current) return;
    if (isPlaying) {
      done.current = true;
      return;
    }
    if (Date.now() - lastTry.current < RETRY_MS) return;
    lastTry.current = Date.now();
    const uri = sessionContext.current === null ? spotifyUriFromLink(context) : null;
    sessionContext.current = context;
    void controlRef.current(!uri ? { action: "play" } : uri.startsWith("spotify:track:") ? { action: "play", uris: [uri] } : { action: "play", contextUri: uri }).then((ok) => {
      if (ok) {
        started.current = true;
        done.current = true;
      }
    });
  }, [wanted, ready, isPlaying, localDeviceId, context, retry]);

  useEffect(() => {
    if (!wanted || !ready) return;
    const timer = window.setTimeout(() => void controlRef.current({ action: "volume", volume: Math.round(volume * 100) }), 400);
    return () => window.clearTimeout(timer);
  }, [wanted, ready, volume]);
}

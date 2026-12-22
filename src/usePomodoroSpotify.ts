import { useEffect, useRef, useState } from "react";
import { spotifyUriFromLink } from "./spotify";
import { fadeLevel, MUSIC_FADE_MS } from "./musicFade";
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
  /** Identifies the current session so a manual pause is remembered across its breaks and cleared for a new session. */
  sessionId?: string | null;
  spotify: SpotifyHook;
}

const RETRY_MS = 6000;
const VOLUME_STEPS = 5;

export interface PomodoroPauseMemory {
  /** Whether playback was last seen running, so the moment it stops can be detected. */
  wasPlaying: boolean;
  /** The hook itself asked Spotify to pause for a break, rather than the user. */
  autoPausing: boolean;
  /** The user paused during this session; a later focus round must not start it again. */
  userPaused: boolean;
}

export const initialPauseMemory = (): PomodoroPauseMemory => ({ wasPlaying: false, autoPausing: false, userPaused: false });

/** Records a pause by the user when playback stops without the hook asking, and forgets it once the user plays again. */
export function notePauseMemory(memory: PomodoroPauseMemory, isPlaying: boolean): PomodoroPauseMemory {
  if (isPlaying) return { wasPlaying: true, autoPausing: false, userPaused: false };
  if (memory.wasPlaying) {
    if (memory.autoPausing) return { ...memory, wasPlaying: false, autoPausing: false };
    return { ...memory, wasPlaying: false, userPaused: true };
  }
  return memory;
}

/** Plays Spotify while a focus phase runs and fades it out for breaks, using the village's own player or any device on the account. */
export function usePomodoroSpotify({ enabled, source, playing, volume, context, sessionId, spotify }: UsePomodoroSpotifyOptions) {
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
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const volumeRef = useRef(volume);
  volumeRef.current = Math.max(0, Math.min(1, volume));
  const currentVolume = useRef(0);
  const fadeTimers = useRef<number[]>([]);
  const pauseMemory = useRef<PomodoroPauseMemory>(initialPauseMemory());
  const [retry, setRetry] = useState(0);

  const cancelFade = () => {
    fadeTimers.current.forEach((id) => window.clearTimeout(id));
    fadeTimers.current = [];
  };
  const rampVolume = (fromPercent: number, toPercent: number, duration: number, doneCallback?: () => void) => {
    cancelFade();
    currentVolume.current = fromPercent;
    for (let step = 1; step <= VOLUME_STEPS; step += 1) {
      const id = window.setTimeout(() => {
        const level = Math.round(fadeLevel(fromPercent, toPercent, step / VOLUME_STEPS));
        currentVolume.current = level;
        void controlRef.current({ action: "volume", volume: level });
        if (step === VOLUME_STEPS) doneCallback?.();
      }, (duration / VOLUME_STEPS) * step);
      fadeTimers.current.push(id);
    }
  };

  useEffect(() => () => cancelFade(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    pauseMemory.current = initialPauseMemory();
  }, [sessionId, enabled, source]);

  useEffect(() => {
    if (!wanted) return;
    const timer = window.setInterval(() => setRetry((value) => value + 1), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [wanted]);

  useEffect(() => {
    if (enabled && source === "spotify" && ready) void enableLocalPlayer();
  }, [enabled, source, ready, enableLocalPlayer]);

  useEffect(() => {
    if (!ready) {
      pauseMemory.current = { ...pauseMemory.current, wasPlaying: false, autoPausing: false };
      return;
    }
    const before = pauseMemory.current;
    const memory = notePauseMemory(before, isPlaying);
    pauseMemory.current = memory;
    if (!before.userPaused && memory.userPaused) cancelFade();
    if (!wanted) {
      if (started.current) {
        const finish = () => {
          if (wantedRef.current) return;
          started.current = false;
          done.current = false;
          sessionContext.current = null;
          if (isPlayingRef.current) {
            pauseMemory.current = { ...pauseMemory.current, autoPausing: true };
            void controlRef.current({ action: "pause" }).then((ok) => {
              if (!ok) pauseMemory.current = { ...pauseMemory.current, autoPausing: false };
            });
          }
        };
        if (currentVolume.current > 0) rampVolume(currentVolume.current, 0, MUSIC_FADE_MS, finish);
        else finish();
      } else {
        cancelFade();
        done.current = false;
        sessionContext.current = null;
      }
      return;
    }
    if (memory.userPaused) return;
    cancelFade();
    const target = Math.round(volumeRef.current * 100);
    if (done.current) {
      if (currentVolume.current < target) rampVolume(currentVolume.current, target, MUSIC_FADE_MS);
      return;
    }
    // Start once per focus phase; a pause by the user in the middle of it is left alone.
    if (isPlaying) {
      started.current = true;
      done.current = true;
      currentVolume.current = target;
      return;
    }
    if (Date.now() - lastTry.current < RETRY_MS) return;
    lastTry.current = Date.now();
    const uri = sessionContext.current === null ? spotifyUriFromLink(context) : null;
    sessionContext.current = context;
    void controlRef.current(!uri ? { action: "play" } : uri.startsWith("spotify:track:") ? { action: "play", uris: [uri] } : { action: "play", contextUri: uri }).then((ok) => {
      if (!ok) return;
      started.current = true;
      done.current = true;
      currentVolume.current = 0;
      rampVolume(0, Math.round(volumeRef.current * 100), MUSIC_FADE_MS);
    });
  }, [wanted, ready, isPlaying, localDeviceId, context, retry]);

  useEffect(() => {
    const target = Math.round(volume * 100);
    if (!wantedRef.current || !ready || !started.current || currentVolume.current === target) return;
    rampVolume(currentVolume.current, target, 200);
  }, [volume, ready]); // eslint-disable-line react-hooks/exhaustive-deps
}

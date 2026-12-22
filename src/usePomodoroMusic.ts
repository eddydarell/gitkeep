import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMusic, trackUrl, type MusicLibrary } from "./pomodoroApi";
import { fadeLevel, MUSIC_FADE_MS } from "./musicFade";

function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

export interface UsePomodoroMusicOptions {
  /** The Pomodoro music switch. Independent of the village music and sound effects. */
  enabled: boolean;
  source: "folder" | "link" | "spotify";
  /** The timer is running in a phase that should have music. */
  playing: boolean;
  volume: number;
}

/** Plays the tracks of the local focus-music folder, shuffled, while a session runs. Links (YouTube, Spotify) are embedded by the UI instead. */
export function usePomodoroMusic({ enabled, source, playing, volume }: UsePomodoroMusicOptions) {
  const [library, setLibrary] = useState<MusicLibrary | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const order = useRef<string[]>([]);
  const cursor = useRef(-1);
  const failures = useRef(0);
  const targetVolume = useRef(0.5);
  targetVolume.current = Math.max(0, Math.min(1, volume));
  const wantedRef = useRef(false);
  const fadeFrame = useRef<number | null>(null);
  const fadeToken = useRef(0);

  const stopFade = useCallback(() => {
    if (fadeFrame.current !== null) cancelAnimationFrame(fadeFrame.current);
    fadeFrame.current = null;
    fadeToken.current += 1;
  }, []);

  const fadeTo = useCallback((element: HTMLAudioElement, target: number, onDone?: () => void, duration = MUSIC_FADE_MS) => {
    if (fadeFrame.current !== null) cancelAnimationFrame(fadeFrame.current);
    const token = ++fadeToken.current;
    if (duration <= 0) {
      fadeFrame.current = null;
      element.volume = target;
      onDone?.();
      return;
    }
    const from = element.volume;
    const startedAt = performance.now();
    const step = (at: number) => {
      if (token !== fadeToken.current) return;
      const progress = Math.min(1, Math.max(0, (at - startedAt) / duration));
      element.volume = fadeLevel(from, target, progress);
      if (progress < 1) fadeFrame.current = requestAnimationFrame(step);
      else {
        fadeFrame.current = null;
        if (token === fadeToken.current) onDone?.();
      }
    };
    fadeFrame.current = requestAnimationFrame(step);
  }, []);

  const reload = useCallback(async () => {
    const found = await fetchMusic();
    order.current = shuffled(found?.tracks.map((track) => track.id) ?? []);
    cursor.current = -1;
    failures.current = 0;
    if (audio.current) {
      stopFade();
      audio.current.pause();
      audio.current.removeAttribute("src");
      audio.current.volume = 0;
    }
    setCurrent(null);
    setError("");
    setLibrary(found);
    return found;
  }, [stopFade]);

  const playNext = useCallback((fadeIn = false) => {
    const element = audio.current;
    const list = order.current;
    if (!element || !list.length) return;
    cursor.current = (cursor.current + 1) % list.length;
    const id = list[cursor.current];
    if (fadeIn) element.volume = 0;
    element.src = trackUrl(id);
    setCurrent(id);
    void element.play().then(() => {
      setError("");
      if (!wantedRef.current) {
        if (fadeIn) element.pause();
        return;
      }
      if (fadeIn) fadeTo(element, targetVolume.current);
    }).catch(() => setError("The browser blocked playback. Press resume to start the music."));
  }, [fadeTo]);

  useEffect(() => {
    const element = new Audio();
    element.preload = "auto";
    element.volume = 0;
    audio.current = element;
    const ended = () => { failures.current = 0; playNext(); };
    const failed = () => {
      failures.current += 1;
      if (failures.current >= 3) setError("Those tracks could not be played.");
      else playNext();
    };
    element.addEventListener("ended", ended);
    element.addEventListener("error", failed);
    return () => {
      element.removeEventListener("ended", ended);
      element.removeEventListener("error", failed);
      stopFade();
      element.pause();
      element.removeAttribute("src");
      audio.current = null;
    };
  }, [playNext, stopFade]);

  useEffect(() => {
    if (source === "folder" && !library) void reload();
  }, [source, library, reload]);

  useEffect(() => {
    const next = Math.max(0, Math.min(1, volume));
    targetVolume.current = next;
    const element = audio.current;
    if (!element) return;
    if (wantedRef.current) fadeTo(element, next, undefined, 180);
  }, [volume, fadeTo]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    const wanted = enabled && source === "folder" && playing && order.current.length > 0 && failures.current < 3;
    wantedRef.current = wanted;
    if (!wanted) {
      if (!element.paused) {
        fadeTo(element, 0, () => {
          if (!wantedRef.current) element.pause();
        });
      }
      return;
    }
    if (!element.getAttribute("src")) {
      playNext(true);
      return;
    }
    void element.play().then(() => {
      setError("");
      if (!wantedRef.current) element.pause();
      else fadeTo(element, targetVolume.current);
    }).catch(() => setError("The browser blocked playback. Press resume to start the music."));
  }, [enabled, source, playing, library, playNext, fadeTo]);

  return { library, current, error, reload, next: () => playNext() };
}

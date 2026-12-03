import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMusic, trackUrl, type MusicLibrary } from "./pomodoroApi";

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

  const reload = useCallback(async () => {
    const found = await fetchMusic();
    order.current = shuffled(found?.tracks.map((track) => track.id) ?? []);
    cursor.current = -1;
    failures.current = 0;
    if (audio.current) {
      audio.current.pause();
      audio.current.removeAttribute("src");
    }
    setCurrent(null);
    setError("");
    setLibrary(found);
    return found;
  }, []);

  const playNext = useCallback(() => {
    const element = audio.current;
    const list = order.current;
    if (!element || !list.length) return;
    cursor.current = (cursor.current + 1) % list.length;
    const id = list[cursor.current];
    element.src = trackUrl(id);
    setCurrent(id);
    void element.play().then(() => setError("")).catch(() => setError("The browser blocked playback. Press resume to start the music."));
  }, []);

  useEffect(() => {
    const element = new Audio();
    element.preload = "auto";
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
      element.pause();
      element.removeAttribute("src");
      audio.current = null;
    };
  }, [playNext]);

  useEffect(() => {
    if (source === "folder" && !library) void reload();
  }, [source, library, reload]);

  useEffect(() => {
    if (audio.current) audio.current.volume = Math.max(0, Math.min(1, volume));
  }, [volume]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    const wanted = enabled && source === "folder" && playing && order.current.length > 0 && failures.current < 3;
    if (!wanted) {
      element.pause();
      return;
    }
    if (!element.getAttribute("src")) playNext();
    else void element.play().catch(() => undefined);
  }, [enabled, source, playing, library, playNext]);

  return { library, current, error, reload, next: playNext };
}

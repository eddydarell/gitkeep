import { ExternalLink, Film, Music2, Pause, Play, SkipForward, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { KIND_LABEL, PHASE_LABEL, currentStep, formatClock, isRunning, musicLinkForPreset, parseMusicLink, remainingMs, type MusicLink, type PomodoroRun } from "../pomodoro";
import { fadeLevel, MUSIC_FADE_MS } from "../musicFade";
import type { usePomodoro } from "../usePomodoro";
import type { SpotifyHook } from "../useSpotify";
import { ProgressRing } from "./PomodoroLauncher";
import { SpotifyMini } from "./SpotifyMini";
import "./Pomodoro.css";

const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";

/** The embed URL with autoplay and the player API switched on, looping a single video. */
export function backgroundSrc(link: MusicLink): string {
  const url = new URL(link.embedUrl);
  if (link.provider === "youtube") {
    url.searchParams.set("autoplay", "1");
    url.searchParams.set("enablejsapi", "1");
    url.searchParams.set("playsinline", "1");
    url.searchParams.set("origin", window.location.origin);
    if (!url.searchParams.has("list")) {
      url.searchParams.set("loop", "1");
      url.searchParams.set("playlist", url.pathname.split("/").pop() ?? "");
    }
  }
  return url.toString();
}

/**
 * The focus-music player for a pasted link. It mounts with the session, so a YouTube link starts playing in the
 * background as the timer starts, and it is paused during breaks (unless music is kept on) through the player API.
 */
function BackgroundPlayer({ link, playing, volume, visible }: { link: MusicLink; playing: boolean; volume: number; visible: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const target = useRef({ playing, volume });
  target.current = { playing, volume };
  const currentVolume = useRef(0);
  const fadeFrame = useRef<number | null>(null);
  const fadeToken = useRef(0);
  const timers = useRef<number[]>([]);
  const loaded = useRef(false);

  const cancelFade = () => {
    if (fadeFrame.current !== null) cancelAnimationFrame(fadeFrame.current);
    fadeFrame.current = null;
    fadeToken.current += 1;
  };
  const send = (func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), YOUTUBE_ORIGIN);
  };
  const setPlayerVolume = (value: number) => {
    currentVolume.current = value;
    send("setVolume", [Math.round(value * 100)]);
  };
  const fadeTo = (to: number, duration: number, done?: () => void) => {
    if (fadeFrame.current !== null) cancelAnimationFrame(fadeFrame.current);
    const token = ++fadeToken.current;
    if (duration <= 0) {
      fadeFrame.current = null;
      setPlayerVolume(to);
      done?.();
      return;
    }
    const from = currentVolume.current;
    const startedAt = performance.now();
    const step = (at: number) => {
      if (token !== fadeToken.current) return;
      const progress = Math.min(1, Math.max(0, (at - startedAt) / duration));
      setPlayerVolume(fadeLevel(from, to, progress));
      if (progress < 1) fadeFrame.current = requestAnimationFrame(step);
      else {
        fadeFrame.current = null;
        if (token === fadeToken.current) done?.();
      }
    };
    fadeFrame.current = requestAnimationFrame(step);
  };
  const sync = (duration = MUSIC_FADE_MS) => {
    if (link.provider !== "youtube" || !loaded.current) return;
    if (target.current.playing) {
      send("playVideo");
      fadeTo(target.current.volume, duration);
    } else {
      fadeTo(0, duration, () => {
        if (!target.current.playing) send("pauseVideo");
      });
    }
  };

  useEffect(() => {
    loaded.current = false;
    currentVolume.current = 0;
    cancelFade();
    return () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
      cancelFade();
      loaded.current = false;
    };
  }, [link.embedUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    sync();
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (target.current.playing) fadeTo(target.current.volume, 200);
  }, [volume]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = () => {
    if (link.provider !== "youtube") return;
    loaded.current = true;
    currentVolume.current = 0;
    send("setVolume", [0]);
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), YOUTUBE_ORIGIN);
    const applyOnLoad = () => {
      if (link.provider !== "youtube" || !loaded.current) return;
      if (target.current.playing) {
        send("playVideo");
        fadeTo(target.current.volume, MUSIC_FADE_MS);
      } else {
        send("pauseVideo");
      }
    };
    [600, 1800, 3500].forEach((delay) => timers.current.push(window.setTimeout(applyOnLoad, delay)));
  };

  return (
    <div className={`pom-float-player ${visible ? "shown" : ""}`}>
      <iframe ref={frame} title="Focus music" src={backgroundSrc(link)} onLoad={onLoad} allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
    </div>
  );
}

interface FloatProps {
  run: PomodoroRun;
  now: number;
  pomodoro: ReturnType<typeof usePomodoro>;
  open: boolean;
  onToggle: () => void;
  getAnchor: () => { x: number; y: number; visible: boolean } | null;
  cinematic: boolean;
  cinematicAvailable: boolean;
  onToggleCinematic: () => void;
  onOpenPanel: () => void;
  /** What the local-folder player is on, if anything. */
  nowPlaying?: string;
  onNextTrack: () => void;
  /** Music should be audible in this phase. */
  musicPlaying: boolean;
  spotify: SpotifyHook;
  onOpenSpotify: () => void;
  /** Chronos's latest line, shown above the clock. */
  bubble?: { id: number; text: string } | null;
}

/** A clock that floats above the church. Click it to open the full clock with controls and the music. */
export function PomodoroFloat({ run, now, pomodoro, open, onToggle, getAnchor, cinematic, cinematicAvailable, onToggleCinematic, onOpenPanel, nowPlaying, onNextTrack, musicPlaying, spotify, onOpenSpotify, bubble }: FloatProps) {
  const root = useRef<HTMLDivElement>(null);
  const { prefs } = pomodoro;
  const step = currentStep(run);
  const remaining = remainingMs(run, now);
  const running = isRunning(run);
  const fraction = 1 - remaining / step.durationMs;
  const musicUrl = musicLinkForPreset(prefs.musicPreset, prefs.musicLink);
  const link = prefs.musicOn && prefs.musicSource === "link" && musicUrl ? parseMusicLink(musicUrl) : null;
  const spotifySource = prefs.musicOn && prefs.musicSource === "spotify";
  const state = run.waiting ? "ready" : running ? "" : "paused";

  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const element = root.current;
      const anchor = getAnchor();
      if (!element || !anchor) return;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const x = anchor.visible ? anchor.x : window.innerWidth / 2;
      const y = anchor.visible ? anchor.y : window.innerHeight - 24;
      const left = Math.max(width / 2 + 10, Math.min(window.innerWidth - width / 2 - 10, x));
      const bottom = Math.max(height + 12, Math.min(window.innerHeight - 12, y));
      element.style.transform = `translate(${Math.round(left)}px, ${Math.round(bottom)}px) translate(-50%, -100%)`;
      element.style.visibility = "visible";
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [getAnchor]);

  return (
    <div ref={root} className={`pom-float ${step.phase} ${open ? "open" : ""}`} style={{ visibility: "hidden" }}>
      {bubble && (
        <div key={bubble.id} className="pom-chronos-bubble" role="status">
          <strong>Chronos</strong>
          <span>{bubble.text}</span>
        </div>
      )}
      {!open && (
        <button className="pom-float-pill" onClick={onToggle} aria-expanded={false} aria-label={`${PHASE_LABEL[step.phase]} ${formatClock(remaining)} left. Open clock`} title="Open the clock">
          <span className="pom-float-ring"><ProgressRing fraction={fraction} phase={step.phase} size={40} stroke={4} cycles={run.config.rounds} currentCycle={step.round} /><strong>{step.round}</strong></span>
          <span className="pom-float-text">
            <small>{(state ? `${PHASE_LABEL[step.phase]} · ${state}` : PHASE_LABEL[step.phase]).toUpperCase()}</small>
            <b>{formatClock(remaining)}</b>
          </span>
          {(link || spotifySource) && <Music2 size={13} className="pom-float-note" />}
        </button>
      )}
      {open && (
        <>
        <section className="pom-float-card" aria-label="Pomodoro clock">
          <header>
            <span>{PHASE_LABEL[step.phase]}{state ? ` · ${state}` : ""} · round {step.round}/{run.config.rounds}</span>
            <div>
              <button aria-label="Open the full Pomodoro panel" title="Calendar, reports and settings" onClick={onOpenPanel}><ExternalLink size={13} /></button>
              <button aria-label="Collapse the clock" onClick={onToggle}><X size={14} /></button>
            </div>
          </header>
          <div className="pom-float-clock">
            <ProgressRing fraction={fraction} phase={step.phase} size={150} stroke={9} cycles={run.config.rounds} currentCycle={step.round} />
            <div><strong>{formatClock(remaining)}</strong><small>{PHASE_LABEL[step.phase]}</small></div>
          </div>
          <h4>{run.name}</h4>
          <p>{KIND_LABEL[run.kind]}{run.goal ? ` · ${run.goal}` : ""}</p>
          <div className="pom-float-actions">
            {running
              ? <button className="pom-primary" onClick={pomodoro.pause}><Pause size={14} />Pause</button>
              : <button className="pom-primary" onClick={pomodoro.resume}><Play size={14} />{run.waiting ? "Start" : "Resume"}</button>}
            <button className="pom-secondary" onClick={pomodoro.skip} aria-label="Skip phase" title="Skip phase"><SkipForward size={13} /></button>
            <button className={`pom-secondary ${cinematic ? "on" : ""}`} onClick={onToggleCinematic} aria-pressed={cinematic} disabled={!cinematicAvailable} title={cinematicAvailable ? "Cinematic view (V)" : "Cinematic view needs the 3D village"}><Film size={13} /></button>
          </div>
          <div className="pom-float-music">
            <div className="pom-float-music-head">
              <span><Music2 size={13} />{!prefs.musicOn ? "Music off" : spotifySource ? "Spotify" : link ? (link.provider === "youtube" ? "YouTube" : "Spotify") : nowPlaying ?? "Focus music"}</span>
              <button role="switch" aria-checked={prefs.musicOn} aria-label="Pomodoro music" className={`pom-switch ${prefs.musicOn ? "on" : ""}`} onClick={() => pomodoro.setPrefs({ musicOn: !prefs.musicOn })}><i /></button>
            </div>
            {prefs.musicOn && (
              <div className="pom-float-music-body">
                <input type="range" min="0" max="1" step="0.01" value={prefs.musicVolume} onChange={(event) => pomodoro.setPrefs({ musicVolume: Number(event.target.value) })} aria-label="Pomodoro music volume" />
                {!link && !spotifySource && <button className="pom-secondary" onClick={onNextTrack} title="Next track" aria-label="Next track"><SkipForward size={12} /></button>}
              </div>
            )}
            {prefs.musicOn && link?.provider === "spotify" && <small className="pom-hint">Press play in the Spotify player below.</small>}
          </div>
        </section>
        {spotifySource && <div className="pom-float-spotify"><SpotifyMini spotify={spotify} onOpen={onOpenSpotify} /></div>}
        </>
      )}
      {link && <BackgroundPlayer link={link} playing={musicPlaying} volume={prefs.musicVolume} visible={open} />}
    </div>
  );
}

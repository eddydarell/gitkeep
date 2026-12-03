import { Loader2, Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { smallestArt } from "../spotify";
import type { SpotifyHook } from "../useSpotify";
import "./SpotifyPanel.css";

interface SpotifyMiniProps {
  spotify: SpotifyHook;
  onOpen?: () => void;
}

/** A small Spotify player: cover, title and transport controls, for the Pomodoro clock. */
export function SpotifyMini({ spotify, onOpen }: SpotifyMiniProps) {
  const { status, playback, busy, control } = spotify;
  const track = playback?.item ?? null;
  const art = track ? smallestArt(track) : undefined;
  const device = playback?.device?.id ?? undefined;

  if (status && !status.ok) {
    return <p className="spotify-mini-note">{status.code === "needs-login" || !status.configured ? "Log in with Spotify to play here. " : `${status.error ?? "Spotify is not available."} `}{onOpen && <button className="spotify-link" onClick={onOpen}>Open Spotify</button>}</p>;
  }
  return (
    <div className="spotify-mini" role="group" aria-label="Spotify player">
      {art ? <img src={art} alt="" /> : <div className="spotify-mini-art"><Music2 size={18} /></div>}
      <div className="spotify-mini-text">
        <strong title={track?.name}>{track?.name ?? "Spotify"}</strong>
        <small>{track ? track.artists.map((artist) => artist.name).join(", ") : "Starts with your session"}</small>
      </div>
      <div className="spotify-mini-controls">
        <button aria-label="Previous" disabled={busy || !track} onClick={() => void control({ action: "previous", deviceId: device })}><SkipBack size={14} /></button>
        <button className="on" aria-label={playback?.is_playing ? "Pause" : "Play"} disabled={busy} onClick={() => void control(playback?.is_playing ? { action: "pause", deviceId: device } : { action: "play", deviceId: device })}>
          {busy ? <Loader2 size={14} className="spin" /> : playback?.is_playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button aria-label="Next" disabled={busy || !track} onClick={() => void control({ action: "next", deviceId: device })}><SkipForward size={14} /></button>
      </div>
    </div>
  );
}

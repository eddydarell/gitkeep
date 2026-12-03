import { useEffect, useRef } from "react";
import { ExternalLink, Music2, X } from "lucide-react";
import { formatTime, largestArt, type SpotifyPlayback } from "../spotify";
import "./SpotifyPanel.css";

interface AlbumPreviewProps {
  playback: SpotifyPlayback | null;
  /** Where the bubble hangs, in CSS pixels (the point above the priestess); null while she is away. */
  getAnchor: () => { x: number; y: number; visible: boolean } | null;
  onClose: () => void;
  onOpenSpotify: () => void;
}

/** The album of the song the oracle priestess is singing, in a bubble that floats above her like the Pomodoro clock does above the church. */
export function AlbumPreview({ playback, getAnchor, onClose, onOpenSpotify }: AlbumPreviewProps) {
  const root = useRef<HTMLDivElement>(null);
  const track = playback?.item ?? null;
  const art = track ? largestArt(track) : undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const element = root.current;
      const anchor = getAnchor();
      if (!element) return;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const x = anchor?.visible ? anchor.x : window.innerWidth / 2;
      const y = anchor?.visible ? anchor.y : window.innerHeight - 24;
      const left = Math.max(width / 2 + 10, Math.min(window.innerWidth - width / 2 - 10, x));
      const bottom = Math.max(height + 12, Math.min(window.innerHeight - 12, y));
      element.style.transform = `translate(${Math.round(left)}px, ${Math.round(bottom)}px) translate(-50%, -100%)`;
      element.style.visibility = "visible";
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [getAnchor]);

  return (
    <div ref={root} className="album-float" style={{ visibility: "hidden" }}>
      <section className="album-card" aria-label="Album of the song playing">
        <header>
          <span>Pythia sings</span>
          <button aria-label="Close album" onClick={onClose}><X size={14} /></button>
        </header>
        {art ? <img className="album-art" src={art} alt={`Cover of ${track?.album?.name ?? "the album"}`} /> : <div className="album-art empty"><Music2 size={40} /></div>}
        <h4 title={track?.name}>{track?.name ?? "Nothing is playing"}</h4>
        {track && <p className="album-artist">{track.artists.map((artist) => artist.name).join(", ")}</p>}
        {track?.album && <p className="album-name">{track.album.name}{track.album.release_date ? ` · ${track.album.release_date.slice(0, 4)}` : ""}</p>}
        <small>{track ? formatTime(track.duration_ms) : ""}{playback?.device ? ` · on ${playback.device.name}` : ""}</small>
        <div className="album-actions">
          <button className="spotify-secondary" onClick={onOpenSpotify}>Player</button>
          {track?.external_urls?.spotify && <a className="spotify-secondary" href={track.external_urls.spotify} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /> Open in Spotify</a>}
        </div>
      </section>
    </div>
  );
}

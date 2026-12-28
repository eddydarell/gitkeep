import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Laptop, Loader2, Music2, Pause, Play, Search, SkipBack, SkipForward, Smartphone, Speaker, Volume2, X } from "lucide-react";
import { formatTime, smallestArt, spotifyApi, type SpotifyDevice, type SpotifyTrack } from "../spotify";
import type { SpotifyHook } from "../useSpotify";
import "./SpotifyPanel.css";
import { useModalFocus } from "../useModalFocus";

interface SpotifyPanelProps {
  spotify: SpotifyHook;
  onClose: () => void;
}

function DeviceIcon({ type }: { type: string }) {
  if (type === "Smartphone" || type === "Tablet") return <Smartphone size={15} />;
  if (type === "Computer") return <Laptop size={15} />;
  return <Speaker size={15} />;
}

export function SpotifyPanel({ spotify, onClose }: SpotifyPanelProps) {
  const dialog = useRef<HTMLElement>(null);
  useModalFocus(dialog, onClose);
  const { status, playback, devices, localDeviceId, busy, error, playerError, enableLocalPlayer, refresh, control } = spotify;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SpotifyTrack[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [tick, setTick] = useState(0);
  const [volume, setVolume] = useState<number | null>(null);
  const stamp = useRef(Date.now());
  const volumeTimer = useRef<number | null>(null);

  const ready = Boolean(status?.ok);
  useEffect(() => { if (ready) void enableLocalPlayer(); }, [ready, enableLocalPlayer]);
  useEffect(() => { stamp.current = Date.now(); }, [playback]);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { setVolume(null); }, [playback?.device?.id]);

  const track = playback?.item ?? null;
  const active = devices.find((device) => device.is_active) ?? null;
  const progress = track ? Math.min(track.duration_ms, (playback?.progress_ms ?? 0) + (playback?.is_playing ? Date.now() - stamp.current : 0)) : 0;
  void tick;
  const deviceVolume = volume ?? active?.volume_percent ?? playback?.device?.volume_percent ?? 50;
  const art = track ? smallestArt(track) : undefined;
  const unusable = status && !status.ok;

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) { setResults(null); return; }
    if (!spotify.enabled) { setSearchError("Spotify is paused while demo mode is active."); return; }
    setSearching(true);
    setSearchError("");
    try {
      setResults(await spotifyApi.search(query.trim()));
    } catch (issue) {
      setSearchError(issue instanceof Error ? issue.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const changeVolume = (value: number) => {
    setVolume(value);
    if (volumeTimer.current !== null) window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => void control({ action: "volume", volume: value, deviceId: active?.id ?? undefined }), 200);
  };

  const pickDevice = (device: SpotifyDevice) => {
    if (device.id) void control({ action: "transfer", deviceId: device.id, play: Boolean(playback?.is_playing) });
  };

  const playHere = () => {
    if (localDeviceId) void control({ action: "transfer", deviceId: localDeviceId, play: true });
  };

  return (
    <div className="modal-backdrop quest-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="quest-modal spotify-modal" role="dialog" aria-modal="true" aria-labelledby="spotify-heading">
        <header className="quest-header">
          <div className="quest-emblem"><Music2 size={20} /></div>
          <div className="quest-header-title">
            <span className="eyebrow">THE VILLAGE LYRE</span>
            <h2 id="spotify-heading">Spotify</h2>
            {status?.ok && <small>{status.name ? `Signed in as ${status.name}` : "Connected"}{status.premium === false ? " · free account" : ""}{status.loggedIn && <> · <button className="spotify-link" onClick={() => void spotifyApi.logout().then(refresh)}>Log out</button></>}</small>}
          </div>
          <button className="icon-button" aria-label="Close Spotify" onClick={onClose}><X size={18} /></button>
        </header>

        {!status && <div className="quest-loading"><Loader2 size={20} className="spin" />Tuning the lyre…</div>}

        {unusable && status.code === "needs-login" && (
          <div className="spotify-setup">
            <Music2 size={18} />
            <div>
              <strong>{status.loggedIn ? "Log in again" : "Log in with Spotify"}</strong>
              <p>{status.loggedIn ? status.error : "Approve the village once and it will keep itself signed in. Playing in the village needs Spotify Premium."}</p>
              <p>In your Spotify app's dashboard settings, add this Redirect URI first: <code>{status.redirectUri}</code></p>
              <a className="spotify-primary" href="/api/spotify/login">Log in with Spotify</a>
            </div>
          </div>
        )}

        {unusable && status.code !== "needs-login" && (
          <div className="spotify-setup">
            <AlertTriangle size={18} />
            <div>
              <strong>{status.code === "demo" ? "Spotify is paused in demo mode" : !status.configured ? "Spotify is not connected" : status.code === "rate-limited" ? "Spotify is rate limiting this app" : "Spotify did not accept the login"}</strong>
              <p>{status.error}</p>
              {status.code === "demo" ? null : status.code === "rate-limited"
                ? <p>The lyre will retry on its own; "Check again" tries now.</p>
                : status.canLogin
                  ? <p>Log in again to get a fresh session. Redirect URI to register: <code>{status.redirectUri}</code></p>
                  : <p>Add <code>SPOTIFY_CLIENT_ID</code> and <code>SPOTIFY_CLIENT_SECRET</code> from your Spotify app to <code>.env</code>. The file is re-read every time, so no restart is needed.</p>}
              {status.code !== "demo" && <button className="spotify-primary" onClick={() => void refresh()}>Check again</button>}
              {status.canLogin && status.code !== "rate-limited" && <a className="spotify-secondary" href="/api/spotify/login">Log in with Spotify</a>}
            </div>
          </div>
        )}

        {status?.ok && (
          <div className="spotify-body">
            <div className="spotify-now">
              {art ? <img className="spotify-art" src={art} alt="" /> : <div className="spotify-art empty"><Music2 size={26} /></div>}
              <div className="spotify-track">
                <strong title={track?.name}>{track?.name ?? "Nothing playing"}</strong>
                <span>{track ? track.artists.map((artist) => artist.name).join(", ") : "Search for a song or pick a device"}</span>
                {track && (
                  <div className="spotify-progress">
                    <small>{formatTime(progress)}</small>
                    <input type="range" min={0} max={track.duration_ms} value={progress} aria-label="Position" onChange={(event) => void control({ action: "seek", positionMs: Number(event.target.value), deviceId: active?.id ?? undefined })} />
                    <small>{formatTime(track.duration_ms)}</small>
                  </div>
                )}
              </div>
            </div>

            <div className="spotify-controls">
              <button aria-label="Previous" disabled={busy || !track} onClick={() => void control({ action: "previous", deviceId: active?.id ?? undefined })}><SkipBack size={18} /></button>
              <button className="spotify-play" aria-label={playback?.is_playing ? "Pause" : "Play"} disabled={busy} onClick={() => void control(playback?.is_playing ? { action: "pause", deviceId: active?.id ?? undefined } : { action: "play", deviceId: active?.id ?? undefined })}>
                {busy ? <Loader2 size={20} className="spin" /> : playback?.is_playing ? <Pause size={20} /> : <Play size={20} />}
              </button>
              <button aria-label="Next" disabled={busy || !track} onClick={() => void control({ action: "next", deviceId: active?.id ?? undefined })}><SkipForward size={18} /></button>
              <label className="spotify-volume"><Volume2 size={15} /><input type="range" min={0} max={100} value={deviceVolume} aria-label="Volume" disabled={!active} onChange={(event) => changeVolume(Number(event.target.value))} /></label>
            </div>

            {(error || playerError) && <div className="quest-error"><AlertTriangle size={14} />{playerError || error}</div>}

            <h3 className="spotify-heading">Devices</h3>
            <ul className="spotify-devices">
              {devices.map((device) => (
                <li key={device.id ?? device.name}>
                  <button className={device.is_active ? "on" : ""} disabled={!device.id || busy} onClick={() => pickDevice(device)}>
                    <DeviceIcon type={device.type} />
                    <span>{device.id === localDeviceId ? "This village" : device.name}</span>
                    <small>{device.is_active ? "playing here" : device.type}</small>
                  </button>
                </li>
              ))}
              {!devices.length && <li className="spotify-empty">No devices yet. Open Spotify on a phone or computer, or play in the village.</li>}
            </ul>
            {!localDeviceId && !playerError && <div className="spotify-empty"><Loader2 size={13} className="spin" /> Connecting the village player…</div>}
            {localDeviceId && active?.id !== localDeviceId && <button className="spotify-secondary" disabled={busy} onClick={playHere}>Play in the village</button>}

            <h3 className="spotify-heading">Find a song</h3>
            <form className="spotify-search" onSubmit={(event) => void search(event)}>
              <Search size={15} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Song, artist or album" aria-label="Search Spotify" />
              <button type="submit" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
            </form>
            {searchError && <div className="quest-error"><AlertTriangle size={14} />{searchError}</div>}
            {results && (
              <ul className="spotify-results">
                {results.map((item) => (
                  <li key={item.uri}>
                    <button disabled={busy} onClick={() => void control({ action: "play", uris: [item.uri] })}>
                      <Play size={13} />
                      <span><strong>{item.name}</strong><small>{item.artists.map((artist) => artist.name).join(", ")}</small></span>
                      <small>{formatTime(item.duration_ms)}</small>
                    </button>
                  </li>
                ))}
                {!results.length && <li className="spotify-empty">No songs found.</li>}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

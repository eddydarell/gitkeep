import { useCallback, useEffect, useRef, useState } from "react";
import { spotifyApi, targetDevice, SpotifyRequestError, type SpotifyControl, type SpotifyDevice, type SpotifyPlayback, type SpotifyStatus } from "./spotify";

const SDK_URL = "https://sdk.scdn.co/spotify-player.js";
const PLAYER_NAME = "Gitkeep Village";
const POLL_MS = 4000;

interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement(): Promise<void>;
  addListener(event: string, callback: (data: any) => void): void;
}

declare global {
  interface Window {
    Spotify?: { Player: new (options: { name: string; getOAuthToken: (callback: (token: string) => void) => void; volume?: number }) => SdkPlayer };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

let sdkLoading: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve();
  sdkLoading ??= new Promise<void>((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve();
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.onerror = () => {
      sdkLoading = null;
      reject(new Error("Could not load the Spotify Web Playback SDK."));
    };
    document.head.appendChild(script);
  });
  return sdkLoading;
}

export interface SpotifyHook {
  enabled: boolean;
  status: SpotifyStatus | null;
  playback: SpotifyPlayback | null;
  /** `Date.now()` when `playback` was read, so its progress can be carried forward. */
  playbackAt: number;
  devices: SpotifyDevice[];
  localDeviceId: string | null;
  playing: boolean;
  busy: boolean;
  error: string;
  playerError: string;
  /** Loads the Web Playback SDK and registers the village as a Spotify device; call from a click. */
  enableLocalPlayer: () => Promise<void>;
  refresh: () => Promise<void>;
  control: (control: SpotifyControl) => Promise<boolean>;
}

/** Spotify state for the village: status, what is playing anywhere, devices, and the in-browser player. */
export function useSpotify(enabled: boolean): SpotifyHook {
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [playback, setPlayback] = useState<SpotifyPlayback | null>(null);
  const [playbackAt, setPlaybackAt] = useState(0);
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [localDeviceId, setLocalDeviceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [playerError, setPlayerError] = useState("");
  const playerRef = useRef<SdkPlayer | null>(null);
  const localIdRef = useRef<string | null>(null);
  const devicesRef = useRef<SpotifyDevice[]>([]);
  const refreshTimer = useRef<number | null>(null);
  const configuredRef = useRef(true);
  const pausedUntil = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const current = await spotifyApi.status();
      setStatus(current);
      configuredRef.current = current.configured;
      pausedUntil.current = current.code === "rate-limited" ? Date.now() + (current.retryAfter ?? 300) * 1000 : 0;
      if (!current.ok) {
        setPlayback(null);
        setDevices([]);
        devicesRef.current = [];
        return;
      }
      const snapshot = await spotifyApi.player();
      setPlayback(snapshot.state);
      setPlaybackAt(Date.now());
      setDevices(snapshot.devices);
      devicesRef.current = snapshot.devices;
      setError("");
    } catch (issue) {
      if (issue instanceof SpotifyRequestError && issue.code === "rate-limited") pausedUntil.current = Date.now() + (issue.retryAfter ?? 300) * 1000;
      setError(issue instanceof Error ? issue.message : "Spotify could not be reached.");
    }
  }, [enabled]);

  const refreshSoon = useCallback(() => {
    if (!enabled) return;
    if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => { refreshTimer.current = null; void refresh(); }, 350);
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
      playerRef.current?.disconnect();
      playerRef.current = null;
      localIdRef.current = null;
      setLocalDeviceId(null);
      setStatus({ configured: false, ok: false, error: "Spotify is paused while demo mode is active.", code: "demo" });
      setPlayback(null);
      setDevices([]);
      devicesRef.current = [];
      return;
    }
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden && configuredRef.current && Date.now() >= pausedUntil.current) void refresh(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, refresh]);

  useEffect(() => () => {
    if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    playerRef.current?.disconnect();
    playerRef.current = null;
  }, []);

  const enableLocalPlayer = useCallback(async () => {
    if (!enabled) {
      setPlayerError("Spotify is paused while demo mode is active.");
      return;
    }
    setPlayerError("");
    try {
      await loadSdk();
      if (playerRef.current) {
        await playerRef.current.activateElement();
        return;
      }
      const player = new window.Spotify!.Player({
        name: PLAYER_NAME,
        volume: 0.6,
        getOAuthToken: (callback) => { void spotifyApi.token().then(callback).catch(() => setPlayerError("Could not get a Spotify token.")); },
      });
      player.addListener("ready", ({ device_id }: { device_id: string }) => {
        localIdRef.current = device_id;
        setLocalDeviceId(device_id);
        void refresh();
      });
      player.addListener("not_ready", () => {
        localIdRef.current = null;
        setLocalDeviceId(null);
      });
      player.addListener("player_state_changed", () => refreshSoon());
      player.addListener("initialization_error", ({ message }: { message: string }) => setPlayerError(`This browser cannot play Spotify here: ${message}`));
      player.addListener("authentication_error", ({ message }: { message: string }) => setPlayerError(`Spotify rejected the token: ${message}. It needs the "streaming" scope.`));
      player.addListener("account_error", ({ message }: { message: string }) => setPlayerError(`${message}. Playing in the village needs Spotify Premium.`));
      player.addListener("playback_error", ({ message }: { message: string }) => setPlayerError(message));
      playerRef.current = player;
      await player.activateElement();
      if (!(await player.connect())) setPlayerError("The village could not connect to Spotify.");
    } catch (issue) {
      setPlayerError(issue instanceof Error ? issue.message : "Could not start the Spotify player.");
    }
  }, [enabled, refresh, refreshSoon]);

  const control = useCallback(async (request: SpotifyControl) => {
    if (!enabled) {
      setError("Spotify is paused while demo mode is active.");
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const needsDevice = request.action === "play" && !request.deviceId;
      const body = needsDevice ? { ...request, deviceId: targetDevice(devicesRef.current, localIdRef.current) } : request;
      await spotifyApi.control(body);
      refreshSoon();
      return true;
    } catch (issue) {
      setError(issue instanceof SpotifyRequestError || issue instanceof Error ? issue.message : "Spotify refused the request.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [enabled, refreshSoon]);

  return { enabled, status, playback, playbackAt, devices, localDeviceId, playing: Boolean(playback?.is_playing), busy, error, playerError, enableLocalPlayer, refresh, control };
}

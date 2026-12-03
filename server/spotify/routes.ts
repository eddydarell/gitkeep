import type { Express, Request, Response } from "express";
import { SpotifyApi, SpotifyError, validControl } from "./api.js";
import { SpotifyAuth } from "./auth.js";
import { LyricsService } from "./lyrics.js";

function fail(res: Response, error: unknown) {
  if (error instanceof SpotifyError) return res.status(error.status).json({ error: error.message, code: error.code, retryAfter: error.retryAfter });
  res.status(502).json({ error: "Could not reach Spotify", code: "failed" });
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function registerSpotifyRoutes(app: Express, auth = new SpotifyAuth(), api = new SpotifyApi(auth), lyrics = new LyricsService()): void {
  app.get("/api/spotify/status", async (req, res) => {
    const canLogin = await auth.canLogin();
    const loggedIn = await auth.loggedIn();
    const base = { canLogin, loggedIn, redirectUri: await auth.redirectUri(req.headers.host ?? "127.0.0.1:5173") };
    try {
      const missing = await auth.missingScopes();
      if (missing.length) {
        return res.json({ ...base, configured: true, ok: false, code: "needs-login", error: `This login was not granted: ${missing.join(", ")}. Log in again to give the village those permissions.` });
      }
      const me = await api.profile();
      res.json({ ...base, configured: true, ok: true, name: me?.display_name ?? me?.id ?? "", premium: me?.product ? me.product === "premium" : undefined, product: me?.product ?? "" });
    } catch (error) {
      if (error instanceof SpotifyError && error.code === "no-token") {
        return res.json({ ...base, configured: canLogin, ok: false, error: canLogin ? "Log in with Spotify to play music in the village." : error.message, code: canLogin ? "needs-login" : "no-token" });
      }
      if (error instanceof SpotifyError) return res.json({ ...base, configured: true, ok: false, error: error.message, code: error.code, retryAfter: error.retryAfter });
      res.json({ ...base, configured: true, ok: false, error: "Could not reach Spotify", code: "failed" });
    }
  });

  // The authorization code flow: send the user to Spotify, which returns them to /callback with a code.
  app.get("/api/spotify/login", async (req, res) => {
    try {
      const scopes = typeof req.query.scopes === "string" ? req.query.scopes.split(/[ ,]+/).filter(Boolean) : undefined;
      res.redirect(await auth.loginUrl(req.headers.host ?? "127.0.0.1:5173", { scopes, showDialog: req.query.show_dialog === "true" }));
    } catch (error) {
      res.status(400).type("html").send(`<p>${escapeHtml(error instanceof Error ? error.message : "Could not start the Spotify login.")}</p>`);
    }
  });
  app.get("/api/spotify/callback", async (req: Request, res: Response) => {
    const { code, state, error } = req.query;
    if (typeof error === "string") {
      const hint = error === "server_error"
        ? "<p>Spotify failed on its own side after you logged in; the village's request was valid. Things that cause this: the Spotify account is not listed under <em>User Management</em> in the app's dashboard settings (apps in development mode only serve listed users); the app owner's account is not Premium; the app's development-mode quota is used up (the API then answers 429 QUOTA_EXCEEDED with a wait of many hours); or a problem with the account itself. Add the account you are logging in with, then try again, ideally in a private window.</p>"
        : error === "access_denied" ? "<p>The approval was declined.</p>" : "";
      return res.status(400).type("html").send(`<p>Spotify did not grant access: ${escapeHtml(error)}.</p>${hint}<p><a href="/api/spotify/login">Try again</a> · <a href="/">Back to the village</a></p>`);
    }
    if (typeof code !== "string" || typeof state !== "string") return res.status(400).type("html").send("<p>Missing authorization code.</p>");
    try {
      await auth.complete(code, state);
      res.redirect("/?spotify=open");
    } catch (failure) {
      res.status(400).type("html").send(`<p>${escapeHtml(failure instanceof Error ? failure.message : "Spotify login failed.")}</p><p><a href="/api/spotify/login">Try again</a> · <a href="/">Back to the village</a></p>`);
    }
  });
  app.post("/api/spotify/logout", async (_req, res) => {
    await auth.logout();
    res.json({ ok: true });
  });

  // POST so the request guard applies: only the village page may ask for the raw token the Web Playback SDK needs.
  app.post("/api/spotify/token", async (_req, res) => {
    try {
      res.json({ token: await api.token() });
    } catch (error) {
      fail(res, error);
    }
  });
  app.get("/api/spotify/player", async (_req, res) => {
    try {
      res.json(await api.player());
    } catch (error) {
      fail(res, error);
    }
  });
  app.get("/api/spotify/search", async (req, res) => {
    const query = String(req.query.q ?? "").trim().slice(0, 100);
    if (!query) return res.json({ tracks: [] });
    try {
      res.json({ tracks: (await api.search(query))?.tracks.items ?? [] });
    } catch (error) {
      fail(res, error);
    }
  });
  app.get("/api/spotify/lyrics", async (req, res) => {
    const track = String(req.query.track ?? "").trim().slice(0, 200);
    const artist = String(req.query.artist ?? "").trim().slice(0, 200);
    const album = String(req.query.album ?? "").trim().slice(0, 200);
    const duration = Number(req.query.duration);
    if (!track || !artist) return res.status(400).json({ error: "Give a track and an artist" });
    const found = await lyrics.find({ track, artist, album: album || undefined, durationSec: Number.isFinite(duration) && duration > 0 ? duration : undefined });
    res.json({ lyrics: found });
  });
  app.post("/api/spotify/control", async (req, res) => {
    if (!validControl(req.body)) return res.status(400).json({ error: "Unknown playback request" });
    try {
      await api.control(req.body);
      res.json({ ok: true });
    } catch (error) {
      fail(res, error);
    }
  });
}

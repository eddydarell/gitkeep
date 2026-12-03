import type { Express } from "express";
import { relative } from "node:path";
import { sanitizeSession } from "../../src/pomodoro.js";
import type { StatsService } from "../stats/service.js";
import { PomodoroStore, isDirectory, listTracks, resolveMusicDir, trackPath } from "./store.js";

const DEMO_REALM = "demo-village";

export async function createPomodoroStore(dir?: string) {
  return new PomodoroStore({ dir }).load();
}

/** Sessions (`/api/pomodoro/sessions`) and the local focus-music folder (`/api/pomodoro/music`). */
export function registerPomodoroRoutes(app: Pick<Express, "get" | "post" | "patch" | "delete">, store: PomodoroStore, getStats: () => StatsService | null) {
  app.get("/api/pomodoro/sessions", (_req, res) => {
    res.json({ sessions: store.list() });
  });

  app.post("/api/pomodoro/sessions", async (req, res) => {
    const record = sanitizeSession(req.body);
    if (!record) return res.status(400).json({ error: "That is not a valid session" });
    const { record: saved, created } = await store.add(record);
    if (created) {
      getStats()?.record({
        type: "pomodoro", status: saved.status, kind: saved.kind, focusMs: saved.focusMs, endedAt: saved.endedAt,
        withAgents: saved.agents.length > 0, realmId: saved.realmId && saved.realmId !== DEMO_REALM ? saved.realmId : undefined,
      });
    }
    res.status(created ? 201 : 200).json({ session: saved, created });
  });

  app.patch("/api/pomodoro/sessions/:id", async (req, res) => {
    const body = (req.body ?? {}) as { name?: unknown; notes?: unknown; goal?: unknown };
    const session = await store.update(req.params.id, {
      name: typeof body.name === "string" ? body.name : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      goal: typeof body.goal === "string" ? body.goal : undefined,
    });
    if (!session) return res.status(404).json({ error: "Session not found" });
    res.json({ session });
  });

  app.delete("/api/pomodoro/sessions/:id", async (req, res) => {
    if (!(await store.remove(req.params.id))) return res.status(404).json({ error: "Session not found" });
    res.json({ ok: true });
  });

  app.get("/api/pomodoro/music", async (_req, res) => {
    const dir = store.musicDir;
    const exists = await isDirectory(dir);
    res.json({ dir, defaultDir: store.defaultMusicDir, custom: dir !== store.defaultMusicDir, exists, tracks: exists ? await listTracks(dir) : [] });
  });

  app.post("/api/pomodoro/music/folder", async (req, res) => {
    const input = (req.body as { dir?: unknown } | undefined)?.dir;
    if (input === null || input === "") {
      await store.setMusicDir(null);
      return res.json({ dir: store.musicDir });
    }
    const dir = typeof input === "string" && input.length < 1000 ? resolveMusicDir(input) : null;
    if (!dir) return res.status(400).json({ error: "Enter an absolute folder path, such as ~/Music/focus" });
    if (!(await isDirectory(dir))) return res.status(400).json({ error: "That folder does not exist" });
    await store.setMusicDir(dir);
    res.json({ dir });
  });

  app.get("/api/pomodoro/music/:id", async (req, res) => {
    const root = store.musicDir;
    const file = await trackPath(root, req.params.id);
    if (!file) return res.status(404).json({ error: "Track not found" });
    res.sendFile(relative(root, file), { root, dotfiles: "deny", maxAge: 0 });
  });
}

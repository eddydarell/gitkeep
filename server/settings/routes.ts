import type { Express } from "express";
import { sanitizeSettingsPatch } from "../../src/syncedSettings.js";
import { readStore, updateStore } from "../store.js";

/** The interface preferences the browser and the desktop app share. Only keys in src/syncedSettings.ts are accepted. */
export function registerSettingsRoutes(app: Pick<Express, "get" | "post">) {
  app.get("/api/settings", async (_req, res) => {
    res.json({ settings: (await readStore()).settings });
  });
  app.post("/api/settings", async (req, res) => {
    const patch = sanitizeSettingsPatch(req.body?.settings);
    if (!patch) return res.status(400).json({ error: "Unknown or oversized setting" });
    await updateStore((store) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete store.settings[key];
        else store.settings[key] = value;
      }
    });
    res.json({ settings: (await readStore()).settings });
  });
}

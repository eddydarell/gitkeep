import type { Express } from "express";
import { sanitizeSettingsPatch } from "../../src/syncedSettings.js";
import { retainChronicle } from "../../src/chronicle.js";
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
      if (Object.hasOwn(patch, "gitkeep-chronicle-retention-days")) {
        store.chronicle = retainChronicle(store.chronicle, store.settings["gitkeep-chronicle-retention-days"]);
      }
    });
    res.json({ settings: (await readStore()).settings });
  });
  app.post("/api/chronicle/clear", async (_req, res) => {
    let deleted = 0;
    await updateStore((store) => {
      deleted = store.chronicle.length;
      store.chronicle = [];
      store.queuedAnimations = [];
    });
    res.json({ deleted });
  });
}

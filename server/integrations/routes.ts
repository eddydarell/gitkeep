import type { Express, Request, Response } from "express";
import type { IntegrationNotices, IntegrationStatus } from "../../src/integrationTypes.js";
import type { IntegrationManager } from "./manager.js";
import { IntegrationError } from "./types.js";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function fail(res: Response, error: unknown) {
  if (error instanceof IntegrationError) return res.status(error.status).json({ error: error.message });
  res.status(500).json({ error: "The integration request could not be completed." });
}

function parseProvider(value: unknown): string {
  if (value !== "google" && value !== "microsoft") throw new IntegrationError(400, "Unknown integration provider.");
  return value;
}

export function registerIntegrationRoutes(app: Express, manager: IntegrationManager): void {
  app.get("/api/integrations", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await manager.status());
  });

  app.get("/api/integrations/notices", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(manager.notices());
  });

  app.post("/api/integrations/providers/:provider/credentials", async (req, res) => {
    try {
      const provider = parseProvider(req.params.provider);
      const body = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      res.json(await manager.saveProviderCredentials(provider, { clientId: body.clientId, clientSecret: body.clientSecret }));
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/settings", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const input: { quietHoursEnabled?: boolean; quietStart?: string; quietEnd?: string } = {};
      if ("quietHoursEnabled" in body) {
        if (typeof body.quietHoursEnabled !== "boolean") throw new IntegrationError(400, "quietHoursEnabled must be a boolean.");
        input.quietHoursEnabled = body.quietHoursEnabled;
      }
      if ("quietStart" in body) {
        if (typeof body.quietStart !== "string") throw new IntegrationError(400, "Quiet hours must be a valid time.");
        input.quietStart = body.quietStart;
      }
      if ("quietEnd" in body) {
        if (typeof body.quietEnd !== "string") throw new IntegrationError(400, "Quiet hours must be a valid time.");
        input.quietEnd = body.quietEnd;
      }
      res.json(await manager.setSettings(input));
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/refresh", async (_req, res) => {
    try {
      res.json(await manager.refresh());
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/:provider/connect", async (req: Request, res: Response) => {
    try {
      const provider = parseProvider(req.params.provider);
      const host = req.headers.host ?? "127.0.0.1:4174";
      res.json({ url: await manager.connectUrl(provider, host) });
    } catch (error) { fail(res, error); }
  });

  app.get("/api/integrations/:provider/callback", async (req: Request, res: Response) => {
    const { code, state, error, error_description: description } = req.query;
    if (typeof error === "string") {
      return res.status(400).type("html").send(`<p>Sign-in was not completed: ${escapeHtml(error_description_text(description) || error)}.</p><p><a href="/">Back to the village</a> and try again in Settings → Integrations.</p>`);
    }
    if (typeof code !== "string" || typeof state !== "string") return res.status(400).type("html").send("<p>Missing authorization code.</p><p><a href=\"/\">Back to the village</a></p>");
    try {
      await manager.completeConnect(parseProvider(req.params.provider), code, state);
      res.redirect("/?integrations=open");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Sign-in failed.";
      res.status(400).type("html").send(`<p>${escapeHtml(message)}</p><p><a href="/">Back to the village</a> and try again in Settings → Integrations.</p>`);
    }
  });

  app.post("/api/integrations/accounts/:id/settings", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
      res.json(await manager.updateAccount(req.params.id, body));
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/accounts/:id/calendars", async (req, res) => {
    try {
      res.json(await manager.setCalendars(req.params.id, req.body?.calendars));
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/accounts/:id/refresh", async (req, res) => {
    try {
      res.json(await manager.refresh(req.params.id));
    } catch (error) { fail(res, error); }
  });

  app.post("/api/integrations/accounts/:id/disconnect", async (req, res) => {
    try {
      res.json(await manager.disconnectAccount(req.params.id));
    } catch (error) { fail(res, error); }
  });
}

function error_description_text(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200) : "";
}

/** SSE: 'integrations' (IntegrationStatus), 'integration.notices' (IntegrationNotices), 'integration.announce' ({ text }). */
export function onIntegrationEvents(manager: IntegrationManager, broadcast: (type: string, payload: unknown) => void): () => void {
  const onStatus = (status: IntegrationStatus) => broadcast("integrations", status);
  const onNotices = (notices: IntegrationNotices) => broadcast("integration.notices", notices);
  const onAnnounce = (text: string) => broadcast("integration.announce", { text });
  manager.on("status", onStatus);
  manager.on("notices", onNotices);
  manager.on("announce", onAnnounce);
  return () => {
    manager.off("status", onStatus);
    manager.off("notices", onNotices);
    manager.off("announce", onAnnounce);
  };
}

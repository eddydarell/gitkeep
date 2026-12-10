import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ServerConfig {
  id: string;
  label: string;
  adapter: string;
  transport: "stdio" | "http";
  command?: string;
  args: string[];
  cwd?: string;
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  enabled: boolean;
  /** Can only narrow the adapter's own read-only tool list, never widen it. */
  allowTools?: string[];
  options: Record<string, unknown>;
  pollSeconds: number;
}

export interface McpConfigResult {
  servers: ServerConfig[];
  problems: string[];
}

export interface LoadedMcpConfig extends McpConfigResult {
  path: string;
  exists: boolean;
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

export const mcpConfigPath = () => join(homedir(), ".gitkeep", "mcp.json");

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : null;
}

/** Replaces ${NAME} with the environment variable; secrets stay out of the file. Returns the missing names. */
function interpolate(value: string, env: NodeJS.ProcessEnv, missing: string[]) {
  return value.replace(VARIABLE, (_match, name: string) => {
    const found = env[name];
    if (found === undefined || found === "") missing.push(name);
    return found ?? "";
  });
}

function stringMap(value: unknown, env: NodeJS.ProcessEnv, missing: string[]): Record<string, string> | null {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") return null;
    out[key] = interpolate(item, env, missing);
  }
  return out;
}

/** Expands optional adapter options; an unset placeholder omits that option instead of disabling the connector. */
function interpolateOption(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === "string") {
    const absent: string[] = [];
    const result = interpolate(value, env, absent);
    return absent.length ? undefined : result;
  }
  if (Array.isArray(value)) return value.flatMap((item) => {
    const resolved = interpolateOption(item, env);
    return resolved === undefined ? [] : [resolved];
  });
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    const resolved = interpolateOption(item, env);
    return resolved === undefined ? [] : [[key, resolved]];
  }));
  return value;
}

function allowedUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  } catch {
    return false;
  }
}

/** Validates the parsed mcp.json. Bad entries are reported and skipped; the others still run. */
export function parseMcpConfig(raw: unknown, known: string[], env: NodeJS.ProcessEnv = process.env): McpConfigResult {
  const problems: string[] = [];
  const servers: ServerConfig[] = [];
  if (!isRecord(raw) || !isRecord(raw.servers)) return { servers, problems: ['mcp.json must contain a "servers" object'] };
  for (const [id, entry] of Object.entries(raw.servers)) {
    const fail = (reason: string) => problems.push(`${id}: ${reason}`);
    if (!ID.test(id)) { fail("id must be lowercase letters, digits and dashes"); continue; }
    if (!isRecord(entry)) { fail("must be an object"); continue; }
    const adapter = typeof entry.adapter === "string" ? entry.adapter : "";
    if (!known.includes(adapter)) { fail(`unknown adapter "${adapter}" (available: ${known.join(", ")})`); continue; }
    const transport = entry.type === "http" || entry.type === "remote" ? "http" : entry.type === "stdio" || entry.type === "local" ? "stdio" : null;
    if (!transport) { fail('type must be "stdio" or "http"'); continue; }
    const missing: string[] = [];
    const env_ = stringMap(entry.env, env, missing);
    const headers = stringMap(entry.headers, env, missing);
    const rawArgs = entry.args === undefined ? [] : strings(entry.args);
    const args = rawArgs?.map((arg) => interpolate(arg, env, missing)) ?? null;
    if (!env_ || !headers || !args) { fail("env, headers and args must be strings"); continue; }
    if (transport === "stdio" && (typeof entry.command !== "string" || !entry.command.trim())) { fail("stdio servers need a command"); continue; }
    const url = typeof entry.url === "string" ? interpolate(entry.url, env, missing) : undefined;
    const options = isRecord(entry.options) ? interpolateOption(entry.options, env) as Record<string, unknown> : {};
    if (transport === "http" && (!url || !allowedUrl(url))) { fail("http servers need an https url (http is only allowed for localhost)"); continue; }
    if (missing.length) { fail(`set the environment variable${missing.length > 1 ? "s" : ""} ${[...new Set(missing)].join(", ")}`); continue; }
    const allow = entry.allowTools === undefined ? undefined : strings(entry.allowTools);
    if (allow === null) { fail("allowTools must be a list of tool names"); continue; }
    const poll = Number(entry.pollSeconds ?? 60);
    servers.push({
      id,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim().slice(0, 60) : id,
      adapter,
      transport,
      command: typeof entry.command === "string" ? entry.command : undefined,
      args,
      cwd: typeof entry.cwd === "string" ? entry.cwd : undefined,
      env: env_,
      url,
      headers,
      enabled: entry.enabled !== false,
      allowTools: allow,
      options,
      pollSeconds: Number.isFinite(poll) ? Math.min(3600, Math.max(30, Math.round(poll))) : 60,
    });
  }
  return { servers, problems };
}

/**
 * Reads ~/.gitkeep/mcp.json. A server entry is a command the bridge will run, so the file is refused unless the
 * current user owns it and nobody else can write to it. Only this file defines servers; no request can.
 */
export async function loadMcpConfig(known: string[], path = mcpConfigPath(), env: NodeJS.ProcessEnv = process.env): Promise<LoadedMcpConfig> {
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { path, exists: false, servers: [], problems: [] };
    return { path, exists: true, servers: [], problems: [`Could not read ${path}`] };
  }
  const uid = process.getuid?.();
  if (uid !== undefined && info.uid !== uid) return { path, exists: true, servers: [], problems: [`${path} is not owned by you, so it was ignored`] };
  if (info.mode & 0o022) return { path, exists: true, servers: [], problems: [`${path} can be changed by other users, so it was ignored. Run: chmod 600 ${path}`] };
  try {
    return { path, exists: true, ...parseMcpConfig(JSON.parse(await readFile(path, "utf8")), known, env) };
  } catch {
    return { path, exists: true, servers: [], problems: [`${path} is not valid JSON`] };
  }
}

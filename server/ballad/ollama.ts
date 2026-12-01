export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface OllamaModel {
  name: string;
  size?: number;
  family?: string;
  capabilities?: string[];
}

export type ListResult = { ok: true; models: OllamaModel[] } | { ok: false; reason: string };
export type GenerateResult = { ok: true; text: string } | { ok: false; reason: string };

export interface OllamaOptions {
  fetchImpl?: FetchLike;
  host?: string;
}

type Dynamic = Record<string, unknown>;
const record = (value: unknown): Dynamic => (typeof value === "object" && value !== null ? value as Dynamic : {});

export function ollamaHost(host = process.env.OLLAMA_HOST): string {
  let value = (host ?? "").trim() || "http://127.0.0.1:11434";
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  return value.replace(/\/+$/, "");
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 120);

async function request(path: string, opts: OllamaOptions, timeoutMs: number, init?: { method: string; body: string }) {
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${ollamaHost(opts.host)}${path}`, {
      ...init,
      headers: init ? { "content-type": "application/json" } : undefined,
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false as const, reason: `Ollama responded ${response.status}` };
    return { ok: true as const, body: record(await response.json()) };
  } catch (error) {
    return { ok: false as const, reason: controller.signal.aborted ? "Ollama timed out" : describe(error) };
  } finally {
    clearTimeout(timer);
  }
}

export function isEmbeddingOnly(model: { name: string; family?: string; capabilities?: string[] }): boolean {
  const name = model.name.toLowerCase();
  const family = (model.family ?? "").toLowerCase();
  if (model.capabilities?.length) {
    const caps = model.capabilities.map((c) => c.toLowerCase());
    if (caps.includes("embedding") && !caps.includes("completion")) return true;
  }
  return family.includes("bert") || name.includes("embed");
}

const isVision = (model: OllamaModel) => !!model.capabilities?.some((c) => c.toLowerCase() === "vision") || /vision|llava|-vl\b|moondream/i.test(model.name);

/** Text models first, then vision models; alphabetical within each group. */
export function sortModels(models: OllamaModel[]): OllamaModel[] {
  return [...models].sort((a, b) => Number(isVision(a)) - Number(isVision(b)) || a.name.localeCompare(b.name));
}

export async function listModels(opts: OllamaOptions = {}): Promise<ListResult> {
  const result = await request("/api/tags", opts, 3000);
  if (!result.ok) return result;
  const raw = Array.isArray(result.body.models) ? result.body.models : [];
  const models: OllamaModel[] = [];
  for (const item of raw) {
    const entry = record(item);
    const name = typeof entry.name === "string" ? entry.name : typeof entry.model === "string" ? entry.model : "";
    if (!name) continue;
    const details = record(entry.details);
    const model: OllamaModel = { name };
    if (typeof entry.size === "number") model.size = entry.size;
    if (typeof details.family === "string") model.family = details.family;
    else if (Array.isArray(details.families) && typeof details.families[0] === "string") model.family = details.families[0];
    if (Array.isArray(entry.capabilities)) model.capabilities = entry.capabilities.filter((c): c is string => typeof c === "string");
    if (Array.isArray(details.families) && details.families.some((f) => typeof f === "string" && f.toLowerCase().includes("bert")) && !model.family?.toLowerCase().includes("bert")) model.family = "bert";
    if (!isEmbeddingOnly(model)) models.push(model);
  }
  return { ok: true, models: sortModels(models) };
}

export async function generate(model: string, prompt: string, options: OllamaOptions & { timeoutMs?: number } = {}): Promise<GenerateResult> {
  const result = await request("/api/generate", options, options.timeoutMs ?? 20000, {
    method: "POST",
    body: JSON.stringify({ model, prompt, stream: false }),
  });
  if (!result.ok) return result;
  const text = typeof result.body.response === "string" ? result.body.response.trim() : "";
  return text ? { ok: true, text } : { ok: false, reason: "Ollama returned no text" };
}

import type { BalladInput } from "./input.js";
import { generate as ollamaGenerate, type GenerateResult } from "./ollama.js";
import { buildPrompt, parseBalladLines } from "./llm.js";
import { templateBallad, type Rng } from "./template.js";

export interface Ballad {
  lines: string[];
  source: "ollama" | "template";
  model?: string;
  coverage: { since: number; sessions: { title: string; agent: string; outcome: string }[] };
}

export interface ComposeRequest {
  realmId: string;
  input: BalladInput;
  model?: string;
}

export interface BalladServiceOptions {
  generate?: (model: string, prompt: string, opts: { timeoutMs: number }) => Promise<GenerateResult>;
  rng?: Rng;
  timeoutMs?: number;
}

export class BalladService {
  private cache = new Map<string, { ballad: Ballad; key: string }>();
  private pending = new Map<string, Promise<Ballad>>();
  private readonly generateFn: NonNullable<BalladServiceOptions["generate"]>;
  private readonly rng: Rng;
  private readonly timeoutMs: number;

  constructor(options: BalladServiceOptions = {}) {
    this.generateFn = options.generate ?? ((model, prompt, opts) => ollamaGenerate(model, prompt, opts));
    this.rng = options.rng ?? Math.random;
    this.timeoutMs = options.timeoutMs ?? 20000;
  }

  private key(request: ComposeRequest) {
    return JSON.stringify([request.model ?? "", request.input.window.since, request.input.sessions.length, request.input.counts, request.input.commits]);
  }

  /** Returns the cached ballad while the inputs are unchanged, else composes a new one. */
  compose(request: ComposeRequest): Promise<Ballad> {
    const key = this.key(request);
    const cached = this.cache.get(request.realmId);
    if (cached?.key === key) return Promise.resolve(cached.ballad);
    const running = this.pending.get(request.realmId);
    if (running) return running;
    const job = this.build(request).then((ballad) => {
      this.cache.set(request.realmId, { ballad, key });
      return ballad;
    }).finally(() => this.pending.delete(request.realmId));
    this.pending.set(request.realmId, job);
    return job;
  }

  /** Warm the cache so the bard has a ballad ready. Never rejects. */
  async prepare(request: ComposeRequest): Promise<void> {
    await this.compose(request).catch(() => undefined);
  }

  peek(realmId: string): Ballad | undefined {
    return this.cache.get(realmId)?.ballad;
  }

  clear(realmId: string) {
    this.cache.delete(realmId);
  }

  private async build({ input, model }: ComposeRequest): Promise<Ballad> {
    const coverage = {
      since: input.window.since,
      sessions: input.sessions.map((s) => ({ title: s.title, agent: s.agent, outcome: s.outcome })),
    };
    if (model) {
      try {
        const result = await this.generateFn(model, buildPrompt(input), { timeoutMs: this.timeoutMs });
        if (result.ok) {
          const lines = parseBalladLines(result.text);
          if (lines.length >= 4) return { lines, source: "ollama", model, coverage };
        }
      } catch {
        // fall through to the template
      }
    }
    return { lines: templateBallad(input, this.rng), source: "template", coverage };
  }
}

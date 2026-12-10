import { EventEmitter } from "node:events";
import type { Agent, HarnessInfo } from "../../src/types.js";
import type { ActivityRecord, Harness, HarnessId } from "./types.js";
import { createOpenCodeHarness } from "./opencode.js";
import { createClaudeHarness } from "./claude.js";
import { createCodexHarness } from "./codex.js";
import { createCopilotCliHarness } from "./copilot-cli.js";
import { createCopilotVscodeHarness } from "./copilot-vscode.js";

/** A directory (village root or one of its worktrees) that sessions are matched against. */
export interface VillageDirectory {
  villageId: string;
  path: string;
  branch?: string;
}

const trimSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** Finds the village whose root or worktree contains `cwd`; the deepest match wins. */
export function matchVillageDirectory(cwd: string, directories: readonly VillageDirectory[]): VillageDirectory | undefined {
  const target = trimSlash(cwd);
  let best: VillageDirectory | undefined;
  for (const candidate of directories) {
    const base = trimSlash(candidate.path);
    if (target === base || target.startsWith(base === "/" ? "/" : `${base}/`)) {
      if (!best || base.length > trimSlash(best.path).length) best = candidate;
    }
  }
  return best;
}

export interface HarnessRegistryEvents {
  /** Every spawn, tool use and completion of any session of an enabled harness, registered village or not. */
  activity: [ActivityRecord];
  /** The set of visible external sessions changed. */
  change: [];
}

/**
 * Owns every harness. Read-only harnesses are polled on an interval; their sessions become agents
 * when the working directory belongs to a registered village. Consumers (e.g. stats) subscribe with
 * `registry.on("activity", (record) => ...)`.
 */
export class HarnessRegistry extends EventEmitter<HarnessRegistryEvents> {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private signature = "";
  private detections = new Map<HarnessId, { at: number; found: boolean; detail: string }>();
  private enabledCache: () => Promise<Partial<Record<HarnessId, boolean>>> = async () => ({});

  constructor(readonly harnesses: Harness[]) {
    super();
  }

  get(id: HarnessId) {
    return this.harnesses.find((harness) => harness.id === id);
  }

  /** Lets the OpenCode event handler (which lives in index.ts) report into the same stream. */
  emitActivity(record: ActivityRecord) {
    this.emit("activity", record);
  }

  async info(enabledFlags: Partial<Record<HarnessId, boolean>>, overrides: Partial<Record<HarnessId, { found: boolean; detail?: string }>> = {}): Promise<HarnessInfo[]> {
    return Promise.all(this.harnesses.map(async (harness) => {
      const cached = this.detections.get(harness.id);
      let detection = cached && Date.now() - cached.at < 30_000 ? cached : undefined;
      if (!detection) {
        const fresh = await harness.detect().catch(() => ({ found: false, detail: "Detection failed" }));
        detection = { at: Date.now(), ...fresh };
        this.detections.set(harness.id, detection);
      }
      const override = overrides[harness.id];
      const found = detection.found || Boolean(override?.found);
      return {
        id: harness.id,
        label: harness.label,
        found,
        enabled: enabledFlags[harness.id] ?? found,
        capabilities: harness.capabilities,
        detail: override?.found ? override.detail ?? detection.detail : detection.detail,
      };
    }));
  }

  start(enabled: () => Promise<Partial<Record<HarnessId, boolean>>>, intervalMs = 2500) {
    this.enabledCache = enabled;
    if (this.timer) return;
    const run = () => void this.pollOnce();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref?.();
    run();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private externalHarnesses() {
    return this.harnesses.filter((harness) => harness.poll && harness.sessions);
  }

  private enabledSet = new Set<HarnessId>();

  async pollOnce(now = Date.now()) {
    if (this.polling) return;
    this.polling = true;
    try {
      const flags = await this.enabledCache().catch(() => ({} as Partial<Record<HarnessId, boolean>>));
      const infos = await this.info(flags);
      this.enabledSet = new Set(infos.filter((item) => item.enabled && item.found).map((item) => item.id));
      for (const harness of this.externalHarnesses()) {
        if (!this.enabledSet.has(harness.id)) continue;
        const records = await harness.poll!(now).catch(() => []);
        records.forEach((record) => this.emit("activity", record));
      }
      const signature = this.visibleSessions(now).map((session) => JSON.stringify([session.harness, session.sessionId, session.cwd, session.state, session.toolName, session.parentSessionId, session.model, session.tokens])).sort().join("|");
      if (signature !== this.signature) {
        this.signature = signature;
        this.emit("change");
      }
    } finally {
      this.polling = false;
    }
  }

  private visibleSessions(now = Date.now()) {
    return this.externalHarnesses()
      .filter((harness) => this.enabledSet.has(harness.id))
      .flatMap((harness) => harness.sessions!(now));
  }

  /** Neutral agents for external sessions whose directory belongs to a registered village or worktree. */
  agents(directories: readonly VillageDirectory[], now = Date.now(), includeUnknown = false): Agent[] {
    const result: Agent[] = [];
    for (const session of this.visibleSessions(now)) {
      const match = matchVillageDirectory(session.cwd, directories);
      if (!match && !includeUnknown) continue;
      const label = this.get(session.harness)?.label ?? "Coding agent";
      result.push({
        id: `session-${session.sessionId}`,
        harness: session.harness,
        sessionId: session.sessionId,
        name: `Agent ${session.sessionId.slice(0, 6)}`,
        role: session.role ?? label,
        state: session.state,
        kind: "agent",
        color: session.state === "working" ? "#8eaa77" : "#c6a45d",
        villageId: match?.villageId,
        location: session.cwd,
        branch: match?.branch,
        inputTokens: session.tokens?.input,
        outputTokens: session.tokens?.output,
        tokens: session.tokens,
        model: session.model,
        parentSessionId: session.parentSessionId,
        sessionTitle: session.title,
        activity: session.activity,
        toolName: session.toolName,
      });
    }
    return result;
  }
}

export function createRegistry() {
  return new HarnessRegistry([
    createOpenCodeHarness(),
    createClaudeHarness(),
    createCodexHarness(),
    createCopilotCliHarness(),
    createCopilotVscodeHarness(),
  ]);
}

export const registry = createRegistry();

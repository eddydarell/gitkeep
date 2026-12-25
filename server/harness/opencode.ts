import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Harness } from "./types.js";
import { home } from "./files.js";

const execFileAsync = promisify(execFile);

/**
 * OpenCode is the full-control harness: its live API and event stream are handled by
 * `server/opencode.ts` and `server/index.ts`, so this adapter only describes it. It can answer
 * permission requests and dispatch quests; the read-only harnesses cannot.
 */
export function createOpenCodeHarness(): Harness {
  return {
    id: "opencode",
    label: "OpenCode",
    capabilities: { permissions: true, dispatch: true },
    async detect() {
      const version = await execFileAsync("opencode", ["--version"], { timeout: 4000 }).then((result) => result.stdout.trim()).catch(() => null);
      if (version) return { found: true, detail: `OpenCode ${version}` };
      const installed = await stat(join(home(), ".opencode", "bin")).then(() => true, () => false);
      return installed ? { found: true, detail: "OpenCode installed in ~/.opencode" } : { found: false, detail: "OpenCode CLI not found" };
    },
  };
}

export { discoverOpenCode, startOpenCode, reconcileVillage, subscribeEvents, createOpenCodeSession, promptOpenCodeSession, replyToPermission, replyToForm, cancelOpenCodeForm, loadModelPrices } from "../opencode.js";

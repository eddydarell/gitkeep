import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Agent, ChronicleEntry, HarnessId, HarnessInfo, SetupStatus, Snapshot, UsageSummary, Village } from "../src/types.js";
import type { UsageStoreData } from "./usage.js";
import type { DeploymentMilestone } from "./github/pr/deployments.js";

interface StoreData {
  villages: Village[];
  chronicle: ChronicleEntry[];
  queuedAnimations: Array<{ id: string; villageId: string; sessionId?: string; state: string; at: string }>;
  notificationsEnabled: boolean;
  /** Explicit per-harness switches; a harness without an entry is on when detected. */
  harnesses: Partial<Record<HarnessId, boolean>>;
  usage: UsageStoreData;
  prSeen: string[];
  prDeploymentMilestones: DeploymentMilestone[];
  /** Connector on/off choices made in the interface, by connector id. */
  connectors: Record<string, boolean>;
  /** Dismissed signal keys and the revision that was dismissed. No titles or bodies. */
  signalDismissed: Record<string, string>;
  ballad: { model?: string; lastPerformance: Record<string, number> };
}

const directory = join(homedir(), ".gitkeep");
const storePath = join(directory, "gitkeep.json");
const initial: StoreData = { villages: [], chronicle: [], queuedAnimations: [], notificationsEnabled: false, harnesses: {}, usage: { sessions: {}, daily: {} }, prSeen: [], prDeploymentMilestones: [], connectors: {}, signalDismissed: {}, ballad: { lastPerformance: {} } };
let data: StoreData | null = null;
let writeQueue = Promise.resolve();

export function villageIdForPath(path: string) {
  return `v-${createHash("sha256").update(path).digest("hex").slice(0, 24)}`;
}

async function persistStore(current: StoreData) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${storePath}.tmp`;
  writeQueue = writeQueue.then(async () => {
    await writeFile(temporary, JSON.stringify(current, null, 2), { mode: 0o600 });
    await rename(temporary, storePath);
  });
  await writeQueue;
}

export async function readStore(): Promise<StoreData> {
  if (data) return data;
  let migrated = false;
  try {
    data = JSON.parse(await readFile(storePath, "utf8")) as StoreData;
    data.notificationsEnabled ??= false;
    data.harnesses ??= {};
    data.prSeen ??= [];
    if (!Array.isArray(data.prDeploymentMilestones)) data.prDeploymentMilestones = [];
    data.connectors ??= {};
    data.signalDismissed ??= {};
    data.ballad ??= { lastPerformance: {} };
    data.ballad.lastPerformance ??= {};
    data.usage ??= { sessions: {}, daily: {} };
    data.usage.sessions ??= {};
    data.usage.daily ??= {};
    data.queuedAnimations ??= [];
    data.chronicle ??= [];
    data.villages ??= [];
    const idMap = new Map<string, string>();
    for (const village of data.villages) {
      const id = villageIdForPath(village.path);
      if (village.id !== id) migrated = true;
      if (!idMap.has(village.id)) idMap.set(village.id, id);
      village.id = id;
    }
    data.chronicle.forEach((entry) => {
      const id = idMap.get(entry.villageId);
      if (id && id !== entry.villageId) {
        entry.villageId = id;
        migrated = true;
      }
    });
    data.queuedAnimations.forEach((entry) => {
      const id = idMap.get(entry.villageId);
      if (id && id !== entry.villageId) {
        entry.villageId = id;
        migrated = true;
      }
    });
  } catch {
    data = structuredClone(initial);
  }
  if (migrated) await persistStore(data);
  return data;
}

export async function updateStore(mutator: (current: StoreData) => void) {
  const current = await readStore();
  mutator(current);
  await persistStore(current);
}

export async function addChronicle(entry: ChronicleEntry) {
  await updateStore((current) => {
    current.chronicle.unshift(entry);
    current.queuedAnimations.push({
      id: entry.id,
      villageId: entry.villageId,
      sessionId: entry.sessionId,
      state: entry.state,
      at: entry.at,
    });
    if (current.queuedAnimations.length > 200) current.queuedAnimations.splice(0, current.queuedAnimations.length - 200);
  });
}

export async function snapshot(
  setup: SetupStatus,
  agents: Agent[],
  mode: "demo" | "live",
  playbackDelayMs = 0,
  usage?: UsageSummary,
  harnesses?: HarnessInfo[],
): Promise<Snapshot> {
  const current = await readStore();
  return {
    mode,
    setup,
    villages: current.villages,
    agents,
    chronicle: current.chronicle.slice(0, 250),
    usage,
    harnesses,
    playbackDelayMs,
  };
}

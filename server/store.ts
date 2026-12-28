import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Agent, ChronicleEntry, HarnessId, HarnessInfo, SetupStatus, Snapshot, UsageSummary, Village } from "../src/types.js";
import type { UsageStoreData } from "./usage.js";
import type { DeploymentMilestone } from "./github/pr/deployments.js";
import type { DeploymentEnvironment } from "./github/pr/model.js";
import type { PrActivityData } from "./github/pr/activity.js";
import type { SignalSeenData } from "../src/signalTypes.js";
import { pickSyncedSettings } from "../src/syncedSettings.js";
import { retainChronicle } from "../src/chronicle.js";

interface StoreData {
  mode: "demo" | "live";
  villages: Village[];
  chronicle: ChronicleEntry[];
  queuedAnimations: Array<{ id: string; villageId: string; sessionId?: string; state: string; at: string }>;
  notificationsEnabled: boolean;
  universalMode: boolean;
  /** Explicit per-harness switches; a harness without an entry is on when detected. */
  harnesses: Partial<Record<HarnessId, boolean>>;
  usage: UsageStoreData;
  prSeen: string[];
  /** User-marked PRs, separate from announcement deduplication and scoped by account. */
  prUserSeen: Record<string, Record<string, string>>;
  prActivity: PrActivityData;
  prRepositoryFilters: Record<string, string[]>;
  prEnvironmentMappings: Record<string, Record<string, Partial<Record<DeploymentEnvironment, string>>>>;
  prDeploymentMilestones: DeploymentMilestone[];
  /** Connector on/off choices made in the interface, by connector id. */
  connectors: Record<string, boolean>;
  connectorProjects: Record<string, string[]>;
  /** Dismissed signal keys and the revision that was dismissed. No titles or bodies. */
  signalDismissed: Record<string, string>;
  signalSeen: SignalSeenData;
  ballad: { model?: string; lastPerformance: Record<string, number> };
  /** Interface preferences synced from the browser (see src/syncedSettings.ts). */
  settings: Record<string, string>;
}

const directory = join(homedir(), ".gitkeep");
const storePath = join(directory, "gitkeep.json");
const initial: StoreData = { mode: "demo", villages: [], chronicle: [], queuedAnimations: [], notificationsEnabled: false, universalMode: false, harnesses: {}, usage: { sessions: {}, daily: {} }, prSeen: [], prUserSeen: {}, prActivity: { accounts: {} }, prRepositoryFilters: {}, prEnvironmentMappings: {}, prDeploymentMilestones: [], connectors: {}, connectorProjects: {}, signalDismissed: {}, signalSeen: { initialized: {}, records: {} }, ballad: { lastPerformance: {} }, settings: {} };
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
    if (data.mode !== "live" && data.mode !== "demo") data.mode = "demo";
    data.universalMode ??= false;
    data.harnesses ??= {};
    data.prSeen ??= [];
    data.prUserSeen ??= {};
    data.prActivity ??= { accounts: {} };
    data.prActivity.accounts ??= {};
    data.prRepositoryFilters ??= {};
    data.prEnvironmentMappings ??= {};
    if (!Array.isArray(data.prDeploymentMilestones)) data.prDeploymentMilestones = [];
    data.connectors ??= {};
    data.connectorProjects ??= {};
    data.signalDismissed ??= {};
    data.signalSeen ??= { initialized: {}, records: {} };
    data.signalSeen.initialized ??= {};
    data.signalSeen.records ??= {};
    data.settings = pickSyncedSettings(data.settings);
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
    const savedEntry = current.settings["gitkeep-chronicle-content"] === "off" ? { ...entry, content: undefined } : entry;
    current.chronicle.unshift(savedEntry);
    current.queuedAnimations.push({
      id: entry.id,
      villageId: entry.villageId,
      sessionId: entry.sessionId,
      state: entry.state,
      at: entry.at,
    });
    if (current.queuedAnimations.length > 200) current.queuedAnimations.splice(0, current.queuedAnimations.length - 200);
    current.chronicle = retainChronicle(current.chronicle, current.settings["gitkeep-chronicle-retention-days"]);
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
    universalMode: current.universalMode,
    setup,
    villages: current.villages,
    agents,
    chronicle: current.chronicle.slice(0, 250),
    usage,
    harnesses,
    playbackDelayMs,
  };
}

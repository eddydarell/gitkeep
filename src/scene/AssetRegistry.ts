import type { Agent } from "../types";
import { catalogEntry } from "./unitCatalog";
import { getOverrides, resolveModel } from "./unitOverrides";

export const VILLAGE_KIT = "/models/kit-medieval-village-kit-ca0b43.glb";
export const WEATHER_STATION_MODEL = "/models/weather-station-mast-f84278.glb";

const models = {
  king: "/models/fairy-tale-king-ca3943.glb",
  mage: "/models/gnome-mage-base.glb",
  bard: "/models/bard.glb",
  starGirl: "/models/choral-star-girl-base.glb",
  priestess: "/models/oracle-priestess-base.glb",
  prince: "/models/apollo-base.glb",
  blacksmith: "/models/black-smith-base.glb",
  knight: "/models/broad-knight-base.glb",
  scribe: "/models/hooded-staff-acolyte-base.glb",
  ranger: "/models/elf-hunter-base.glb",
  strategist: "/models/strategist-base.glb",
  farmer: "/models/farmer-base.glb",
  elder: "/models/tai-chi-elder-base.glb",
  basket: "/models/older-woman-with-a-basket-base.glb",
  priest: "/models/human-priest-base.glb",
  troll: "/models/ashen-troll-base.glb",
  cyclops: "/models/cyclops-base.glb",
  goblin: "/models/goblin-assassin-base.glb",
  cat: "/models/cat-base.glb",
  rat: "/models/rat-base.glb",
  pigeon: "/models/pigeon-base.glb",
  chicken: "/models/chicken-base.glb",
  fox: "/models/red-fox-5c3bc0.glb",
  hare: "/models/mountain-hare-base.glb",
  bear: "/models/black-bear-adbdc7.glb",
  dragon: "/models/red-fire-dragon-base.glb",
  crystalDragon: "/models/crystal-dragon-base.glb",
  wolf: "/models/wolf-base.glb",
  stag: "/models/spectral-stag-base.glb",
  crow: "/models/crow-base.glb",
  butterfly: "/models/butterfly-base.glb",
  dog: "/models/farm-dog-723730.glb",
  owl: "/models/owl-base.glb",
  snowyOwl: "/models/snowy-owl-9e83d6.glb",
  santa: "/models/santa-base.glb",
  dryad: "/models/dryad-hunter-base.glb",
  elfMage: "/models/elf-mage-base.glb",
  boar: "/models/thorn-boar-base.glb",
  colossus: "/models/root-colossus-2b995e.glb",
  frog: "/models/frog-base.glb",
  giantFrog: "/models/beelzebufo-giant-frog-29beae.glb",
  duck: "/models/duck-base.glb",
  cricket: "/models/meadow-grasshopper-base.glb",
} as const;

/** Flat water blobs that make up the puddles. */
export const PUDDLE_MODELS = ["/models/water-blob-e2cdf2.glb", "/models/water-blob-f266b8.glb"] as const;

/** A single grave marker; the graveyard places one per failed run. */
export const GRAVE_MODEL = "/models/crypt-grave-markers-8fd1ef.glb";

/** Replaces an oak after the red dragon's fire has passed over it. */
export const SCORCHED_TREE_MODEL = "/models/scorched-tree-e927a3.glb";

/** The willow that opens the repository's git history. */
export const WILLOW_MODEL = "/models/weeping-willow-55e38c.glb";

/** The lyre beside the town hall; clicking it opens Spotify. */
export const LYRE_MODEL = "/models/lyre-1ba859.glb";

export const GIFT_MODEL = "/models/gift.glb";

export const CHRISTMAS_MODELS = {
  tree: "/models/village-christmas-tree-54277a.glb",
  sleigh: "/models/santa-s-sleigh-f1a047.glb",
  reindeer: "/models/reindeer-base.glb",
  snowman: "/models/snowman-18c02d.glb",
  mailbox: "/models/letters-to-santa-mailbox-f223e5.glb",
  cutTree: "/models/a-frame-cut-tree-7bb743.glb",
} as const;

export const FOREIGN_AGENT_MODELS = ["timeTraveler", "tourist", "jogger", "teenager"] as const;
const foreignAssigned = new WeakMap<Agent, string>();

export function assetForAgent(agent: Agent, random: () => number = Math.random): string {
  if (agent.kind === "agent" && agent.foreign) {
    let file = foreignAssigned.get(agent);
    if (!file) {
      const model = FOREIGN_AGENT_MODELS[Math.floor(random() * FOREIGN_AGENT_MODELS.length)];
      file = catalogEntry(model)!.file;
      foreignAssigned.set(agent, file);
    }
    return file;
  }
  if (agent.kind === "pet") {
    const creature = `${agent.role} ${agent.name}`.toLowerCase();
    if (creature.includes("colossus")) return models.colossus;
    if (/\bboar\b/.test(creature)) return models.boar;
    if (creature.includes("giant frog")) return models.giantFrog;
    if (/\bfrog\b/.test(creature)) return models.frog;
    if (/\bduck\b/.test(creature)) return models.duck;
    if (/\bcricket\b/.test(creature)) return models.cricket;
    if (creature.includes("santa")) return models.santa;
    if (/\bdog\b/.test(creature)) return models.dog;
    if (creature.includes("snowy owl")) return models.snowyOwl;
    if (/\bowl\b/.test(creature)) return models.owl;
    if (creature.includes("cat")) return models.cat;
    if (creature.includes("rat")) return models.rat;
    if (creature.includes("pigeon")) return models.pigeon;
    if (creature.includes("chicken") || creature.includes("hen")) return models.chicken;
    if (creature.includes("fox")) return models.fox;
    if (creature.includes("rabbit") || creature.includes("hare")) return models.hare;
    if (creature.includes("bear")) return models.bear;
    if (creature.includes("crystal")) return models.crystalDragon;
    if (creature.includes("dragon")) return models.dragon;
    if (/\bwolf\b/.test(creature)) return models.wolf;
    if (creature.includes("stag") || creature.includes("deer")) return models.stag;
    if (creature.includes("crow") || creature.includes("bird")) return models.crow;
    if (creature.includes("butterfly")) return models.butterfly;
    return agent.id.includes("cluck") ? models.cyclops : agent.id.includes("marmalade") ? models.goblin : models.troll;
  }
  if (agent.kind === "villager" && agent.role === "Choral star girl") return models.starGirl;
  if (agent.kind === "villager" && agent.role === "Oracle priestess") return models.priestess;
  if (agent.kind === "villager" && agent.role === "Frog prince") return models.prince;
  if (agent.kind === "villager") return resolveModel(villagerSlot(agent));
  const slot = agentSlot(agent);
  if (slot === "agent.other" && !getOverrides()[slot]) return catalogEntry(otherAgentModel(agent.role))!.file;
  return resolveModel(slot);
}

/** Humanoids handed out to named agents that are not Build or Plan, so each name looks different. */
export const OTHER_AGENT_MODELS = ["dryad", "elfMage", "priest", "basket", "bard"] as const;
const otherAssigned = new Map<string, string>();

/** A stable model per agent name: its hash picks one, and names already seen keep theirs, so two names rarely share. */
export function otherAgentModel(role: string): string {
  const key = role.trim().toLowerCase();
  const known = otherAssigned.get(key);
  if (known) return known;
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const taken = new Set(otherAssigned.values());
  let chosen: string = OTHER_AGENT_MODELS[hash % OTHER_AGENT_MODELS.length];
  for (let step = 0; step < OTHER_AGENT_MODELS.length; step += 1) {
    const candidate = OTHER_AGENT_MODELS[(hash + step) % OTHER_AGENT_MODELS.length];
    if (!taken.has(candidate)) {
      chosen = candidate;
      break;
    }
  }
  otherAssigned.set(key, chosen);
  return chosen;
}

const PLACEHOLDER_ROLES = new Set(["", "coding agent", "agent"]);

export function villagerSlot(agent: Agent): string {
  const role = `${agent.role} ${agent.name}`.toLowerCase();
  if (role.includes("timekeeper")) return "villager.timekeeper";
  if (role.includes("bard")) return "villager.bard";
  if (role.includes("dryad")) return "villager.dryad";
  if (role.includes("elf mage")) return "villager.elfMage";
  if (role.includes("soldier") || role.includes("knight")) return "villager.soldier";
  if (role.includes("farmer") || role.includes("garden")) return "villager.farmer";
  if (role.includes("elder") || role.includes("herbal")) return "villager.elder";
  if (role.includes("baker") || role.includes("woman")) return "villager.baker";
  if (role.includes("priest") || role.includes("scribe")) return "villager.priest";
  if (role.includes("herald") || role.includes("postmaster")) return "villager.herald";
  return "villager.default";
}

export function agentSlot(agent: Agent): string {
  if (agent.parentSessionId) return "agent.subagent";
  const type = agent.role.trim().toLowerCase();
  if (/^(build|builder)$/.test(type)) return "agent.build";
  if (/^(plan|planner|planning)$/.test(type)) return "agent.plan";
  const role = `${agent.role} ${agent.name}`.toLowerCase();
  if (role.includes("orchestrat") || role.includes("archmage") || role.includes("king")) return "agent.orchestrator";
  if (role.includes("main") || role.includes("wizard") || role.includes("mage")) return "agent.mage";
  if (role.includes("security") || role.includes("audit") || role.includes("review")) return "agent.review";
  if (role.includes("doc") || role.includes("research") || role.includes("scribe")) return "agent.docs";
  if (role.includes("feature") || role.includes("code") || role.includes("blacksmith")) return "agent.code";
  if (role.includes("ranger")) return "agent.ranger";
  return PLACEHOLDER_ROLES.has(type) ? "agent.default" : "agent.other";
}

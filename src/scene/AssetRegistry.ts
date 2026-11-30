import type { Agent } from "../types";

export const VILLAGE_KIT = "/models/kit-medieval-village-kit-ca0b43.glb";

const models = {
  king: "/models/fairy-tale-king-ca3943.glb",
  mage: "/models/gnome-mage-base.glb",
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
  stag: "/models/spectral-stag-base.glb",
  crow: "/models/crow-base.glb",
  butterfly: "/models/butterfly-base.glb",
  dog: "/models/farm-dog-723730.glb",
  owl: "/models/owl-base.glb",
  snowyOwl: "/models/snowy-owl-9e83d6.glb",
  santa: "/models/santa-base.glb",
} as const;

export const GIFT_MODEL = "/models/gift.glb";

export const CHRISTMAS_MODELS = {
  tree: "/models/village-christmas-tree-54277a.glb",
  sleigh: "/models/santa-s-sleigh-f1a047.glb",
  reindeer: "/models/reindeer-base.glb",
  snowman: "/models/snowman-18c02d.glb",
  mailbox: "/models/letters-to-santa-mailbox-f223e5.glb",
  cutTree: "/models/a-frame-cut-tree-7bb743.glb",
} as const;

export function assetForAgent(agent: Agent): string {
  if (agent.kind === "pet") {
    const creature = `${agent.role} ${agent.name}`.toLowerCase();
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
    if (creature.includes("dragon")) return models.dragon;
    if (creature.includes("stag") || creature.includes("deer")) return models.stag;
    if (creature.includes("crow") || creature.includes("bird")) return models.crow;
    if (creature.includes("butterfly")) return models.butterfly;
    return agent.id.includes("cluck") ? models.cyclops : agent.id.includes("marmalade") ? models.goblin : models.troll;
  }
  if (agent.kind === "villager") {
    const role = `${agent.role} ${agent.name}`.toLowerCase();
    if (role.includes("soldier") || role.includes("knight")) return models.knight;
    if (role.includes("farmer") || role.includes("garden")) return models.farmer;
    if (role.includes("elder") || role.includes("herbal")) return models.elder;
    if (role.includes("baker") || role.includes("woman")) return models.basket;
    if (role.includes("priest") || role.includes("scribe")) return models.priest;
    return models.farmer;
  }
  if (agent.parentSessionId) return models.mage;
  const role = `${agent.role} ${agent.name}`.toLowerCase();
  if (role.includes("orchestrat") || role.includes("archmage") || role.includes("king")) return models.king;
  if (role.includes("main") || role.includes("wizard") || role.includes("mage")) return models.mage;
  if (role.includes("security") || role.includes("audit") || role.includes("review")) return models.knight;
  if (role.includes("doc") || role.includes("research") || role.includes("scribe")) return models.scribe;
  if (role.includes("feature") || role.includes("code") || role.includes("blacksmith")) return models.blacksmith;
  if (role.includes("ranger")) return models.ranger;
  return models.strategist;
}

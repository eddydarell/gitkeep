export type UnitCategory = "humanoid" | "creature" | "animal" | "prop";

export interface CatalogEntry {
  id: string;
  label: string;
  file: string;
  category: UnitCategory;
}

/**
 * Bundled models that can stand in for a unit. Humanoids are verified to ship the Idle, Walk and Run clips the
 * AnimRig locomotion needs (bard.glb also has Sitting; models without a clip fall back to Idle).
 */
export const UNIT_CATALOG: readonly CatalogEntry[] = [
  { id: "king", label: "Fairy-tale king", file: "/models/fairy-tale-king-ca3943.glb", category: "humanoid" },
  { id: "mage", label: "Gnome mage", file: "/models/gnome-mage-base.glb", category: "humanoid" },
  { id: "bard", label: "Bard", file: "/models/bard.glb", category: "humanoid" },
  { id: "blacksmith", label: "Blacksmith", file: "/models/black-smith-base.glb", category: "humanoid" },
  { id: "knight", label: "Broad knight", file: "/models/broad-knight-base.glb", category: "humanoid" },
  { id: "scribe", label: "Hooded acolyte", file: "/models/hooded-staff-acolyte-base.glb", category: "humanoid" },
  { id: "ranger", label: "Elf hunter", file: "/models/elf-hunter-base.glb", category: "humanoid" },
  { id: "strategist", label: "Strategist", file: "/models/strategist-base.glb", category: "humanoid" },
  { id: "astronomer", label: "Astronomer", file: "/models/starkeeper-6c3760.glb", category: "humanoid" },
  { id: "timeTraveler", label: "Time traveler", file: "/models/time-traveler.glb", category: "humanoid" },
  { id: "tourist", label: "Tourist", file: "/models/tourist.glb", category: "humanoid" },
  { id: "jogger", label: "Jogger", file: "/models/jogger.glb", category: "humanoid" },
  { id: "teenager", label: "Teenager", file: "/models/teenager.glb", category: "humanoid" },
  { id: "farmer", label: "Farmer", file: "/models/farmer-base.glb", category: "humanoid" },
  { id: "elder", label: "Tai-chi elder", file: "/models/tai-chi-elder-base.glb", category: "humanoid" },
  { id: "basket", label: "Woman with a basket", file: "/models/older-woman-with-a-basket-base.glb", category: "humanoid" },
  { id: "priest", label: "Priest", file: "/models/human-priest-base.glb", category: "humanoid" },
  { id: "dryad", label: "Dryad hunter", file: "/models/dryad-hunter-base.glb", category: "humanoid" },
  { id: "elfMage", label: "Elf mage", file: "/models/elf-mage-base.glb", category: "humanoid" },
  { id: "santa", label: "Santa", file: "/models/santa-base.glb", category: "humanoid" },
  { id: "troll", label: "Ashen troll", file: "/models/ashen-troll-base.glb", category: "creature" },
  { id: "cyclops", label: "Cyclops", file: "/models/cyclops-base.glb", category: "creature" },
  { id: "goblin", label: "Goblin assassin", file: "/models/goblin-assassin-base.glb", category: "creature" },
  { id: "colossus", label: "Root colossus", file: "/models/root-colossus-2b995e.glb", category: "creature" },
  { id: "boar", label: "Thorn boar", file: "/models/thorn-boar-base.glb", category: "creature" },
  { id: "dragon", label: "Red dragon", file: "/models/red-fire-dragon-base.glb", category: "creature" },
  { id: "crystalDragon", label: "Crystal dragon", file: "/models/crystal-dragon-base.glb", category: "creature" },
  { id: "stag", label: "Spectral stag", file: "/models/spectral-stag-base.glb", category: "creature" },
  { id: "cat", label: "Cat", file: "/models/cat-base.glb", category: "animal" },
  { id: "rat", label: "Rat", file: "/models/rat-base.glb", category: "animal" },
  { id: "pigeon", label: "Pigeon", file: "/models/pigeon-base.glb", category: "animal" },
  { id: "chicken", label: "Chicken", file: "/models/chicken-base.glb", category: "animal" },
  { id: "fox", label: "Red fox", file: "/models/red-fox-5c3bc0.glb", category: "animal" },
  { id: "hare", label: "Mountain hare", file: "/models/mountain-hare-base.glb", category: "animal" },
  { id: "bear", label: "Black bear", file: "/models/black-bear-adbdc7.glb", category: "animal" },
  { id: "wolf", label: "Wolf", file: "/models/wolf-base.glb", category: "animal" },
  { id: "crow", label: "Crow", file: "/models/crow-base.glb", category: "animal" },
  { id: "butterfly", label: "Butterfly", file: "/models/butterfly-base.glb", category: "animal" },
  { id: "dog", label: "Farm dog", file: "/models/farm-dog-723730.glb", category: "animal" },
  { id: "owl", label: "Owl", file: "/models/owl-base.glb", category: "animal" },
  { id: "snowyOwl", label: "Snowy owl", file: "/models/snowy-owl-9e83d6.glb", category: "animal" },
  { id: "frog", label: "Frog", file: "/models/frog-base.glb", category: "animal" },
  { id: "giantFrog", label: "Giant frog", file: "/models/beelzebufo-giant-frog-29beae.glb", category: "animal" },
  { id: "duck", label: "Duck", file: "/models/duck-base.glb", category: "animal" },
  { id: "cricket", label: "Grasshopper", file: "/models/meadow-grasshopper-base.glb", category: "animal" },
  { id: "reindeer", label: "Reindeer", file: "/models/reindeer-base.glb", category: "animal" },
  { id: "gift", label: "Gift", file: "/models/gift.glb", category: "prop" },
];

export function catalogEntry(id: string): CatalogEntry | undefined {
  return UNIT_CATALOG.find((entry) => entry.id === id);
}

export function modelsFor(category: UnitCategory): CatalogEntry[] {
  return UNIT_CATALOG.filter((entry) => entry.category === category);
}

export type SlotGroup = "agent" | "villager";

export interface UnitSlot {
  id: string;
  label: string;
  group: SlotGroup;
  /** Catalog id used when no override is set. */
  defaultModel: string;
}

export const UNIT_SLOTS: readonly UnitSlot[] = [
  { id: "agent.orchestrator", label: "Orchestrator", group: "agent", defaultModel: "king" },
  { id: "agent.mage", label: "Mage / main agent", group: "agent", defaultModel: "mage" },
  { id: "agent.review", label: "Security / review", group: "agent", defaultModel: "knight" },
  { id: "agent.docs", label: "Docs / research", group: "agent", defaultModel: "scribe" },
  { id: "agent.code", label: "Code / feature", group: "agent", defaultModel: "blacksmith" },
  { id: "agent.ranger", label: "Ranger", group: "agent", defaultModel: "ranger" },
  { id: "agent.build", label: "Build agent", group: "agent", defaultModel: "farmer" },
  { id: "agent.plan", label: "Plan agent", group: "agent", defaultModel: "strategist" },
  { id: "agent.other", label: "Other named agents (each gets its own)", group: "agent", defaultModel: "dryad" },
  { id: "agent.default", label: "Unnamed agents", group: "agent", defaultModel: "elder" },
  { id: "agent.subagent", label: "Subagent apprentice", group: "agent", defaultModel: "mage" },
  { id: "villager.bard", label: "Bard", group: "villager", defaultModel: "bard" },
  { id: "villager.dryad", label: "Dryad", group: "villager", defaultModel: "dryad" },
  { id: "villager.elfMage", label: "Elf mage", group: "villager", defaultModel: "elfMage" },
  { id: "villager.soldier", label: "Soldier / guard", group: "villager", defaultModel: "knight" },
  { id: "villager.farmer", label: "Farmer / gardener", group: "villager", defaultModel: "farmer" },
  { id: "villager.elder", label: "Elder / herbalist", group: "villager", defaultModel: "elder" },
  { id: "villager.baker", label: "Baker / townswoman", group: "villager", defaultModel: "basket" },
  { id: "villager.priest", label: "Priest / scribe", group: "villager", defaultModel: "priest" },
  { id: "villager.herald", label: "Herald / postmaster", group: "villager", defaultModel: "basket" },
  { id: "villager.timekeeper", label: "Timekeeper", group: "villager", defaultModel: "astronomer" },
  { id: "villager.default", label: "Other villagers", group: "villager", defaultModel: "farmer" },
];

export function slotById(id: string): UnitSlot | undefined {
  return UNIT_SLOTS.find((slot) => slot.id === id);
}

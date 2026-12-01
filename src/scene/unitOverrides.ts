import { catalogEntry, modelsFor, slotById, UNIT_SLOTS } from "./unitCatalog";

export const UNIT_OVERRIDES_KEY = "gitkeep-unit-overrides";
export const UNIT_OVERRIDES_VERSION = 1;
export const UNIT_OVERRIDES_EVENT = "gitkeep-unit-overrides-changed";

/** slot id -> catalog model id */
export type UnitOverrides = Record<string, string>;

/** Drops unknown slots and anything that is not a bundled humanoid. */
export function validateOverrides(input: unknown): UnitOverrides {
  const result: UnitOverrides = {};
  if (!input || typeof input !== "object") return result;
  for (const [slot, model] of Object.entries(input as Record<string, unknown>)) {
    if (typeof model !== "string" || !slotById(slot)) continue;
    if (catalogEntry(model)?.category !== "humanoid") continue;
    result[slot] = model;
  }
  return result;
}

export function parseOverrides(raw: string | null | undefined): UnitOverrides {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; overrides?: unknown };
    if (!parsed || parsed.version !== UNIT_OVERRIDES_VERSION) return {};
    return validateOverrides(parsed.overrides);
  } catch {
    return {};
  }
}

export function serializeOverrides(overrides: UnitOverrides): string {
  return JSON.stringify({ version: UNIT_OVERRIDES_VERSION, overrides: validateOverrides(overrides) });
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let current: UnitOverrides | null = null;

export function getOverrides(): UnitOverrides {
  if (!current) current = parseOverrides(storage()?.getItem(UNIT_OVERRIDES_KEY));
  return current;
}

export function setOverrides(next: UnitOverrides) {
  current = validateOverrides(next);
  try {
    if (Object.keys(current).length) storage()?.setItem(UNIT_OVERRIDES_KEY, serializeOverrides(current));
    else storage()?.removeItem(UNIT_OVERRIDES_KEY);
  } catch {
    // Persistence is best effort; the in-memory choice still applies.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(UNIT_OVERRIDES_EVENT));
}

export function setSlotOverride(slot: string, model: string | null) {
  const next = { ...getOverrides() };
  if (model && model !== slotById(slot)?.defaultModel) next[slot] = model;
  else delete next[slot];
  setOverrides(next);
}

export function resetOverrides() {
  setOverrides({});
}

/** Resolves a slot to a model URL: the valid override if any, else the built-in default. */
export function resolveModel(slot: string, overrides: UnitOverrides = getOverrides()): string {
  const definition = slotById(slot) ?? UNIT_SLOTS[UNIT_SLOTS.length - 1];
  const chosen = catalogEntry(overrides[definition.id] ?? "");
  if (chosen && chosen.category === "humanoid") return chosen.file;
  return catalogEntry(definition.defaultModel)!.file;
}

export function humanoidOptions() {
  return modelsFor("humanoid");
}

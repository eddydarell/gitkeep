export const STARTER_QUEST_PROMPT = "Investigate this issue, implement the necessary fix in the selected worktree, and run relevant tests. Do not overwrite unrelated changes.";
export const MAX_QUEST_PROMPT = 12000;
export const QUEST_PROMPT_KEY = "gitkeep-quest-prompt";
export const QUEST_MODEL_KEY = "gitkeep-quest-model";

export interface QuestModelChoice { providerID: string; id: string }

const storage = (): Storage | null => {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
};

export const encodeQuestModel = (model: QuestModelChoice) => JSON.stringify([model.providerID, model.id]);

export function decodeQuestModel(raw: string | null | undefined): QuestModelChoice | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && typeof parsed[0] === "string" && typeof parsed[1] === "string") return { providerID: parsed[0], id: parsed[1] };
  } catch { /* Ignore malformed stored values. */ }
  return null;
}

export function loadQuestPrompt(): string {
  const saved = storage()?.getItem(QUEST_PROMPT_KEY);
  if (saved && saved.trim().length >= 5 && saved.length <= MAX_QUEST_PROMPT) return saved;
  return STARTER_QUEST_PROMPT;
}

/** Saves a valid prompt as the default and returns the normalised value, or null when invalid. */
export function saveQuestPrompt(raw: string): string | null {
  const value = raw.trim();
  if (value.length < 5 || value.length > MAX_QUEST_PROMPT) return null;
  storage()?.setItem(QUEST_PROMPT_KEY, value);
  return value;
}

export function resetQuestPrompt() {
  storage()?.removeItem(QUEST_PROMPT_KEY);
}

export function loadQuestModelValue(): string {
  const model = decodeQuestModel(storage()?.getItem(QUEST_MODEL_KEY));
  return model ? encodeQuestModel(model) : "";
}

export function saveQuestModelValue(value: string) {
  const target = storage();
  if (!target) return;
  const model = decodeQuestModel(value);
  if (model) target.setItem(QUEST_MODEL_KEY, encodeQuestModel(model));
  else target.removeItem(QUEST_MODEL_KEY);
}

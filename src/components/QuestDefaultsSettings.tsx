import { useEffect, useState } from "react";
import type { OpenCodeModelOption } from "../types";
import {
  MAX_QUEST_PROMPT, STARTER_QUEST_PROMPT, encodeQuestModel, loadQuestModelValue, loadQuestPrompt, resetQuestPrompt,
  saveQuestModelValue, saveQuestPrompt,
} from "../questDefaults";

export function QuestDefaultsSettings() {
  const [savedPrompt, setSavedPrompt] = useState(loadQuestPrompt);
  const [prompt, setPrompt] = useState(savedPrompt);
  const [selectedModel, setSelectedModel] = useState(loadQuestModelValue);
  const [models, setModels] = useState<OpenCodeModelOption[]>([]);
  const [defaultModel, setDefaultModel] = useState<OpenCodeModelOption | null>(null);
  const [modelError, setModelError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/opencode/models")
      .then(async (response) => {
        const data = await response.json() as { models?: OpenCodeModelOption[]; defaultModel?: OpenCodeModelOption | null; error?: string };
        if (!response.ok) throw new Error(data.error ?? "Could not load OpenCode models");
        if (cancelled) return;
        const list = Array.isArray(data.models) ? data.models : [];
        setModels(list);
        setDefaultModel(data.defaultModel ?? null);
        setSelectedModel((current) => {
          if (!current) return current;
          if (list.some((model) => encodeQuestModel(model) === current)) return current;
          saveQuestModelValue("");
          return "";
        });
      })
      .catch((issue) => {
        if (!cancelled) setModelError(issue instanceof Error ? issue.message : "Could not load OpenCode models");
      });
    return () => { cancelled = true; };
  }, []);

  const trimmedPrompt = prompt.trim();
  const isDefaultPrompt = trimmedPrompt === savedPrompt;
  const chooseModel = (value: string) => {
    setSelectedModel(value);
    saveQuestModelValue(value);
  };
  const saveDefaultPrompt = () => {
    const saved = saveQuestPrompt(trimmedPrompt);
    if (!saved) return;
    setSavedPrompt(saved);
    setPrompt(saved);
  };

  return (
    <div className="quest-defaults">
      <label className="settings-row">
        <span><strong>Quest model</strong><small>Default OpenCode model for new quests. It can still be changed in the Quest Board.</small></span>
        <select value={selectedModel} onChange={(event) => chooseModel(event.target.value)} aria-label="Default quest model">
          <option value="">Default{defaultModel ? ` · ${defaultModel.name}` : ""}</option>
          {models.map((model) => {
            const value = encodeQuestModel(model);
            return <option key={value} value={value}>{model.name} · {model.providerID}/{model.id}</option>;
          })}
        </select>
      </label>
      {modelError && <p className="settings-note" role="status">{modelError}</p>}
      <label className="settings-row quest-default-prompt">
        <span><strong>Agent prompt</strong><small>Default instructions prepended to the GitHub issue for new quests.</small></span>
        <textarea value={prompt} rows={4} maxLength={MAX_QUEST_PROMPT} onChange={(event) => setPrompt(event.target.value)} aria-label="Default quest agent prompt" />
      </label>
      <div className="quest-default-actions">
        <span className="settings-note">{isDefaultPrompt ? "Using your saved default prompt." : "Unsaved changes for future quests."}</span>
        <button type="button" className="subtle-button" disabled={isDefaultPrompt || trimmedPrompt.length < 5} onClick={saveDefaultPrompt}>Save prompt</button>
        <button type="button" className="subtle-button" disabled={savedPrompt === STARTER_QUEST_PROMPT && prompt === STARTER_QUEST_PROMPT} onClick={() => { resetQuestPrompt(); setSavedPrompt(STARTER_QUEST_PROMPT); setPrompt(STARTER_QUEST_PROMPT); }}>Reset</button>
      </div>
    </div>
  );
}

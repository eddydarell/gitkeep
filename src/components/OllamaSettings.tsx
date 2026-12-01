import { useEffect, useState } from "react";

interface OllamaModel { name: string; size?: number; family?: string; capabilities?: string[] }
interface ModelsResponse { available: boolean; models: OllamaModel[] }

interface Props {
  selected?: string;
  onSelect: (model: string) => void;
}

const sizeLabel = (size?: number) => (size ? ` · ${(size / 1e9).toFixed(1)} GB` : "");

export function OllamaSettings({ selected, onSelect }: Props) {
  const [state, setState] = useState<ModelsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ollama/models")
      .then((response) => response.json() as Promise<ModelsResponse>)
      .then((data) => { if (!cancelled) setState(data); })
      .catch(() => { if (!cancelled) setState({ available: false, models: [] }); });
    return () => { cancelled = true; };
  }, []);

  const ready = !!state?.available && state.models.length > 0;
  const status = state === null ? "Looking for Ollama…" : !state.available ? "Ollama not detected — bard will use templated verses" : !ready ? "Ollama is running but has no text models — bard will use templated verses" : "Bard will compose with this model";

  return (
    <div className="diagnostic-row">
      <div>
        <strong>Bard's ballads (Ollama)</strong>
        <small>{status}</small>
        {ready && (
          <select aria-label="Ollama model for the bard" value={selected ?? ""} onChange={(event) => onSelect(event.target.value)}>
            <option value="">Templated verses (no model)</option>
            {state!.models.map((model) => (
              <option key={model.name} value={model.name}>{model.name}{sizeLabel(model.size)}{model.capabilities?.includes("vision") ? " · vision" : ""}</option>
            ))}
          </select>
        )}
      </div>
      <span className={`diagnostic-status ${ready ? "ok" : ""}`}>{ready ? "READY" : "OPTIONAL"}</span>
    </div>
  );
}

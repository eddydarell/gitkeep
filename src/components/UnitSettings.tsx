import { useEffect, useState } from "react";
import { catalogEntry, UNIT_SLOTS, type SlotGroup } from "../scene/unitCatalog";
import { getOverrides, humanoidOptions, resetOverrides, setSlotOverride, UNIT_OVERRIDES_EVENT } from "../scene/unitOverrides";
import { previewFor } from "../scene/unitPreview";
import "./UnitSettings.css";

function Thumb({ file }: { file: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    previewFor(file).then((url) => { if (live) setSrc(url); }).catch(() => undefined);
    return () => { live = false; };
  }, [file]);
  return src ? <img className="unit-thumb" src={src} alt="" /> : <span className="unit-thumb empty" aria-hidden />;
}

const GROUPS: Array<{ group: SlotGroup; title: string }> = [
  { group: "agent", title: "Agents" },
  { group: "villager", title: "Villagers" },
];

export function UnitSettings({ previews = true }: { previews?: boolean }) {
  const [overrides, setOverrides] = useState(getOverrides);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sync = () => setOverrides({ ...getOverrides() });
    window.addEventListener(UNIT_OVERRIDES_EVENT, sync);
    return () => window.removeEventListener(UNIT_OVERRIDES_EVENT, sync);
  }, []);
  const options = humanoidOptions();
  const count = Object.keys(overrides).length;

  return (
    <details className="unit-settings" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span>Units &amp; villagers</span><small>{count ? `${count} customised` : "Built-in models"}</small></summary>
      {open && <div className="unit-settings-body">
        {GROUPS.map(({ group, title }) => (
          <div key={group} style={{ display: "grid", gap: 8 }}>
            <h4>{title}</h4>
            {UNIT_SLOTS.filter((slot) => slot.group === group).map((slot) => {
              const value = overrides[slot.id] ?? "";
              const shown = catalogEntry(value || slot.defaultModel)!;
              return (
                <label className={`unit-row ${value ? "changed" : ""}`} key={slot.id}>
                  {previews ? <Thumb file={shown.file} /> : <span className="unit-thumb empty" aria-hidden />}
                  <span className="unit-label">{slot.label}</span>
                  <select value={value} onChange={(event) => setSlotOverride(slot.id, event.currentTarget.value || null)}>
                    <option value="">Default ({catalogEntry(slot.defaultModel)!.label})</option>
                    {options.filter((entry) => entry.id !== slot.defaultModel).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                  </select>
                </label>
              );
            })}
          </div>
        ))}
        <div className="unit-settings-foot">
          <span>Applies to the whole app, all realms. Saved in this browser.</span>
          <button disabled={!count} onClick={() => resetOverrides()}>Reset all</button>
        </div>
      </div>}
    </details>
  );
}

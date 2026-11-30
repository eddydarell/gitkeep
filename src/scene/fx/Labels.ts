import * as THREE from "three";

export interface LabelSpec {
  kind: "agent" | "apprentice" | "villager" | "pet" | "threat" | "guard";
  title: string;
  subtitle?: string;
  chip?: string;
  chipTone?: "idle" | "thinking" | "working" | "attention" | "skill" | "web" | "danger";
  /** 0..1 shows a health bar. */
  health?: number;
  selected?: boolean;
  /** NPC labels stay hidden until the camera is near or the actor is selected. */
  alwaysVisible?: boolean;
}

interface LabelEntry {
  element: HTMLDivElement;
  title: HTMLElement;
  subtitle: HTMLElement;
  chip: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  anchor: THREE.Vector3;
  spec: LabelSpec;
  visible: boolean;
  signature: string;
}

/** Crisp HTML labels that follow world positions, rendered above the canvas. */
export class Labels {
  private readonly entries = new Map<string, LabelEntry>();
  private readonly projected = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {}

  set(id: string, spec: LabelSpec) {
    let entry = this.entries.get(id);
    if (!entry) entry = this.create(id, spec);
    entry.spec = spec;
    const signature = JSON.stringify([spec.kind, spec.title, spec.subtitle, spec.chip, spec.chipTone, spec.selected, spec.health === undefined ? -1 : Math.round(spec.health * 50)]);
    if (signature === entry.signature) return;
    entry.signature = signature;
    entry.element.className = `scene-label scene-label-${spec.kind}${spec.selected ? " selected" : ""}`;
    entry.title.textContent = spec.title;
    entry.subtitle.textContent = spec.subtitle ?? "";
    entry.subtitle.hidden = !spec.subtitle;
    entry.chip.textContent = spec.chip ?? "";
    entry.chip.hidden = !spec.chip;
    entry.chip.dataset.tone = spec.chipTone ?? "idle";
    entry.bar.hidden = spec.health === undefined;
    if (spec.health !== undefined) entry.fill.style.width = `${Math.max(0, Math.min(1, spec.health)) * 100}%`;
  }

  position(id: string, worldPosition: THREE.Vector3) {
    this.entries.get(id)?.anchor.copy(worldPosition);
  }

  popup(id: string, text: string, tone: "cost" | "good" | "bad" = "cost") {
    const entry = this.entries.get(id);
    if (!entry) return;
    const popup = document.createElement("span");
    popup.className = `label-popup label-popup-${tone}`;
    popup.textContent = text;
    entry.element.appendChild(popup);
    window.setTimeout(() => popup.remove(), 1900);
  }

  remove(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.element.remove();
    this.entries.delete(id);
  }

  /** Projects every label; call once per frame after the camera has moved. */
  update(camera: THREE.PerspectiveCamera, width: number, height: number) {
    const cameraPosition = camera.position;
    this.entries.forEach((entry) => {
      this.projected.copy(entry.anchor).project(camera);
      const distance = cameraPosition.distanceTo(entry.anchor);
      const behind = this.projected.z > 1 || this.projected.z < -1;
      const near = entry.spec.alwaysVisible ?? (entry.spec.kind === "agent" || entry.spec.kind === "apprentice" || entry.spec.kind === "threat" || entry.spec.kind === "guard");
      const shown = !behind && (near || entry.spec.selected || distance < 13);
      if (shown !== entry.visible) {
        entry.visible = shown;
        entry.element.style.display = shown ? "" : "none";
      }
      if (!shown) return;
      const x = (this.projected.x * 0.5 + 0.5) * width;
      const y = (-this.projected.y * 0.5 + 0.5) * height;
      const scale = THREE.MathUtils.clamp(26 / Math.max(distance, 8), 0.78, 1.15);
      entry.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
      entry.element.style.zIndex = String(Math.round(1000 - distance * 10));
    });
  }

  dispose() {
    this.entries.forEach((entry) => entry.element.remove());
    this.entries.clear();
  }

  private create(id: string, spec: LabelSpec): LabelEntry {
    const element = document.createElement("div");
    element.dataset.actor = id;
    const head = document.createElement("div");
    head.className = "scene-label-head";
    const title = document.createElement("strong");
    const chip = document.createElement("span");
    chip.className = "scene-label-chip";
    head.append(title, chip);
    const subtitle = document.createElement("small");
    const bar = document.createElement("div");
    bar.className = "scene-label-bar";
    const fill = document.createElement("i");
    bar.appendChild(fill);
    element.append(head, subtitle, bar);
    element.style.display = "none";
    this.container.appendChild(element);
    const entry: LabelEntry = {
      element, title, subtitle, chip, bar, fill, anchor: new THREE.Vector3(), spec, visible: false, signature: "",
    };
    this.entries.set(id, entry);
    return entry;
  }
}

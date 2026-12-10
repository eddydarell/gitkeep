import * as THREE from "three";
import type { Actor } from "../actors/Actor";

export interface LabelSpec {
  kind: "agent" | "apprentice" | "villager" | "pet" | "threat" | "guard";
  title: string;
  subtitle?: string;
  /** Name of the session an agent runs in; long names are ellipsized and scroll. */
  session?: string;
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
  session: HTMLElement;
  /** The session line still has to be measured for overflow once it is on screen. */
  sessionPending: boolean;
  chip: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  anchor: THREE.Vector3;
  spec: LabelSpec;
  visible: boolean;
  signature: string;
  size: { width: number; height: number } | null;
  bubble: HTMLDivElement | null;
  /** Wall-clock time (ms) until which the bubble keeps the label on screen. */
  bubbleUntil: number;
  bubbleTimer: number;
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
    const signature = JSON.stringify([spec.kind, spec.title, spec.subtitle, spec.session, spec.chip, spec.chipTone, spec.selected, spec.health === undefined ? -1 : Math.round(spec.health * 50)]);
    if (signature === entry.signature) return;
    entry.signature = signature;
    entry.size = null;
    entry.element.className = `scene-label scene-label-${spec.kind}${spec.selected ? " selected" : ""}`;
    entry.title.textContent = spec.title;
    entry.subtitle.textContent = spec.subtitle ?? "";
    entry.subtitle.hidden = !spec.subtitle;
    entry.session.textContent = spec.session ?? "";
    entry.session.title = spec.session ?? "";
    entry.session.hidden = !spec.session;
    entry.session.classList.remove("scrolling");
    entry.sessionPending = Boolean(spec.session);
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

  /** Soldiers normally have no nameplate, so create one when they speak. */
  sayForActor(actor: Actor, text: string, ms?: number, maxChars?: number) {
    const fallback = actor.soldier ? {
      spec: { kind: "villager" as const, title: actor.name, subtitle: actor.role },
      position: new THREE.Vector3(actor.object.position.x, actor.object.position.y + actor.species.height + 0.35, actor.object.position.z),
    } : undefined;
    this.say(actor.id, text, ms, maxChars, fallback);
  }

  /** Shows a speech bubble above a character for a few seconds; the name tag stays visible while it is up. */
  say(id: string, text: string, ms = 4200, maxChars = 150, fallback?: { spec: LabelSpec; position: THREE.Vector3 }) {
    let entry = this.entries.get(id);
    if (!entry && fallback) {
      this.set(id, fallback.spec);
      this.position(id, fallback.position);
      entry = this.entries.get(id);
    }
    if (!entry) return;
    window.clearTimeout(entry.bubbleTimer);
    entry.bubble?.remove();
    const bubble = document.createElement("div");
    bubble.className = text.includes("\n") ? "label-bubble lyrics" : "label-bubble";
    bubble.setAttribute("role", "status");
    bubble.textContent = text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
    entry.element.appendChild(bubble);
    entry.bubble = bubble;
    entry.bubbleUntil = performance.now() + ms;
    entry.bubbleTimer = window.setTimeout(() => {
      bubble.classList.add("leaving");
      window.setTimeout(() => {
        bubble.remove();
        if (entry.bubble === bubble) entry.bubble = null;
      }, 220);
    }, ms);
  }

  remove(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    window.clearTimeout(entry.bubbleTimer);
    entry.element.remove();
    this.entries.delete(id);
  }

  /** Projects every label; call once per frame after the camera has moved. Overlapping tags are stacked apart. */
  update(camera: THREE.PerspectiveCamera, width: number, height: number) {
    const cameraPosition = camera.position;
    const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const visible: Array<{ entry: LabelEntry; x: number; y: number; distance: number; scale: number; tall: boolean }> = [];
    this.entries.forEach((entry) => {
      this.projected.copy(entry.anchor).project(camera);
      const distance = cameraPosition.distanceTo(entry.anchor);
      const behind = this.projected.z > 1 || this.projected.z < -1;
      const prominent = entry.spec.alwaysVisible ?? (entry.spec.kind === "agent" || entry.spec.kind === "apprentice" || entry.spec.kind === "threat" || entry.spec.kind === "guard");
      const shown = !behind && (prominent || entry.spec.selected || distance < 13 || performance.now() < entry.bubbleUntil);
      if (shown !== entry.visible) {
        entry.visible = shown;
        entry.element.style.display = shown ? "" : "none";
      }
      if (!shown) return;
      if (entry.sessionPending) {
        entry.sessionPending = false;
        const overflow = entry.session.scrollWidth - entry.session.clientWidth;
        if (overflow > 1) {
          entry.session.style.setProperty("--shift", `${overflow + 4}px`);
          entry.session.style.setProperty("--scroll-time", `${Math.max(4, (overflow + 4) / 18 + 3).toFixed(1)}s`);
          entry.session.classList.add("scrolling");
        }
      }
      visible.push({
        entry,
        x: (this.projected.x * 0.5 + 0.5) * width,
        y: (-this.projected.y * 0.5 + 0.5) * height,
        distance,
        scale: THREE.MathUtils.clamp(26 / Math.max(distance, 8), 0.78, 1.15),
        tall: prominent || Boolean(entry.spec.selected),
      });
    });
    // Nearest and most important tags claim their spot first; later ones are nudged upward.
    visible.sort((a, b) => Number(b.tall) - Number(a.tall) || a.distance - b.distance);
    for (const item of visible) {
      const { entry } = item;
      if (!entry.size) entry.size = { width: entry.element.offsetWidth || 120, height: entry.element.offsetHeight || 36 };
      const w = entry.size.width * item.scale;
      const h = entry.size.height * item.scale;
      let y = item.y;
      if (item.tall) {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const rect = { left: item.x - w / 2, right: item.x + w / 2, top: y - h, bottom: y };
          const clash = placed.find((other) => rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top);
          if (!clash) break;
          y = clash.top - 4;
        }
        placed.push({ left: item.x - w / 2, right: item.x + w / 2, top: y - h, bottom: y });
      }
      entry.element.style.transform = `translate(${item.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${item.scale.toFixed(3)})`;
      entry.element.style.zIndex = String(Math.round(1000 - item.distance * 10));
    }
  }

  dispose() {
    this.entries.forEach((entry) => {
      window.clearTimeout(entry.bubbleTimer);
      entry.element.remove();
    });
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
    const session = document.createElement("div");
    session.className = "scene-label-session";
    session.hidden = true;
    const bar = document.createElement("div");
    bar.className = "scene-label-bar";
    const fill = document.createElement("i");
    bar.appendChild(fill);
    element.append(head, subtitle, session, bar);
    element.style.display = "none";
    this.container.appendChild(element);
    const entry: LabelEntry = {
      element, title, subtitle, session, sessionPending: false, chip, bar, fill, anchor: new THREE.Vector3(), spec, visible: false, signature: "", size: null,
      bubble: null, bubbleUntil: 0, bubbleTimer: 0,
    };
    this.entries.set(id, entry);
    return entry;
  }
}

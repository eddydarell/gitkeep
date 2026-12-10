import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { Labels } from "../src/scene/fx/Labels.js";
import type { Actor } from "../src/scene/actors/Actor.js";

class ElementStub {
  children: ElementStub[] = [];
  parent: ElementStub | null = null;
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty: () => undefined };
  className = "";
  textContent = "";
  hidden = false;
  offsetWidth = 120;
  offsetHeight = 36;
  classList = { add: (_name: string) => undefined, remove: (_name: string) => undefined };
  appendChild(child: ElementStub) { child.parent = this; this.children.push(child); return child; }
  append(...children: ElementStub[]) { children.forEach((child) => this.appendChild(child)); }
  setAttribute(_name: string, _value: string) {}
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
}

test("a speaking patrol guard gets a visible bubble without an existing nameplate", () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => new ElementStub() } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout, clearTimeout } });
  const host = new ElementStub();
  const labels = new Labels(host as unknown as HTMLElement);
  try {
    const actor = {
      id: "night-guard-1", name: "Night guard 1", role: "Village soldier", soldier: true,
      object: new THREE.Group(), species: { height: 2 },
    } as unknown as Actor;
    labels.sayForActor(actor, "The rain has passed.", 10_000);
    assert.equal(host.children.length, 1);
    const label = host.children[0];
    const bubble = label.children.find((child) => child.className === "label-bubble");
    assert.equal(bubble?.textContent, "The rain has passed.");
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 30);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    labels.update(camera, 800, 800);
    assert.equal(label.style.display, "", "speech makes a distant guard's label visible");
  } finally {
    labels.dispose();
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

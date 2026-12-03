import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { LYRE_MODEL } from "../AssetRegistry";
import { setExtraBlockers } from "../nav/extraBlockers";
import { solidBoxTriangles } from "../nav/extract";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

const LYRE_SCALE = 1.7;
const PEDESTAL_HEIGHT = 0.5;
const NOTE_POOL = 14;
const NOTE_LIFE = 4.2;
const NOTE_RISE = 2.6;
const SPAWN_EVERY = 0.55;
const GLYPHS = ["♪", "♫", "♩", "♬"];
const TINTS = ["#ffe08a", "#ffffff", "#ffc86b", "#bfe6ff"];

export interface NoteFrame {
  /** Metres above the spawn point. */
  rise: number;
  /** Sideways drift in metres. */
  sway: number;
  opacity: number;
  scale: number;
}

/** Where a note is `age` seconds after it left the lyre: it eases upward, weaves side to side, fades in and then out. */
export function noteFrame(age: number, life: number, phase: number): NoteFrame {
  const t = Math.min(1, Math.max(0, age / life));
  const fadeIn = Math.min(1, t / 0.12);
  const fadeOut = Math.min(1, (1 - t) / 0.35);
  return {
    rise: NOTE_RISE * (1 - (1 - t) * (1 - t)),
    sway: Math.sin(t * Math.PI * 2.4 + phase) * (0.12 + 0.3 * t),
    opacity: Math.max(0, Math.min(fadeIn, fadeOut)),
    scale: 0.7 + 0.5 * Math.min(1, t * 3),
  };
}

function glyphTexture(glyph: string, tint: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d")!;
  context.font = "700 52px 'Segoe UI Symbol', 'Apple Symbols', serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.shadowColor = "rgba(255, 190, 80, 0.9)";
  context.shadowBlur = 10;
  context.fillStyle = tint;
  context.fillText(glyph, 32, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface Note {
  sprite: THREE.Sprite;
  age: number;
  phase: number;
  drift: number;
  active: boolean;
}

/** A lyre on a small stone plinth by the town hall. It opens Spotify when clicked and sheds music notes while music plays. */
export class Lyre {
  readonly group = new THREE.Group();
  private readonly notes: Note[] = [];
  private readonly textures: THREE.CanvasTexture[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly hit = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 2.2, 8), new THREE.MeshBasicMaterial({ visible: false }));
  private readonly instrument = new THREE.Group();
  private readonly spot: Vec2 | null;
  private model: THREE.Object3D | null = null;
  private playing = false;
  private spawnTimer = 0;
  private spawned = 0;
  private glow = 0;
  private disposed = false;

  constructor(private readonly ctx: WorldContext, load: (path: string) => Promise<GLTF>, onOpen: () => void, avoid: Vec2 | null = null) {
    this.spot = this.findSpot(avoid);
    this.group.name = "lyre";
    this.group.userData.entityId = "lyre";

    const stone = new THREE.MeshStandardMaterial({ color: 0x9c9a94, roughness: 0.95, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x6f6d68, roughness: 1, flatShading: true });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.16, 12), stone);
    base.position.y = 0.08;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, PEDESTAL_HEIGHT - 0.16, 10), dark);
    column.position.y = 0.16 + (PEDESTAL_HEIGHT - 0.16) / 2;
    this.materials.push(stone, dark, this.hit.material as THREE.Material);
    this.instrument.position.y = PEDESTAL_HEIGHT;
    this.hit.position.y = 1.1;
    this.group.add(base, column, this.instrument, this.hit);
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh !== this.hit) { mesh.castShadow = true; mesh.receiveShadow = true; }
    });

    if (this.spot) {
      const ground = ctx.nav.groundAt(this.spot.x, this.spot.z, 0);
      this.group.position.set(this.spot.x, ground, this.spot.z);
      this.group.rotation.y = Math.atan2(ctx.center.x - this.spot.x, ctx.center.z - this.spot.z);
      ctx.scene.add(this.group);
      ctx.setClickable(this.group, true);
      setExtraBlockers(ctx.nav, "lyre", solidBoxTriangles(this.spot.x, this.spot.z, 1.1, 1.1, ground, ground + PEDESTAL_HEIGHT + 0.7));
    }

    ctx.onClick(({ entityId }) => {
      if (!this.spot || entityId !== "lyre") return false;
      onOpen();
      return true;
    });

    void load(LYRE_MODEL).then((gltf) => {
      if (this.disposed) return;
      const model = gltf.scene.clone(true);
      const box = new THREE.Box3().setFromObject(model);
      model.scale.setScalar(LYRE_SCALE);
      model.position.y = -box.min.y * LYRE_SCALE;
      model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.material = (mesh.material as THREE.Material).clone();
        this.materials.push(mesh.material as THREE.Material);
      });
      this.model = model;
      this.instrument.add(model);
    }).catch(() => undefined);
  }

  /** Close to the town hall: a free, off-path cell a few metres from its door, clear of the trophy dais. */
  private findSpot(avoid: Vec2 | null): Vec2 | null {
    const { ctx } = this;
    const hall = ctx.landmark("house-two-story") ?? ctx.center;
    return ctx.nav.bestCellNear(hall.x, hall.z, 0.9, 8, (point) => {
      const cell = ctx.nav.index(point.x, point.z);
      if (cell >= 0 && ctx.nav.pathMask[cell]) return Infinity;
      const fromHall = Math.hypot(point.x - hall.x, point.z - hall.z);
      if (fromHall < 2.2) return Infinity;
      if (avoid && Math.hypot(point.x - avoid.x, point.z - avoid.z) < 3.4) return Infinity;
      return Math.abs(fromHall - 3.6) + ctx.random() * 0.4;
    });
  }

  get position(): Vec2 | null {
    return this.spot;
  }

  setPlaying(playing: boolean) {
    this.playing = playing;
  }

  private makeNote(): Note {
    const index = this.notes.length;
    const texture = glyphTexture(GLYPHS[index % GLYPHS.length], TINTS[(index >> 1) % TINTS.length]);
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0, fog: false });
    this.textures.push(texture);
    this.materials.push(material);
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = 5;
    this.ctx.scene.add(sprite);
    const note: Note = { sprite, age: 0, phase: 0, drift: 0, active: false };
    this.notes.push(note);
    return note;
  }

  private emit() {
    const free = this.notes.find((note) => !note.active) ?? (this.notes.length < NOTE_POOL ? this.makeNote() : null);
    if (!free) return;
    free.active = true;
    free.age = 0;
    free.phase = this.ctx.random() * Math.PI * 2;
    free.drift = (this.ctx.random() - 0.5) * 0.5;
    free.sprite.visible = true;
    this.spawned += 1;
  }

  update(delta: number, now: number) {
    if (!this.spot) return;
    this.glow += ((this.playing ? 1 : 0) - this.glow) * Math.min(1, delta * 2.5);
    this.instrument.rotation.z = this.glow * Math.sin(now * 2.2) * 0.035;
    this.instrument.position.y = PEDESTAL_HEIGHT + this.glow * (0.04 + Math.sin(now * 3) * 0.02);
    if (this.model) {
      this.model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        const material = mesh.isMesh ? (mesh.material as THREE.MeshStandardMaterial) : null;
        if (material?.emissive) {
          material.emissive.setRGB(1, 0.72, 0.25);
          material.emissiveIntensity = this.glow * (0.18 + 0.1 * Math.sin(now * 4));
        }
      });
    }

    if (this.playing) {
      this.spawnTimer -= delta;
      if (this.spawnTimer <= 0) {
        this.emit();
        this.spawnTimer = SPAWN_EVERY * (0.7 + this.ctx.random() * 0.7);
      }
    }

    const top = this.group.position.y + PEDESTAL_HEIGHT + 0.95;
    const side = Math.cos(this.group.rotation.y);
    const depth = -Math.sin(this.group.rotation.y);
    this.notes.forEach((note) => {
      if (!note.active) return;
      note.age += delta;
      if (note.age >= NOTE_LIFE) {
        note.active = false;
        note.sprite.visible = false;
        return;
      }
      const frame = noteFrame(note.age, NOTE_LIFE, note.phase);
      const lateral = frame.sway + note.drift * (note.age / NOTE_LIFE);
      note.sprite.position.set(this.group.position.x + side * lateral, top + frame.rise, this.group.position.z + depth * lateral);
      note.sprite.scale.setScalar(0.42 * frame.scale);
      (note.sprite.material as THREE.SpriteMaterial).opacity = frame.opacity;
    });
  }

  get notesSpawned() {
    return this.spawned;
  }

  dispose() {
    this.disposed = true;
    this.ctx.setClickable(this.group, false);
    setExtraBlockers(this.ctx.nav, "lyre", null);
    this.group.removeFromParent();
    this.notes.forEach((note) => note.sprite.removeFromParent());
    this.textures.forEach((texture) => texture.dispose());
    this.materials.forEach((material) => material.dispose());
  }
}

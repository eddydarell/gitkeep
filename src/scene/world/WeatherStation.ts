import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { WEATHER_STATION_MODEL } from "../AssetRegistry";
import { solidBoxTriangles } from "../nav/extract";
import { setExtraBlockers } from "../nav/extraBlockers";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

const WEATHER_STATION_ID = "weather-station";
const ZAP_SECONDS = 0.36;

/** A mysterious mast that materializes behind the guild hall while live weather is enabled. */
export class WeatherStation {
  private readonly group = new THREE.Group();
  private readonly spot: Vec2 | null;
  private readonly ground: number;
  private enabled = false;
  private disposed = false;
  private blocked = false;
  private model: THREE.Object3D | null = null;
  private anchorHeight = 7;
  private transition: { show: boolean; age: number } | null = null;
  private zap: { group: THREE.Group; line: THREE.Line; light: THREE.PointLight } | null = null;

  constructor(private readonly ctx: WorldContext, load: (path: string) => Promise<GLTF>, private readonly onOpen: () => void) {
    this.spot = this.findSpot();
    this.ground = this.spot ? ctx.nav.groundAt(this.spot.x, this.spot.z, 0) : 0;
    this.group.name = WEATHER_STATION_ID;
    this.group.userData.entityId = WEATHER_STATION_ID;
    this.group.visible = false;

    if (!this.spot) return;
    this.group.position.set(this.spot.x, this.ground, this.spot.z);
    this.group.rotation.y = Math.atan2(ctx.center.x - this.spot.x, ctx.center.z - this.spot.z);
    ctx.scene.add(this.group);
    ctx.onClick(({ entityId }) => {
      if (entityId !== WEATHER_STATION_ID || !this.enabled || !this.group.visible) return false;
      this.onOpen();
      return true;
    });

    void load(WEATHER_STATION_MODEL).then((gltf) => {
      if (this.disposed) return;
      const model = gltf.scene.clone(true);
      const bounds = new THREE.Box3().setFromObject(model);
      model.position.y -= bounds.min.y;
      model.updateMatrixWorld(true);
      this.anchorHeight = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).y + 0.6;
      model.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });
      this.model = model;
      this.group.add(model);
      if (this.enabled) this.transitionTo(true);
    }).catch(() => undefined);
  }

  get visible() {
    return Boolean(this.model && this.group.visible);
  }

  /** Writes the point above the mast into `out`; false while it is absent. */
  headAt(out: THREE.Vector3): boolean {
    if (!this.visible) return false;
    this.group.localToWorld(out.set(0, this.anchorHeight, 0));
    return true;
  }

  setEnabled(enabled: boolean) {
    if (this.disposed || this.enabled === enabled) return;
    this.enabled = enabled;
    if (this.model) this.transitionTo(enabled);
  }

  update(delta: number) {
    if (!this.transition || !this.zap) return;
    this.transition.age += delta;
    const strength = Math.max(0, 1 - this.transition.age / ZAP_SECONDS);
    (this.zap.line.material as THREE.LineBasicMaterial).opacity = strength;
    this.zap.light.intensity = 22 * strength;
    if (this.transition.age < ZAP_SECONDS) return;
    if (!this.transition.show) {
      this.group.visible = false;
      this.setBlocked(false);
    }
    this.transition = null;
    this.clearZap();
  }

  private findSpot(): Vec2 | null {
    const hall = this.ctx.landmark("house-two-story") ?? this.ctx.center;
    let dx = hall.x - this.ctx.center.x;
    let dz = hall.z - this.ctx.center.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.01) {
      dx = 0;
      dz = -1;
    } else {
      dx /= length;
      dz /= length;
    }
    // Step around the rear corner so the hall does not hide the mast from the village view.
    const target = { x: hall.x + dx * 5.5 + dz * 6, z: hall.z + dz * 5.5 - dx * 6 };
    return this.ctx.nav.bestCellNear(target.x, target.z, 0.65, 4.5, (point) => {
      const index = this.ctx.nav.index(point.x, point.z);
      const behindHall = (point.x - hall.x) * dx + (point.z - hall.z) * dz;
      if (index < 0 || this.ctx.nav.pathMask[index] || behindHall < 4.2) return Infinity;
      return Math.hypot(point.x - target.x, point.z - target.z);
    });
  }

  private transitionTo(show: boolean) {
    this.transition = { show, age: 0 };
    this.clearZap();
    if (show) {
      this.group.visible = true;
      this.ctx.setClickable(this.group, true);
      this.setBlocked(true);
    } else {
      this.ctx.setClickable(this.group, false);
    }
    this.createZap();
  }

  private setBlocked(on: boolean) {
    if (!this.spot || this.blocked === on) return;
    this.blocked = on;
    setExtraBlockers(this.ctx.nav, WEATHER_STATION_ID, on
      ? solidBoxTriangles(this.spot.x, this.spot.z, 0.7, 0.7, this.ground, this.ground + this.anchorHeight)
      : null);
  }

  private createZap() {
    if (!this.spot) return;
    const effect = new THREE.Group();
    effect.position.set(this.spot.x, this.ground, this.spot.z);
    const points: THREE.Vector3[] = [];
    const height = Math.max(9, this.anchorHeight + 2);
    let x = (this.ctx.random() - 0.5) * 1.2;
    let z = (this.ctx.random() - 0.5) * 1.2;
    for (let index = 0; index <= 10; index += 1) {
      const t = index / 10;
      points.push(new THREE.Vector3(x, height * (1 - t), z));
      x += -x * 0.3 + (this.ctx.random() - 0.5) * 1.6 * (1 - t);
      z += -z * 0.3 + (this.ctx.random() - 0.5) * 1.6 * (1 - t);
    }
    points[points.length - 1].set(0, 0.15, 0);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xbaf5ff, transparent: true, opacity: 1, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    line.frustumCulled = false;
    effect.add(line);
    const light = new THREE.PointLight(0x8deaff, 22, 18, 2);
    light.position.y = this.anchorHeight * 0.55;
    effect.add(light);
    this.ctx.scene.add(effect);
    this.zap = { group: effect, line, light };
    this.ctx.sound("spellLightning", this.spot);
    this.ctx.sparks.burst(new THREE.Vector3(this.spot.x, this.ground + this.anchorHeight * 0.55, this.spot.z), 24, {
      velocity: new THREE.Vector3(0, 1.8, 0), spread: 1.3, life: 0.65, size: 0.13, color: 0x9beeff, gravity: -0.3,
    });
  }

  private clearZap() {
    if (!this.zap) return;
    this.zap.group.removeFromParent();
    this.zap.line.geometry.dispose();
    (this.zap.line.material as THREE.Material).dispose();
    this.zap.light.dispose();
    this.zap = null;
  }

  dispose() {
    this.disposed = true;
    this.transition = null;
    this.ctx.setClickable(this.group, false);
    this.setBlocked(false);
    this.clearZap();
    this.group.removeFromParent();
  }
}

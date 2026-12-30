import * as THREE from "three";

const NIGHT_SKY = new THREE.Color(0x0a1224);
const DUSK_SKY = new THREE.Color(0x9a6f78);
const DAY_SKY = new THREE.Color(0xa9c2be);
const SNOW_SKY = new THREE.Color(0xd3dbe4);
const SNOW_NIGHT_SKY = new THREE.Color(0x1a2438);

const STORM_DAY_SKY = new THREE.Color(0x5b656f);
const STORM_NIGHT_SKY = new THREE.Color(0x060a13);
const FLASH_SKY = new THREE.Color(0xcad8ff);
const FOG_COLOR = new THREE.Color(0xb9c5c8);

const smooth = (value: number) => value * value * (3 - 2 * value);

function flakeTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.5, "rgba(255,255,255,0.7)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(canvas);
}

class Snowfall {
  private readonly points: THREE.Points;
  private readonly positions: Float32Array;
  private readonly speeds: Float32Array;
  private readonly phases: Float32Array;
  private readonly material: THREE.PointsMaterial;
  private readonly texture: THREE.Texture;
  private time = 0;

  constructor(parent: THREE.Object3D, private readonly count: number, private readonly box: { x: number; y: number; z: number }) {
    this.positions = new Float32Array(count * 3);
    this.speeds = new Float32Array(count);
    this.phases = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      this.positions[index * 3] = (Math.random() - 0.5) * box.x;
      this.positions[index * 3 + 1] = Math.random() * box.y;
      this.positions[index * 3 + 2] = (Math.random() - 0.5) * box.z;
      this.speeds[index] = 0.8 + Math.random() * 1.1;
      this.phases[index] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.texture = flakeTexture();
    this.material = new THREE.PointsMaterial({
      map: this.texture, size: 0.2, transparent: true, opacity: 0, depthWrite: false, color: 0xffffff, fog: false,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 7;
    parent.add(this.points);
  }

  update(delta: number, amount: number, center: THREE.Vector3) {
    this.points.visible = amount > 0.02;
    if (!this.points.visible) return;
    this.material.opacity = Math.min(0.9, amount);
    this.time += delta;
    this.points.position.set(center.x, 0, center.z);
    const { box } = this;
    for (let index = 0; index < this.count; index += 1) {
      const base = index * 3;
      this.positions[base + 1] -= this.speeds[index] * delta;
      this.positions[base] += Math.sin(this.time * 0.7 + this.phases[index]) * 0.35 * delta;
      this.positions[base + 2] += Math.cos(this.time * 0.6 + this.phases[index]) * 0.25 * delta;
      if (this.positions[base + 1] < 0) {
        this.positions[base + 1] += box.y;
        this.positions[base] = (Math.random() - 0.5) * box.x;
        this.positions[base + 2] = (Math.random() - 0.5) * box.z;
      }
    }
    this.points.geometry.getAttribute("position").needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/** Sky, fog, sun/moon, stars, lanterns and snow: everything that changes with the time of day and season. */
export class Atmosphere {
  /** Smoothed brightness actually shown; eases towards the clock so manual switches fade. */
  light = 1;
  snow = 0;
  /** Storm cloud cover, 0 to 1, and the brightness of a lightning flash; both are set from the weather each frame. */
  rain = 0;
  flash = 0;
  weatherFog = 0;
  weatherSnow = 0;
  cloudCover = 0;
  private snowTarget = 0;
  private fogLevel = 0;
  private cloudLevel = 0;
  private readonly snowUniform = { value: 0 };
  private readonly stars: THREE.Points;
  private readonly lanterns: Array<{ light: THREE.PointLight; glow: THREE.Mesh; phase: number }> = [];
  private readonly snowfall: Snowfall;
  private readonly background = new THREE.Color();
  private readonly scratch = new THREE.Color();
  private readonly dayPosition = new THREE.Vector3();
  private readonly nightPosition = new THREE.Vector3(14, 22, -12);
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly sun: THREE.DirectionalLight,
    private readonly hemisphere: THREE.HemisphereLight,
  ) {
    const count = 600;
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      const theta = Math.random() * Math.PI * 2;
      const y = 0.08 + Math.random() * 0.92;
      const ring = Math.sqrt(1 - y * y);
      positions[index * 3] = Math.cos(theta) * ring * 170;
      positions[index * 3 + 1] = y * 170;
      positions[index * 3 + 2] = Math.sin(theta) * ring * 170;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.stars = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false,
    }));
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -1;
    scene.add(this.stars);
    this.snowfall = new Snowfall(scene, 1800, { x: 74, y: 30, z: 74 });
  }

  /** Warm lights and glowing bulbs that come on at night. A fixed number keeps shaders from recompiling. */
  addLanterns(points: Array<{ x: number; y: number; z: number }>) {
    points.forEach((point, index) => {
      const light = new THREE.PointLight(0xffb468, 0, 14, 2);
      light.position.set(point.x, point.y + 2.3, point.z);
      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0, fog: false }),
      );
      glow.position.copy(light.position);
      this.scene.add(light, glow);
      this.lanterns.push({ light, glow, phase: index * 1.7 });
    });
  }

  setSnow(on: boolean) {
    this.snowTarget = on ? 1 : 0;
  }

  /** Adds a white layer to the upward-facing surfaces of a material, controlled by the shared snow amount. */
  patchSnow(material: THREE.Material) {
    const standard = material as THREE.MeshStandardMaterial;
    if (!standard.isMeshStandardMaterial || standard.userData.snowPatched) return;
    standard.userData.snowPatched = true;
    const uniform = this.snowUniform;
    const previous = standard.onBeforeCompile;
    standard.onBeforeCompile = (shader, renderer) => {
      previous?.call(standard, shader, renderer);
      shader.uniforms.uSnow = uniform;
      shader.fragmentShader = `uniform float uSnow;\n${shader.fragmentShader.replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        {
          vec3 snowUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float snowCover = smoothstep(0.42, 0.78, dot(normalize(normal), snowUp)) * uSnow;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 1.0), snowCover);
        }`,
      )}`;
    };
    standard.customProgramCacheKey = () => "snow-cover";
    standard.needsUpdate = true;
  }

  update(delta: number, daylight: number, progress: number, phase: "day" | "night", camera: THREE.Camera, focus: THREE.Vector3) {
    this.time += delta;
    this.light += (daylight - this.light) * (1 - Math.exp(-delta * 1.6));
    this.fogLevel += (this.weatherFog - this.fogLevel) * (1 - Math.exp(-delta * 0.8));
    this.cloudLevel += (this.cloudCover - this.cloudLevel) * (1 - Math.exp(-delta * 0.5));
    const snowTarget = Math.max(this.snowTarget, this.weatherSnow);
    this.snow += Math.sign(snowTarget - this.snow) * Math.min(Math.abs(snowTarget - this.snow), delta * 0.28);
    this.snowUniform.value = smooth(this.snow);
    const d = this.light;

    // Sky and fog.
    if (d < 0.5) this.background.copy(NIGHT_SKY).lerp(DUSK_SKY, d / 0.5);
    else this.background.copy(DUSK_SKY).lerp(DAY_SKY, (d - 0.5) / 0.5);
    this.scratch.copy(SNOW_NIGHT_SKY).lerp(SNOW_SKY, d);
    this.background.lerp(this.scratch, this.snow * 0.55);
    const gloom = Math.max(smooth(this.rain), smooth(this.cloudLevel) * 0.48);
    if (gloom > 0) {
      this.scratch.copy(STORM_NIGHT_SKY).lerp(STORM_DAY_SKY, d);
      this.background.lerp(this.scratch, gloom * 0.85);
    }
    if (this.flash > 0) this.background.lerp(FLASH_SKY, Math.min(1, this.flash) * 0.55);
    (this.scene.background as THREE.Color).copy(this.background);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(this.background);
    fog.color.lerp(FOG_COLOR, smooth(this.fogLevel) * 0.7);
    fog.near = Math.max(5, 70 - 48 * gloom - 42 * smooth(this.fogLevel));
    fog.far = Math.max(fog.near + 12, 150 - 70 * gloom - 105 * smooth(this.fogLevel));

    // Hemisphere ambient light.
    this.hemisphere.color.setHex(0x5f78b8).lerp(this.scratch.setHex(0xe6f3e6), d);
    this.hemisphere.groundColor.setHex(0x161c30).lerp(this.scratch.setHex(0x687047), d);
    this.hemisphere.intensity = (0.65 + (2 - 0.65) * d) * (1 - 0.4 * gloom) + this.flash * 2.4;

    // The sun by day, the moon by night: one shadow-casting light that changes colour and place.
    const angle = Math.PI * (0.16 + 0.68 * (phase === "day" ? progress : 0.5));
    this.dayPosition.set(-Math.cos(angle) * 26, 9 + Math.sin(angle) * 20, 12);
    this.sun.position.lerpVectors(this.nightPosition, this.dayPosition, d);
    const sunset = 1 - Math.abs(d - 0.5) * 2;
    this.sun.color.setHex(0x8fa8ff).lerp(this.scratch.setHex(0xffe3ae), d).lerp(this.scratch.setHex(0xff9a5a), Math.max(0, sunset) * 0.5);
    this.sun.intensity = (0.9 + (3 - 0.9) * d) * (1 - 0.72 * gloom) + this.flash * 2.2;

    // Stars follow the camera so they stay on the horizon.
    this.stars.position.copy(camera.position);
    (this.stars.material as THREE.PointsMaterial).opacity = Math.pow(1 - d, 2) * (1 - this.snow * 0.6) * (1 - gloom) * 0.9;
    this.stars.visible = d < 0.97;

    const dark = Math.max(Math.pow(1 - d, 1.5), gloom * 0.55);
    this.lanterns.forEach((lantern) => {
      const flicker = 1 + Math.sin(this.time * 7 + lantern.phase) * 0.06 + Math.sin(this.time * 13 + lantern.phase * 2) * 0.04;
      lantern.light.intensity = dark * 15 * flicker;
      (lantern.glow.material as THREE.MeshBasicMaterial).opacity = Math.min(1, dark * 1.4);
      lantern.glow.visible = dark > 0.02;
    });

    this.snowfall.update(delta, smooth(this.snow), focus);
  }

  dispose() {
    this.stars.removeFromParent();
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    this.lanterns.forEach(({ light, glow }) => {
      light.removeFromParent();
      glow.removeFromParent();
      glow.geometry.dispose();
      (glow.material as THREE.Material).dispose();
    });
    this.snowfall.dispose();
  }
}

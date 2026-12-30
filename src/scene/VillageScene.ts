import * as THREE from "three";
import { HARNESS_BADGES } from "../harness";
import { nextFrameTime, QualityController, type PowerSource, type QualityProfile } from "../quality";
import { Bard } from "./world/Bard";
import { Social } from "./world/Social";
import type { Ballad } from "../ballad";
import { Graveyard } from "./world/Graveyard";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import type { Agent, AgentActivity } from "../types";
import { assetForAgent, SCORCHED_TREE_MODEL, VILLAGE_KIT, WILLOW_MODEL } from "./AssetRegistry";
import { UNIT_OVERRIDES_EVENT } from "./unitOverrides";
import { agentActivity, visibleInVillage, waitingForSubagents } from "./Behavior";
import { VillageNavigation } from "./Navigation";
import { NavGrid, type NavSource, type Vec2 } from "./nav/NavGrid";
import { navigationMapSvg } from "./nav/debugMap";
import { boxTriangles, extractNavSource, fallbackNavSource } from "./nav/extract";
import { speciesFor, type Species } from "./species";
import { Locomotion, type Actor } from "./actors/Actor";
import { ownMaterials, prepareModel, setModelOpacity } from "./actors/AnimRig";
import { AgentVisual } from "./agents/AgentVisual";
import { ACTIVITY_LABEL, disposeObject } from "./agents/poses";
import { Labels, type LabelSpec } from "./fx/Labels";
import { timePortal } from "./fx/TimePortal";
import { Particles, Slashes } from "./fx/Particles";
import { Atmosphere } from "./world/Atmosphere";
import { Campfire } from "./world/Campfire";
import { Rainbow } from "./world/Rainbow";
import { Scorch } from "./world/Scorch";
import { ChapelBell } from "./world/ChapelBell";
import { Chimney } from "./world/Chimney";
import { ChristmasDecor } from "./world/Christmas";
import { Combat } from "./world/Combat";
import type { SoundCue, SpawnOptions, ThreatKind, WorldContext } from "./world/context";
import { DayNight, clockLabel, type Phase } from "./world/DayNight";
import { DragonController } from "./world/Dragon";
import { Ecology, type WildlifeTrigger } from "./world/Ecology";
import { GiftShower } from "./world/GiftShower";
import { applyGreetingPose, beginGreeting, canGreet, updateGreeting } from "./world/Greetings";
import { habitatFor, interestFor } from "./world/habitat";
import { agentRoamingDestination } from "./world/agentRoaming";
import { Priest } from "./world/Priest";
import { Progression } from "./world/Progression";
import { NO_EXPANSION, planExpansion, TerrainExpansion } from "./world/TerrainExpansion";
import { buildingCount } from "../progression";
import { Lyre } from "./world/Lyre";
import { Priestess, type MusicSceneState } from "./world/Priestess";
import { FrogPrince, PRINCE_ID } from "./world/FrogPrince";
import { TrophyHall, type HallTrophy } from "./world/TrophyHall";
import { setSceneEventSink, emitSceneEvent } from "./world/progressState";
import type { SceneEventKind } from "../statsTypes";
import { StarGirl, STAR_GIRL_ID } from "./world/StarGirl";
import { Herald, HERALD_ID } from "./world/Herald";
import { Timekeeper, TIMEKEEPER_ID } from "./world/Timekeeper";
import { TimeTraveler } from "./world/TimeTraveler";
import { Cinematic, PRIORITY } from "./world/Cinematic";
import type { GraveRecord } from "./world/graveRecords";
import type { Announcement, PrDashboard } from "../prTypes";
import { Interactions } from "./world/Interactions";
import { SleighFlight } from "./world/Sleigh";
import { Weather, type WeatherConditions, type WeatherMode } from "./world/Weather";
import { WeatherStation } from "./world/WeatherStation";
import { BASE_CAMERA_FOV, clampFirstPersonPitch, FIRST_PERSON_FOV, firstPersonPose } from "./firstPerson";
import { retainFrameSample, summarizeFrameSamples, type FrameSample } from "./frameStats";

export type { WildlifeTrigger } from "./world/Ecology";
export type { Phase } from "./world/DayNight";
export type { SoundCue, ThreatKind } from "./world/context";
export type { WeatherMode } from "./world/Weather";
export type SceneMode = "overview" | "follow" | "firstPerson";

const palette = { grass: 0x637b4c, wood: 0x684832 };
/** Camera position relative to the village centre when the view is (re)centred; matches the opening shot. */
/** Where "center view" (C) puts the camera: the original viewing direction, but down at tall-building height. */
const CENTER_OFFSET = new THREE.Vector3(20, 13.5, 29.5);
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const modelCache = new Map<string, Promise<GLTF>>();

function loadModel(path: string, onProgress?: (fraction: number) => void) {
  let loading = modelCache.get(path);
  if (!loading) {
    loading = gltfLoader.loadAsync(path, onProgress ? (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    } : undefined);
    modelCache.set(path, loading);
  }
  return loading;
}

function seedFor(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0 || 1;
}

const mat = (color: number, roughness = 1) => new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });

const AGENT_FIELDS = [
  "state", "permission", "toolName", "activity", "inputTokens", "outputTokens", "tokens", "reportedCostUsd",
  "estimatedCostUsd", "model", "lastOutcome", "lastOutcomeAt", "name", "role", "branch", "location", "villageId", "realmName", "foreign", "parentSessionId", "sessionTitle", "harness",
] as const;

const STATIONS: Partial<Record<AgentActivity, string>> = {
  editing: "blacksmith",
  reading: "chapel",
  writing: "chapel",
  shell: "watchtower",
  web: "gate",
  todo: "market-stall",
};

const TONE: Record<AgentActivity, NonNullable<LabelSpec["chipTone"]>> = {
  idle: "idle", thinking: "thinking", writing: "working", reading: "working", editing: "working", shell: "working",
  web: "web", todo: "working", skill: "skill", subagent: "skill", compacting: "working", working: "working", permission: "attention", sleeping: "idle",
};

export interface SceneHandle {
  resize: () => void;
  setQuality: (profile: QualityProfile, power: PowerSource) => void;
  update: (agents: Agent[], selectedId: string | null, mode: SceneMode, underAttack: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  /** Applies what a realm level unlocks (decorations, buildings, residents, stronger defenders). */
  setProgress: (level: number) => void;
  /** Puts the earned trophies on the Trophy Hall dais. */
  setTrophies: (list: HallTrophy[]) => void;
  /** What Spotify is playing: the lyre sheds notes while it plays and the oracle priestess sings along. Null when nothing is. */
  setMusic: (state: MusicSceneState | null) => void;
  /** Gives the choral star girl the latest PR dashboard (for her idle lines). */
  setPrDashboard: (dashboard: PrDashboard | null) => void;
  /** Queues PR news for the choral star girl to announce. */
  announcePrs: (list: Announcement[]) => void;
  /** Queues work-connector news for Father Aldric. */
  announceWork: (text: string) => void;
  /** Queues mail and calendar news for Wren, the village herald. */
  announceHerald: (text: string) => void;
  /** Where the point above the oracle priestess's head is on the canvas, in CSS pixels; null while she is away. */
  priestessScreen: () => { x: number; y: number; visible: boolean } | null;
  /** Where the floating clock above the church is on the canvas, in CSS pixels; null until the village is built. */
  pomodoroScreen: () => { x: number; y: number; visible: boolean } | null;
  /** Where the top of the weather station mast projects to on the canvas. */
  weatherStationScreen: () => { x: number; y: number; visible: boolean } | null;
  /** Starts or stops the cinematic camera. */
  setCinematic: (on: boolean) => void;
  /** The timekeeper rings the bell and says `text`; `tone` colours the sparks. */
  announcePomodoro: (text: string, tone: "focus" | "break" | "done" | "info") => void;
  triggerWildlife: (trigger: WildlifeTrigger) => boolean;
  /** Disable hostile encounters and dismiss any current raid. */
  setPeaceful: (on: boolean) => void;
  /** Jumps the village clock to day or night. */
  setPhase: (phase: Phase) => void;
  /** Flips between day and night and returns the new phase. */
  togglePhase: () => Phase;
  /** Read-only snapshot of the in-game clock. */
  clock: () => { time: number; label: string; phase: Phase; daylight: number };
  setChristmas: (on: boolean) => void;
  /** Clear skies, constant rain, random showers, or real-world weather. */
  setWeather: (mode: WeatherMode) => void;
  /** Applies the current conditions when live weather is selected. */
  setLiveWeather: (conditions: WeatherConditions | null) => void;
  /** Glides the camera back to the village centre and its default angle. */
  centerView: () => void;
  /** Positions and invariants for tests and diagnostics. */
  debug: () => SceneDebug;
  /** On-demand SVG of current navigation and landmarks, or null before the world is ready. */
  navMapSvg: () => string | null;
  /** Runs the simulation without rendering; for tests and diagnostics. */
  advance: (seconds: number, step?: number) => void;
  /** Moves the camera close to an actor or landmark; for tests and diagnostics. */
  focusDebug: (id: string, distance?: number, azimuth?: number, height?: number) => boolean;
  dispose: () => void;
}

export interface SceneDebug {
  ready: boolean;
  time: number;
  phase: Phase;
  daylight: number;
  snowy: boolean;
  raining: boolean;
  guards: number;
  actors: Array<{ id: string; kind: string; mode: string; x: number; y: number; z: number; ground: number; walkable: boolean; airborne: boolean; moving: boolean; speed: number; wildlife?: string; activity?: string; fade: number; loaded: boolean; hp?: number; phase?: string; archer?: boolean; soldier?: boolean; altitude?: number; sleeping?: boolean; alerted?: boolean }>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  landmarks: Record<string, Vec2 | null>;
  center: Vec2;
  camera: { x: number; y: number; z: number; fov: number };
  cameraMode: SceneMode;
  firstPersonId: string | null;
  performance: { fps: number; frameMs: number; frameIntervalMsMedian: number; frameIntervalMsP95: number; renderMsMedian: number; renderMsP95: number; sampleCount: number; pixelRatio: number; shadows: boolean; drawCalls: number; triangles: number };
  grid?: { minX: number; maxX: number; minZ: number; maxZ: number; walkable: number; source: Record<string, number> };
}

export interface SceneCallbacks {
  onSelect: (id: string) => void;
  onThreatChange: (active: boolean, kind: ThreatKind | null) => void;
  /** The rain started or stopped. */
  onRainChange?: (raining: boolean) => void;
  /** Something is playing music in the village (a bard): turn the background music down. */
  onMusicDuck?: (on: boolean) => void;
  onPhaseChange?: (phase: Phase) => void;
  /** Short sound effects; volume is 0-1 and already reflects distance from the camera. */
  onSound?: (cue: SoundCue, volume: number) => void;
  /** A line for a character to say when clicked; `topic` is "santa" for his Christmas greeting. */
  getChatter?: (who: Agent, topic: "chat" | "santa") => string | null;
  /** The id of the realm currently shown (used by the bard's ballad). */
  getRealmId?: () => string;
  /** The bard's ballad for a realm; the scene falls back to a folk verse if this fails or takes over 5s. */
  getBallad?: (realmId: string) => Promise<Ballad>;
  /** The bard finished singing the ballad. */
  onBalladPerformed?: (realmId: string) => void;
  /** The bard was clicked: open the ballad panel. */
  onBardClick?: (realmId: string) => void;
  /** The oracle priestess was clicked: show the album of the song she is singing. */
  onPriestessClick?: () => void;
  /** The lyre was clicked: open the Spotify panel. */
  onLyreClick?: () => void;
  /** The choral star girl was clicked: open the PR panel. */
  onStarGirlClick?: () => void;
  /** Wren the herald was clicked: open the mail and calendar notices panel. */
  onHeraldClick?: () => void;
  /** Chronos was clicked: open his Pomodoro conversation. */
  onTimekeeperClick?: () => void;
  /** The live-weather mast was clicked. */
  onWeatherStationClick?: () => void;
  /** Chronos has a line to show above the Pomodoro clock; return true when the app displayed it. */
  onTimekeeperSay?: (text: string) => boolean;
  /** A gravestone was clicked: show what happened to the run it remembers. */
  onGraveClick?: (record: GraveRecord) => void;
  /** The viewer took the camera (dragged or scrolled) while the cinematic camera was running. */
  onCinematicInterrupt?: () => void;
  /** The character followed by the first-person camera despawned; the view recentres on the village. */
  onFirstPersonLost?: () => void;
  onProgress?: (fraction: number) => void;
  onReady?: () => void;
  /** A village event worth counting: raid repelled, dragon slain, Santa caught, a grave dug. */
  onSceneEvent?: (kind: SceneEventKind) => void;
}

interface Effect {
  update: (delta: number) => boolean;
  dispose: () => void;
}

const CLOSE_UP = { radius: [7, 9], height: [3.5, 5] } as { radius: [number, number]; height: [number, number] };
const HOSTILE = new Set(["bear", "dragon", "wolf", "boar", "colossus"]);

export function mountVillageScene(canvas: HTMLCanvasElement, labelHost: HTMLElement, callbacks: SceneCallbacks): SceneHandle {
  let starGirl: StarGirl | null = null;
  let herald: Herald | null = null;
  let timekeeper: Timekeeper | null = null;
  let prDashboard: PrDashboard | null = null;
  const sceneSeed = Math.floor(Math.random() * 0xffff_ffff) >>> 0;
  let randomState = sceneSeed || 1;
  const random = () => {
    randomState = (randomState * 1664525 + 1013904223) >>> 0;
    return randomState / 0x1_0000_0000;
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa9c2be);
  scene.fog = new THREE.Fog(0xa9c2be, 70, 150);
  const camera = new THREE.PerspectiveCamera(BASE_CAMERA_FOV, 1, 0.1, 220);
  camera.position.set(17, 36, 25);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const hemisphere = new THREE.HemisphereLight(0xe6f3e6, 0x687047, 2);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight(0xffe3ae, 3);
  sun.position.set(-14, 24, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 80 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  const atmosphere = new Atmosphere(scene, sun, hemisphere);
  const dayNight = new DayNight();

  const fallbackWorld = new THREE.Group();
  const fallbackGround = new THREE.Mesh(new THREE.CircleGeometry(23, 24), mat(palette.grass));
  fallbackGround.rotation.x = -Math.PI / 2;
  fallbackGround.receiveShadow = true;
  fallbackWorld.add(fallbackGround);
  scene.add(fallbackWorld);

  const questBoard = new THREE.Group();
  const boardPost = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 1.7, 6), mat(palette.wood));
  boardPost.position.y = 0.85;
  const boardFace = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 0.12), mat(0x63462e));
  boardFace.position.y = 1.8;
  boardFace.userData.entityId = "quest-board";
  boardFace.castShadow = true;
  const boardPaper = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.8, 0.035), mat(0xe0c989));
  boardPaper.position.set(0, 1.8, 0.09);
  questBoard.add(boardPost, boardFace, boardPaper);
  questBoard.visible = false;
  scene.add(questBoard);

  /** The weeping willow by the quest board: click it to read the repository's git history. */
  const willow = new THREE.Group();
  willow.userData.entityId = "git-willow";
  willow.visible = false;
  const willowProxy = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 4.6, 8), new THREE.MeshBasicMaterial({ visible: false }));
  willowProxy.position.y = 2.3;
  willow.add(willowProxy);
  scene.add(willow);
  const WILLOW_HEIGHT = 4.6;
  void loadModel(WILLOW_MODEL).then((gltf) => {
    if (disposed) return;
    const model = gltf.scene.clone(true);
    const box = new THREE.Box3().setFromObject(model);
    const scale = WILLOW_HEIGHT / Math.max(0.01, box.max.y - box.min.y);
    const middle = box.getCenter(new THREE.Vector3());
    model.scale.setScalar(scale);
    model.position.set(-middle.x * scale, -box.min.y * scale, -middle.z * scale);
    model.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    willow.add(model);
  }).catch(() => {
    // The invisible click target remains; the tree just has no model.
  });
  let scorch: Scorch | null = null;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0.6, 0);
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 5;
  controls.maxDistance = 75;
  controls.zoomToCursor = true;

  const cinematic = new Cinematic({
    camera,
    center: () => center,
    landmark: (name) => landmark(name),
    groundAt: (x, z) => nav?.groundAt(x, z, 0) ?? 0,
    candidates: () => [...actors.values()]
      .filter((actor) => !actor.disposed && !actor.airborne && actor.mode !== "dying" && actor.fade > 0.5 && (actor.kind === "agent" || actor.kind === "villager"))
      .map((actor) => ({ id: actor.id, position: actor.object.position })),
    where: (id) => {
      const actor = actors.get(id);
      return actor && !actor.disposed && actor.fade > 0.2 ? actor.object.position : null;
    },
    battle: () => {
      const hostiles: THREE.Vector3[] = [];
      const defenders: THREE.Vector3[] = [];
      if (!ecology?.threat) return { hostiles, defenders };
      actors.forEach((actor) => {
        if (actor.disposed || actor.fade < 0.5 || actor.mode === "dying") return;
        if (actor.wildlife && HOSTILE.has(actor.wildlife) && actor.mode !== "exiting") hostiles.push(actor.object.position);
        else if (actor.soldier && actor.fight) defenders.push(actor.object.position);
      });
      return { hostiles, defenders };
    },
  });
  const cinematicPoint = new THREE.Vector3();
  const stopCinematic = (interrupted: boolean) => {
    if (!cinematic.active) return;
    cinematic.stop();
    controls.enabled = true;
    controls.target.copy(cinematic.target);
    controls.update();
    if (interrupted) callbacks.onCinematicInterrupt?.();
  };
  const takeOver = () => stopCinematic(true);
  canvas.addEventListener("pointerdown", takeOver);
  canvas.addEventListener("wheel", takeOver, { passive: true });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const entityLayer = new THREE.Group();
  scene.add(entityLayer);
  const effectLayer = new THREE.Group();
  scene.add(effectLayer);
  const sparks = new Particles(effectLayer, 1200, true);
  const flames = new Particles(effectLayer, 1600, true);
  const smoke = new Particles(effectLayer, 900, false);
  const slashes = new Slashes(effectLayer);
  const labels = new Labels(labelHost);
  const actors = new Map<string, Actor>();
  const effects: Effect[] = [];
  const windmillRotors: THREE.Object3D[] = [];
  let quality = new QualityController("auto", "unknown");
  let lastFrameTime = 0;
  let sampleStarted = 0;
  let sampleFrames = 0;
  let measuredFps = 0;
  let frameMs = 0;
  const frameSamples: FrameSample[] = [];

  let simTime = 0;
  let playbackSpeed = 1;
  let frame = 0;
  let disposed = false;
  let ready = false;
  let currentSelected: string | null = null;
  let currentMode: SceneMode = "overview";
  let pendingAgents: Agent[] | null = null;
  let firstPersonActive = false;
  let firstPersonId: string | null = null;
  let firstPersonLostId: string | null = null;
  let firstPersonYawOffset = 0;
  let firstPersonPitch = 0;
  let firstPersonDrag: { x: number; y: number } | null = null;
  let firstPersonReturn: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  let progression: Progression | null = null;
  let terrain: TerrainExpansion | null = null;
  let trophyHall: TrophyHall | null = null;
  let lyre: Lyre | null = null;
  let musicState: MusicSceneState | null = null;
  let priestess: Priestess | null = null;
  let priest: Priest | null = null;
  const pendingWorkNews: string[] = [];
  const pendingHeraldNews: string[] = [];
  let pendingLevel = 1;
  let pendingTrophies: HallTrophy[] = [];
  setSceneEventSink((kind) => {
    callbacks.onSceneEvent?.(kind);
    spotlightEvent(kind);
  });
  let shakeAmount = 0;
  const shakeOffset = new THREE.Vector3();
  let labelTick = 0;
  let navigation: VillageNavigation | null = null;
  let nav!: NavGrid;
  let loco!: Locomotion;
  let combat!: Combat;
  let ecology!: Ecology;
  let dragonController!: DragonController;
  let center: Vec2 = { x: 0, z: 0 };
  let bounds = { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
  let rimCache: Vec2[] = [];
  const landmarkCache = new Map<string, Vec2 | null>();
  let sourceCounts: Record<string, number> = {};
  let mapWater: Float32Array = new Float32Array(0);
  let mapPlots: Array<{ label: string; point: Vec2 }> = [];
  const civilianRespawns = new Map<string, { at: number; agent: Agent; fromHome?: boolean }>();
  /** Villagers who have gone to bed; they come back at dawn. */
  const sleepers = new Map<string, Agent>();
  let villageRoot: THREE.Object3D | null = null;
  let decor: ChristmasDecor | null = null;
  let sleigh: SleighFlight | null = null;
  let chimney: Chimney | null = null;
  let gifts: GiftShower | null = null;
  let lastSantaCelebration = -Infinity;
  let centerTween: { startedAt: number; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; fromPosition: THREE.Vector3; toPosition: THREE.Vector3 } | null = null;
  let christmasOn = false;
  const updaters: Array<{ update(delta: number, now: number): void; dispose?(): void }> = [];
  const outcomeListeners: Array<(outcome: "success" | "failure", at: Vec2, agent: Agent) => void> = [];
  const clickHandlers: Array<(click: { actor: Actor | null; ground: Vec2 | null; entityId: string | null }) => boolean> = [];
  const extraClickables = new Set<THREE.Object3D>();
  let weather: Weather | null = null;
  let weatherStation: WeatherStation | null = null;
  let weatherMode: WeatherMode = "clear";
  let liveWeatherConditions: WeatherConditions | null = null;

  const now = () => simTime;

  const ctx: WorldContext = {
    nav: undefined as unknown as NavGrid,
    loco: undefined as unknown as Locomotion,
    scene,
    actors,
    sparks,
    flames,
    smoke,
    slashes,
    labels,
    now,
    random,
    get bounds() { return bounds; },
    get center() { return center; },
    landmark,
    rimEntry,
    rimExit,
    spawn: spawnActor,
    remove: removeActor,
    knockDown,
    shake: (amount) => { shakeAmount = Math.max(shakeAmount, amount); },
    oneShot: (actor, clip, speed = 1) => {
      actor.rig?.play(clip, { once: true, speed, fade: 0.2 });
    },
    worldHeight: (x, z, fallback = 0) => (nav ? nav.groundAt(x, z, fallback) : fallback),
    sound: (cue, at) => {
      let volume = 1;
      if (at) volume = THREE.MathUtils.clamp(1 - (camera.position.distanceTo(new THREE.Vector3(at.x, 0, at.z)) - 12) / 70, 0.15, 1);
      if (cue === "meow" || cue === "cluck" || cue === "chirp" || cue === "squeak" || cue === "crow" || cue === "wings") {
        if (!at || volume < 0.3) return;
        volume *= cue === "squeak" || cue === "wings" ? 0.7 : 0.5;
      } else if (cue === "owl") {
        if (!at || volume < 0.2) return;
        volume *= 0.6;
      } else if (cue === "ribbit" || cue === "quack") {
        if (!at || volume < 0.3) return;
        volume *= 0.45;
      } else if (cue === "fire") {
        if (!at || volume < 0.2) return;
        volume *= 0.7;
      } else if (cue === "lute") {
        if (!at || volume < 0.15) return;
        volume *= 0.8;
      } else if (cue === "bell") {
        volume = 0.7;
      } else if (cue === "howl") {
        volume = 0.4;
      } else if (cue === "swing" || cue === "attack" || cue === "hurt" || cue === "arrow" || cue === "spellArcane" || cue === "spellFrost" || cue === "spellLightning") {
        volume *= 0.8;
      } else if (cue === "screamMale" || cue === "screamFemale") {
        if (!at || volume < 0.2) return;
        volume *= 0.75;
      }
      callbacks.onSound?.(cue, volume);
    },
    scorchTrees: (origin, forward, reach) => { scorch?.burn(origin, forward, reach); },
    launchSleigh: () => {
      if (!sleigh || sleigh.active) return false;
      void sleigh.launch();
      return true;
    },
    get sleighActive() { return sleigh?.active ?? false; },
    get puddles() { return weather?.puddles ?? []; },
    get sleepingResidents() { return [...sleepers.keys()]; },
    get raining() { return weather?.isRaining ?? false; },
    get snowy() { return christmasOn; },
    get wetness() { return weather?.wetness ?? 0; },
    get phase() { return dayNight.phase; },
    get weatherStationVisible() { return weatherStation?.visible ?? false; },
    get underAttack() { return Boolean(ecology?.threat); },
    get cameraPosition() { return { x: camera.position.x, z: camera.position.z }; },
    addUpdater: (updater) => { updaters.push(updater); },
    onOutcome: (listener) => { outcomeListeners.push(listener); },
    onClick: (handler) => { clickHandlers.push(handler); },
    setClickable: (object, on) => { if (on) extraClickables.add(object); else extraClickables.delete(object); },
    say: (actor, text, ms, maxChars) => { labels.sayForActor(actor, text, ms, maxChars); },
    duckMusic: (on) => { callbacks.onMusicDuck?.(on); },
  };

  const timeTraveler = new TimeTraveler({
    random,
    say: (actor, line) => { updateLabels(actor); labels.say(actor.id, line, 4200); },
    freeSpot: (target, actor) => loco.freeSpot(target, actor, 1.5),
    route: (actor, target, onArrive) => loco.route(actor, target, { speed: "walk", onArrive }),
  });

  function landmark(name: string): Vec2 | null {
    if (landmarkCache.has(name)) return landmarkCache.get(name) ?? null;
    const point = navigation?.landmarks.get(name);
    const snapped = point && nav ? nav.nearestWalkable(point.x, point.z, 0.4, 10, true) : null;
    landmarkCache.set(name, snapped);
    return snapped;
  }

  function rimEntry(radius: number, awayFrom?: Vec2): Vec2 | null {
    const cells = nav.cellsFor(radius);
    const rim = rimCache.filter((point) => nav.isWalkable(point.x, point.z, radius) && nav.inRegion(point.x, point.z, radius));
    const pool = rim.length ? rim : [...cells].map((index) => nav.cellCenter(index));
    if (!pool.length) return null;
    if (!awayFrom) return pool[Math.floor(random() * pool.length)];
    const sorted = [...pool].sort((a, b) =>
      Math.hypot(b.x - awayFrom.x, b.z - awayFrom.z) - Math.hypot(a.x - awayFrom.x, a.z - awayFrom.z));
    return sorted[Math.floor(random() * Math.max(1, Math.min(sorted.length, 24)))];
  }

  function rimExit(from: Vec2, radius: number): Vec2 | null {
    const rim = rimCache.filter((point) => nav.isWalkable(point.x, point.z, radius) && nav.inRegion(point.x, point.z, radius));
    let best: Vec2 | null = null;
    let bestDistance = Infinity;
    rim.forEach((point) => {
      const distance = Math.hypot(point.x - from.x, point.z - from.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = point;
      }
    });
    return best;
  }

  function fallbackFigure(agent: Agent, species: Species) {
    const group = new THREE.Group();
    const color = Number.parseInt(agent.color.replace("#", ""), 16) || 0xd4ad62;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(species.radius * 0.7, species.radius, species.height * 0.45, 6), mat(color));
    body.position.y = species.height * 0.3;
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(species.radius * 0.7, 1), mat(0xd6b28c));
    head.position.y = species.height * 0.72;
    head.castShadow = true;
    group.add(body, head);
    return group;
  }

  function pickSpawn(actor: Actor, options: SpawnOptions): Vec2 {
    const radius = actor.species.radius;
    if (options.airborne) return options.position ?? center;
    if (options.position) return nav.nearestWalkable(options.position.x, options.position.z, radius + 0.08, 8, true) ?? center;
    if (actor.kind === "agent") {
      const hall = landmark("house-two-story") ?? center;
      return loco.freeSpot(hall, actor, 4) ?? hall;
    }
    const maxRadius = Math.max(8, ...rimCache.map((point) => Math.hypot(point.x - center.x, point.z - center.z)));
    const filter = habitatFor(ctx, actor, maxRadius);
    let best: Vec2 | null = null;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const cell = nav.randomCell(random, radius + 0.1, filter, 20);
      if (!cell) continue;
      let nearest = 8;
      actors.forEach((other) => {
        if (other.airborne) return;
        nearest = Math.min(nearest, Math.hypot(other.object.position.x - cell.x, other.object.position.z - cell.z) - other.species.radius);
      });
      const score = nearest + random() * 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = cell;
      }
    }
    return best ?? nav.randomCell(random, radius + 0.1) ?? center;
  }

  const modelPaths = new WeakMap<Actor, string>();
  const reskinners = new WeakMap<Actor, (path: string) => void>();
  const onUnitOverrides = () => reskinActors();
  window.addEventListener(UNIT_OVERRIDES_EVENT, onUnitOverrides);

  function spawnActor(agent: Agent, options: SpawnOptions = {}): Actor {
    const species = speciesFor({ ...agent, apprentice: options.apprentice, soldier: options.soldier });
    const object = new THREE.Group();
    const tilt = new THREE.Group();
    object.add(tilt);
    const fallback = fallbackFigure(agent, species);
    tilt.add(fallback);
    const isAgent = agent.kind === "agent";
    const actor: Actor = {
      ...agent,
      object, tilt, body: null, rig: null, visual: null, species, modelScale: 1, loaded: false, disposed: false,
      path: [], pathIndex: 0, goal: null, moving: false, speed: 0, targetSpeed: species.walk,
      yaw: random() * Math.PI * 2, y: 0, faceTarget: null, stuck: 0, probeAt: 0, probe: { x: 0, z: 0 }, sidestepAt: 0,
      nextDecisionAt: simTime + 0.5 + random() * 3,
      mode: options.mode ?? "roaming",
      randomState: (seedFor(agent.id) ^ sceneSeed) >>> 0 || 1,
      phase: random() * Math.PI * 2,
      bornAt: simTime,
      wildlife: options.wildlife,
      worldActor: Boolean(options.wildlife),
      permanent: options.permanent,
      lifetimeEndsAt: options.lifetime ? simTime + options.lifetime : undefined,
      apprentice: options.apprentice,
      parentActorId: options.parentActorId,
      soldier: options.soldier,
      fade: options.fadeIn ? 0 : 1,
      fadeTarget: 1,
      fadeRate: 1.4,
      airborne: Boolean(options.airborne),
      activitySince: simTime,
      atStation: false,
      agentBehavior: "",
    };
    object.userData.entityId = agent.id;
    const position = pickSpawn(actor, options);
    object.position.set(position.x, 0, position.z);
    actor.probe = { x: position.x, z: position.z };
    actor.y = options.airborne ? 0 : nav.groundAt(position.x, position.z, 0);
    object.position.y = actor.y;
    actor.object.rotation.y = actor.yaw;
    actor.home = options.wildlife === "bear" || options.wildlife === "fox" || options.wildlife === "wolf" ? undefined : primaryInterest(actor);
    if (isAgent) {
      actor.visual = new AgentVisual(object, species.height, Boolean(options.apprentice));
    }
    entityLayer.add(object);
    actors.set(actor.id, actor);
    if (options.fadeIn && !options.airborne && species.height > 0.6) {
      sparks.burst(new THREE.Vector3(position.x, actor.y + 0.2, position.z), 14, {
        velocity: new THREE.Vector3(0, 1.8, 0), spread: 1.8, life: 0.8, size: 0.14, color: 0xfff1c4, gravity: -0.5,
      });
    }

    const applyModel = (path: string) => {
      modelPaths.set(actor, path);
      void loadModel(path)
      .then((gltf) => {
        if (actor.disposed || disposed || modelPaths.get(actor) !== path) return;
        if (actor.body) {
          tilt.remove(actor.body);
          actor.rig?.dispose();
          actor.rig = null;
        }
        const prepared = prepareModel(gltf, species, species.height, random);
        const model = prepared.model;
        if (species.key === "dragon") {
          tilt.position.y = prepared.centerY;
          model.position.y -= prepared.centerY;
        }
        if (isAgent || options.soldier || options.fadeIn || species.key === "bear" || species.key === "dragon" || species.key === "boar" || species.key === "colossus" || species.key === "wolf") ownMaterials(model);
        if (fallback.parent) {
          tilt.remove(fallback);
          disposeObject(fallback);
        }
        tilt.add(model);
        actor.body = model;
        actor.rig = prepared.rig;
        actor.modelScale = prepared.scale;
        actor.loaded = true;
        if (actor.visual) actor.visual.attachOutline(model, prepared.scale);
        if (actor.fade < 1) setModelOpacity(model, actor.fade);
        applyBaseAnimation(actor);
      })
      .catch(() => {
        // The geometric stand-in remains if a model fails to load.
      });
    };
    reskinners.set(actor, applyModel);
    applyModel(assetForAgent(actor, random));
    return actor;
  }

  /** Re-skins agents and villagers whose resolved model changed in the unit settings. */
  function reskinActors() {
    actors.forEach((actor) => {
      if (actor.disposed || actor.kind === "pet") return;
      const path = assetForAgent(actor, random);
      if (modelPaths.get(actor) !== path) reskinners.get(actor)?.(path);
    });
  }

  function applyBaseAnimation(actor: Actor) {
    const rig = actor.rig;
    if (!rig) return;
    if (actor.airborne) {
      const name = actor.wildlife === "butterfly" ? "Fly fast" : actor.wildlife === "crow" ? "Fly" : actor.wildlife === "dragon" ? "Idle" : rig.has("Fly") ? "Fly" : "Run";
      rig.play(name);
    } else {
      rig.play("Idle");
      rig.locomote(actor.speed);
    }
  }

  function primaryInterest(actor: Actor): Vec2 | undefined {
    const identity = `${actor.role} ${actor.name}`.toLowerCase();
    if (/rabbit|hare|fox|stag|bear/.test(identity)) {
      const maxRadius = Math.max(8, ...rimCache.map((point) => Math.hypot(point.x - center.x, point.z - center.z)));
      return nav.randomCell(random, actor.species.radius, habitatFor(ctx, actor, maxRadius)) ?? undefined;
    }
    return landmark(interestFor(ctx, actor)) ?? center;
  }

  function finalizeRemoval(actor: Actor, respawnAfter?: number) {
    if (actor.disposed) return;
    actor.disposed = true;
    actor.visual?.dispose();
    actor.rig?.dispose();
    labels.remove(actor.id);
    entityLayer.remove(actor.object);
    actors.delete(actor.id);
    if (actor.wildlife) ecology?.noteRemoved(actor, respawnAfter);
  }

  function removeActor(actor: Actor, options: { fade?: number; respawnAfter?: number } = {}) {
    if (actor.disposed) return;
    loco.stop(actor);
    if (options.fade && options.fade > 0 && actor.loaded) {
      if (!actor.body) return finalizeRemoval(actor, options.respawnAfter);
      ownMaterials(actor.body);
      actor.fadeTarget = 0;
      actor.fadeRate = 1 / options.fade;
      actor.onFaded = () => finalizeRemoval(actor, options.respawnAfter);
      return;
    }
    finalizeRemoval(actor, options.respawnAfter);
  }

  function agentOf(actor: Actor): Agent {
    return {
      id: actor.id, name: actor.name, role: actor.role, state: "idle", sessionId: actor.sessionId, kind: actor.kind,
      color: actor.color, routine: actor.routine, villageId: actor.villageId, location: actor.location, branch: actor.branch,
    };
  }

  function knockDown(actor: Actor) {
    if (actor.mode === "dying" || actor.disposed || actor.kind === "agent" || actor.immune) return;
    if (actor.soldier || actor.wildlife === "dog") return;
    loco.stop(actor);
    actor.mode = "dying";
    actor.dyingAt = simTime;
    actor.faceTarget = null;
    actor.rig?.dispose();
    if (actor.body) ownMaterials(actor.body);
    const respawnAfter = 10 + random() * 12;
    actor.onFaded = () => {
      if (!actor.worldActor) {
        civilianRespawns.set(actor.id, { at: simTime + respawnAfter, agent: agentOf(actor) });
      }
      finalizeRemoval(actor, actor.worldActor ? respawnAfter : undefined);
    };
    sparks.burst(actor.object.position.clone().setY(actor.object.position.y + 0.6), 6, { spread: 2.5, life: 0.4, size: 0.1, color: 0xffd8a0, gravity: 3 });
  }

  function destinationsFor(actor: Actor): Vec2[] {
    if (actor.kind === "agent") {
      const cell = agentRoamingDestination(nav, random, actor.object.position, actor.species.radius + 0.1);
      return cell ? [cell] : [];
    }
    if (actor.worldActor && actor.wildlife !== "santa") {
      const maxRadius = Math.max(8, ...rimCache.map((point) => Math.hypot(point.x - center.x, point.z - center.z)));
      const filter = habitatFor(ctx, actor, maxRadius);
      const cell = nav.randomCell(random, actor.species.radius + 0.1, filter, 30);
      return cell ? [cell] : [];
    }
    return (["blacksmith", "tavern", "chapel", "cottage-small", "market-stall", "well", "watchtower", "windmill", "gate", "house-two-story"] as const)
      .map((name) => landmark(name)).filter((point): point is Vec2 => point !== null);
  }

  function chooseDestination(actor: Actor) {
    actor.nextDecisionAt = simTime + 2 + random() * 3;
    let target: Vec2 | undefined;
    const roll = random();
    if (actor.kind !== "agent" && actor.home && roll < 0.24) {
      target = actor.home;
    } else if (actor.kind !== "agent" && roll < 0.5) {
      const company = [...actors.values()].filter((other) => other !== actor && other.kind !== "agent" && !other.airborne &&
        (!actor.worldActor || other.wildlife === actor.wildlife) && other.mode !== "dying");
      if (company.length) {
        const buddy = company[Math.floor(random() * company.length)];
        const angle = random() * Math.PI * 2;
        target = { x: buddy.object.position.x + Math.cos(angle) * 1.8, z: buddy.object.position.z + Math.sin(angle) * 1.8 };
      }
    }
    if (!target) {
      const options = destinationsFor(actor);
      target = options[Math.floor(random() * options.length)];
    }
    if (!target) return;
    const spot = loco.freeSpot(target, actor, 3.4);
    if (!spot) return;
    const lookAt = target;
    loco.route(actor, spot, {
      speed: "walk",
      onArrive: () => {
        actor.nextDecisionAt = simTime + 1.5 + random() * 4.5;
        if (actor.kind === "villager") actor.faceTarget = { x: lookAt.x, z: lookAt.z };
      },
    });
    actor.faceTarget = null;
  }

  function agentSlot(actor: Actor): Vec2 | null {
    const hall = landmark("house-two-story") ?? center;
    const radius = actor.species.radius + 0.1;
    return nav.bestCellNear(hall.x, hall.z, radius, 9, (cell) => {
      const distance = Math.hypot(cell.x - hall.x, cell.z - hall.z);
      if (distance < 2.5 || loco.occupied(cell, actor.species.radius, actor.id, 0.9)) return Infinity;
      return Math.abs(distance - 5) + random() * 1.5;
    });
  }

  function sendToStation(actor: Actor, activity: AgentActivity) {
    const name = STATIONS[activity];
    const station = name ? landmark(name) : null;
    if (!station) return;
    const spot = loco.freeSpot(station, actor, 3);
    if (spot) loco.route(actor, spot, { speed: "walk" });
  }

  function agentBrain(actor: Actor) {
    const activity = agentActivity(actor);
    if (activity !== actor.agentBehavior) {
      actor.agentBehavior = activity;
      actor.activitySince = simTime;
    }
    if (actor.mode === "leaving") return activity;
    const stable = simTime - actor.activitySince;
    const wantsStation = Boolean(STATIONS[activity]);
    if (activity === "sleeping") {
      actor.atStation = false;
      if (actor.moving) loco.stop(actor);
      actor.speed = 0;
      return activity;
    }
    if (actor.foreign) {
      if (actor.apprentice && actor.parentActorId && !actor.moving) {
        const parent = actors.get(actor.parentActorId);
        if (parent && Math.hypot(parent.object.position.x - actor.object.position.x, parent.object.position.z - actor.object.position.z) > 3.6) {
          const spot = loco.freeSpot({ x: parent.object.position.x - Math.sin(parent.yaw) * 1.6 + 1.1, z: parent.object.position.z - Math.cos(parent.yaw) * 1.6 }, actor, 2.5);
          if (spot) loco.route(actor, spot, { speed: "walk" });
        }
      }
      timeTraveler.update(actor, activity, simTime);
      return activity;
    }
    timeTraveler.forget(actor);
    if (actor.apprentice && actor.parentActorId) {
      const parent = actors.get(actor.parentActorId);
      if (parent && !actor.moving) {
        const distance = Math.hypot(parent.object.position.x - actor.object.position.x, parent.object.position.z - actor.object.position.z);
        if (distance > 3.6) {
          const spot = loco.freeSpot({ x: parent.object.position.x - Math.sin(parent.yaw) * 1.6 + 1.1, z: parent.object.position.z - Math.cos(parent.yaw) * 1.6 }, actor, 2.5);
          if (spot) loco.route(actor, spot, { speed: "walk" });
        }
      }
      return activity;
    }
    if (activity === "permission") return activity;
    if (!actor.moving) {
      if (wantsStation && stable > 6 && !actor.atStation) {
        actor.atStation = true;
        sendToStation(actor, activity);
      } else if (actor.atStation && !wantsStation && stable > 3) {
        actor.atStation = false;
        const slot = actor.slot ?? agentSlot(actor);
        if (slot) loco.route(actor, slot, { speed: "walk" });
      } else if (activity === "idle" && !actor.atStation && simTime >= actor.nextDecisionAt) {
        chooseDestination(actor);
      }
    }
    return activity;
  }

  function spawnPortal(position: THREE.Vector3, yaw: number, color: number) {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.07, 8, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.82, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    group.add(ring, disc);
    group.position.copy(position).setY(position.y + 1);
    group.rotation.y = yaw;
    effectLayer.add(group);
    let age = 0;
    effects.push({
      update: (delta) => {
        age += delta;
        const open = Math.min(1, age / 0.35);
        const close = age > 1.5 ? Math.max(0, 1 - (age - 1.5) / 0.35) : 1;
        group.scale.setScalar(open * close || 0.001);
        ring.rotation.z += delta * 2.4;
        if (Math.random() < delta * 30) {
          const angle = Math.random() * Math.PI * 2;
          const local = new THREE.Vector3(Math.cos(angle) * 0.85, Math.sin(angle) * 0.85, 0);
          sparks.emit({ position: group.localToWorld(local), velocity: new THREE.Vector3(0, 0.6, 0), life: 0.6, size: 0.13, color });
        }
        return age < 1.9;
      },
      dispose: () => {
        group.removeFromParent();
        disposeObject(group);
      },
    });
  }

  function attachTether(apprentice: Actor, parent: Actor) {
    const points = 28;
    const positions = new Float32Array(points * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({ color: 0xff9fd0, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    effectLayer.add(line);
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    const control = new THREE.Vector3();
    effects.push({
      update: () => {
        if (apprentice.disposed || parent.disposed) return false;
        start.set(parent.object.position.x, parent.object.position.y + 1.3, parent.object.position.z);
        end.set(apprentice.object.position.x, apprentice.object.position.y + 0.95, apprentice.object.position.z);
        control.copy(start).add(end).multiplyScalar(0.5);
        control.y += 0.5 + start.distanceTo(end) * 0.12 + Math.sin(simTime * 3) * 0.06;
        for (let index = 0; index < points; index += 1) {
          const t = index / (points - 1);
          const a = (1 - t) * (1 - t);
          const b = 2 * (1 - t) * t;
          const c = t * t;
          positions[index * 3] = a * start.x + b * control.x + c * end.x;
          positions[index * 3 + 1] = a * start.y + b * control.y + c * end.y;
          positions[index * 3 + 2] = a * start.z + b * control.z + c * end.z;
        }
        geometry.getAttribute("position").needsUpdate = true;
        material.opacity = 0.55 + 0.3 * Math.sin(simTime * 4) * apprentice.fade;
        const travel = (simTime * 0.9) % 1;
        const a = (1 - travel) * (1 - travel);
        const b = 2 * (1 - travel) * travel;
        const c = travel * travel;
        sparks.emit({
          position: new THREE.Vector3(a * start.x + b * control.x + c * end.x, a * start.y + b * control.y + c * end.y, a * start.z + b * control.z + c * end.z),
          life: 0.5, size: 0.12, color: 0xffc6e4,
        });
        return true;
      },
      dispose: () => {
        line.removeFromParent();
        geometry.dispose();
        material.dispose();
      },
    });
  }

  function beginDeparture(actor: Actor) {
    if (actor.mode === "leaving" || actor.mode === "dying" || actor.disposed) return;
    if (actor.kind === "agent" && actor.foreign) {
      actor.mode = "leaving";
      actor.atStation = false;
      actor.faceTarget = null;
      timeTraveler.forget(actor);
      loco.stop(actor);
      const yaw = Math.atan2(camera.position.x - actor.object.position.x, camera.position.z - actor.object.position.z);
      effects.push(timePortal(effectLayer, actor.object.position.clone(), yaw, actor.species.height, sparks, () => !actor.disposed && actor.mode !== "leaving"));
      removeActor(actor, { fade: 1.15 });
      return;
    }
    if (actor.apprentice) {
      sparks.burst(actor.object.position.clone().setY(actor.object.position.y + 1), 18, { spread: 2.4, life: 0.8, size: 0.13, color: 0xff9fd0 });
      removeActor(actor, { fade: 0.8 });
      actor.mode = "leaving";
      return;
    }
    if (actor.kind !== "agent") {
      removeActor(actor, { fade: 0.4 });
      return;
    }
    actor.mode = "leaving";
    actor.atStation = false;
    actor.leaveDeadline = simTime + 25;
    const hall = landmark("house-two-story") ?? center;
    const door = loco.freeSpot(hall, actor, 3) ?? hall;
    const finish = () => removeActor(actor, { fade: 0.9 });
    if (!loco.route(actor, door, { speed: "walk", onArrive: finish })) finish();
  }

  function cancelDeparture(actor: Actor) {
    if (actor.mode !== "leaving" || (actor.apprentice && !actor.foreign)) return;
    actor.mode = "roaming";
    actor.leaveDeadline = undefined;
    actor.fadeTarget = 1;
    actor.fadeRate = 3;
    actor.tilt.scale.set(1, 1, 1);
    actor.onFaded = undefined;
    loco.stop(actor);
  }

  function goToBed(actor: Actor) {
    sleepers.set(actor.id, agentOf(actor));
    actor.mode = "leaving";
    actor.faceTarget = null;
    actor.leaveDeadline = simTime + 60;
    const home = actor.home ?? center;
    const door = loco.freeSpot(home, actor, 3) ?? home;
    const finish = () => removeActor(actor, { fade: 0.6 });
    if (!loco.route(actor, door, { speed: "walk", onArrive: finish })) finish();
  }

  function sendVillagersToBed() {
    [...actors.values()].forEach((actor) => {
      if (actor.kind !== "villager" || actor.soldier || actor.resident || actor.ambient || actor.worldActor || actor.disposed || actor.mode === "dying" || actor.mode === "leaving") return;
      goToBed(actor);
    });
  }

  function wakeVillagers() {
    let index = 0;
    [...sleepers].forEach(([id, agent]) => {
      const walking = actors.get(id);
      if (walking && !walking.disposed) {
        if (walking.mode === "leaving") cancelDeparture(walking);
        sleepers.delete(id);
        return;
      }
      sleepers.delete(id);
      civilianRespawns.set(id, { at: simTime + 0.8 + index * 1.2, agent, fromHome: true });
      index += 1;
    });
  }

  /** Villagers stay indoors at night and whenever it rains. */
  const sheltered = () => dayNight.phase === "night" || (weather?.isRaining ?? false);

  function applyShelter() {
    if (sheltered()) sendVillagersToBed();
    else wakeVillagers();
  }

  function applyPhase(phase: Phase) {
    if (!ready) return;
    ecology.setPhase(phase);
    applyShelter();
    callbacks.onPhaseChange?.(phase);
  }

  function applyRain(raining: boolean) {
    if (!ready) return;
    ecology.setRain(raining);
    applyShelter();
    callbacks.onRainChange?.(raining);
  }

  function syncAgents(agents: Agent[], showTransientEffects = true) {
    const visible = agents.filter((agent) => visibleInVillage(agent, agents));
    const ids = new Set(visible.map((agent) => agent.id));
    actors.forEach((actor) => {
      if (actor.worldActor || actor.soldier || actor.resident || actor.ambient || ids.has(actor.id)) return;
      if (showTransientEffects) beginDeparture(actor);
      else removeActor(actor);
    });
    const parentFor = (agent: Agent) => agent.parentSessionId
      ? [...actors.values()].find((actor) => actor.kind === "agent" && actor.sessionId === agent.parentSessionId && !actor.disposed)
      : undefined;
    visible.forEach((agent) => {
      const casualty = civilianRespawns.get(agent.id);
      if (casualty && simTime < casualty.at) return;
      if (casualty) civilianRespawns.delete(agent.id);
      const existing = actors.get(agent.id);
      if (existing && !existing.disposed) {
        if (existing.mode === "leaving" && !sleepers.has(existing.id)) cancelDeparture(existing);
        const previousCost = existing.reportedCostUsd ?? existing.estimatedCostUsd ?? 0;
        const previousOutcome = existing.lastOutcomeAt;
        const target = existing as unknown as Record<string, unknown>;
        AGENT_FIELDS.forEach((field) => { target[field] = agent[field]; });
        existing.waitingForSubagents = waitingForSubagents(agent, agents);
        const path = assetForAgent(existing, random);
        if (modelPaths.get(existing) !== path) reskinners.get(existing)?.(path);
        if (existing.kind === "agent") {
          const nextCost = agent.reportedCostUsd ?? agent.estimatedCostUsd ?? 0;
          if (showTransientEffects && nextCost - previousCost > 0.00005 && previousCost >= 0) {
            labels.popup(existing.id, `+${formatCost(nextCost - previousCost)}`, "cost");
          }
          if (agent.lastOutcomeAt && agent.lastOutcomeAt !== previousOutcome) {
            const position = { x: existing.object.position.x, z: existing.object.position.z };
            const failed = agent.lastOutcome === "failure";
            if (failed) cinematic.follow(existing.id, 7, PRIORITY.significant, CLOSE_UP);
            outcomeListeners.forEach((listener) => listener(failed ? "failure" : "success", position, agent));
            if (showTransientEffects) {
              const at = existing.object.position.clone().setY(existing.object.position.y + 1.2);
              if (failed) {
                smoke.burst(at, 8, { velocity: new THREE.Vector3(0, 1, 0), spread: 1.2, life: 1, size: 0.5, grow: 1.5, color: 0x3d3a38 });
                labels.popup(existing.id, "failed", "bad");
              } else {
                sparks.burst(at, 12, { velocity: new THREE.Vector3(0, 1.8, 0), spread: 2, life: 0.7, size: 0.12, color: 0xa6f0a0, gravity: 2 });
              }
            }
          }
        }
        return;
      }
      if (agent.kind === "villager" && sheltered()) {
        sleepers.set(agent.id, agent);
        return;
      }
      const parent = parentFor(agent);
      if (agent.kind === "agent" && parent) {
        const forward = new THREE.Vector3(Math.sin(parent.yaw), 0, Math.cos(parent.yaw));
        const spawnAt = nav.nearestWalkable(parent.object.position.x + forward.x * 1.8, parent.object.position.z + forward.z * 1.8, 0.3, 4, true);
        if (spawnAt) {
          if (showTransientEffects) spawnPortal(new THREE.Vector3(spawnAt.x, nav.groundAt(spawnAt.x, spawnAt.z, 0), spawnAt.z), parent.yaw + Math.PI, 0xff9fd0);
          const apprentice = spawnActor(agent, { apprentice: true, parentActorId: parent.id, position: spawnAt, fadeIn: showTransientEffects });
          if (showTransientEffects) apprentice.fade = 0;
          attachTether(apprentice, parent);
          return;
        }
      }
      const created = spawnActor(agent, { fadeIn: showTransientEffects && agent.kind === "agent" });
      created.waitingForSubagents = waitingForSubagents(agent, agents);
      if (created.kind === "agent") {
        const slot = agentSlot(created);
        created.slot = slot ?? undefined;
        if (slot) loco.route(created, slot, { speed: "walk" });
      }
    });
    cinematic.setAttention([...actors.values()]
      .filter((actor) => actor.kind === "agent" && !actor.disposed && actor.state === "attention")
      .map((actor) => actor.id));
  }

  function updateLabels(actor: Actor) {
    const selected = currentSelected === actor.id;
    let spec: LabelSpec | null = null;
    if (actor.kind === "agent") {
      const activity = agentActivity(actor);
      spec = {
        kind: actor.apprentice ? "apprentice" : "agent",
        title: actor.name,
        subtitle: `${actor.harness && actor.harness !== "opencode" ? `[${HARNESS_BADGES[actor.harness]}] ` : ""}${actor.apprentice ? "Apprentice" : actor.role}${actor.realmName ? ` · ${actor.realmName}` : ""}`,
        session: actor.sessionTitle,
        chip: ACTIVITY_LABEL[activity],
        chipTone: TONE[activity],
        selected,
      };
    } else if (actor.wildlife === "bear" || actor.wildlife === "dragon" || actor.wildlife === "wolf" || actor.wildlife === "boar" || actor.wildlife === "colossus") {
      spec = {
        kind: "threat", title: actor.name, subtitle: actor.role, chip: actor.hp !== undefined && actor.hp < (actor.maxHp ?? 1) * 0.7 ? "Wounded" : "Rampaging",
        chipTone: "danger", health: actor.hp !== undefined && actor.maxHp ? actor.hp / actor.maxHp : undefined,
      };
    } else if (actor.wildlife === "santa") {
      spec = { kind: "villager", title: actor.name, subtitle: "Ho ho ho!" };
    } else if (actor.wildlife === "dog") {
      spec = { kind: "villager", title: actor.name, subtitle: actor.sleeping ? "Sleeping" : actor.alerted ? "On guard" : actor.role };
    } else if (actor.resident && actor.kind === "villager") {
      spec = { kind: "villager", title: actor.name, subtitle: actor.role };
    } else if (actor.kind === "villager" && !actor.soldier) {
      spec = { kind: "villager", title: actor.name, subtitle: actor.role, selected };
    }
    if (!spec) return;
    labels.set(actor.id, spec);
  }

  function updateActor(actor: Actor, delta: number) {
    if (actor.disposed) return;
    if (actor.fade !== actor.fadeTarget) {
      actor.fade = actor.fade < actor.fadeTarget ? Math.min(actor.fadeTarget, actor.fade + delta * actor.fadeRate) : Math.max(actor.fadeTarget, actor.fade - delta * actor.fadeRate);
      if (actor.foreign && actor.mode === "leaving" && actor.fadeTarget === 0) {
        const squeeze = 0.18 + 0.82 * actor.fade;
        actor.tilt.scale.set(squeeze, 0.55 + 0.45 * actor.fade, squeeze);
      }
      if (actor.body) setModelOpacity(actor.body, actor.fade);
      if (actor.fade === actor.fadeTarget && actor.fadeTarget === 0) {
        const done = actor.onFaded;
        actor.onFaded = undefined;
        done?.();
        return;
      }
      if (actor.fade === 1 && actor.body) setModelOpacity(actor.body, 1);
    }

    if (actor.mode === "dying") {
      const t = simTime - (actor.dyingAt ?? simTime);
      actor.tilt.rotation.x = -Math.min(1, t / 0.35) * 1.45;
      if (t > 0.7 && actor.fadeTarget !== 0) {
        actor.fadeTarget = 0;
        actor.fadeRate = 1.1;
      }
      actor.y += (nav.groundAt(actor.object.position.x, actor.object.position.z, actor.y) - actor.y) * Math.min(1, delta * 10);
      actor.object.position.y = actor.y + 0.05;
      return;
    }

    if (actor.hitFlash !== undefined && actor.body) {
      actor.hitFlash = Math.max(0, actor.hitFlash - delta);
      const flash = actor.hitFlash / 0.2;
      actor.body.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material) => {
          const standard = material as THREE.MeshStandardMaterial;
          if (standard.emissive) standard.emissive.setRGB(flash * 0.9, flash * 0.35, flash * 0.25);
        });
      });
    }

    if (actor.airborne) {
      if (actor.dragon) dragonController.pose(actor, delta);
      return;
    }
    if (actor.dragon) dragonController.pose(actor, delta);

    if (actor.leaveDeadline && simTime > actor.leaveDeadline) {
      actor.leaveDeadline = undefined;
      removeActor(actor, { fade: 0.5 });
    }
    loco.step(actor, delta, simTime);
    if (actor.disposed) return;
    if (actor.rig) actor.rig.locomote(actor.speed);
    const hop = HOPS[actor.species.key];
    if (hop) {
      actor.tilt.position.y = actor.speed > hop.from ? Math.abs(Math.sin(simTime * hop.rate + actor.phase)) * hop.height * Math.min(1, actor.speed / hop.full) : 0;
    }
    if (actor.species.key === "duck") {
      actor.tilt.rotation.z = actor.speed > 0.1 ? Math.sin(simTime * 9 + actor.phase) * 0.14 : 0;
    }

    if (actor.wildlife === "dog" && !actor.sleeping) {
      const since = simTime - (actor.barkedAt ?? -9);
      actor.tilt.position.y = since < 0.28 ? Math.sin((since / 0.28) * Math.PI) * 0.14 : 0;
    }

    if (actor.visit && actor.visit.stage !== "leave") {
      const playing = actor.visit.stage === "play";
      actor.tilt.position.y = playing ? Math.abs(Math.sin(simTime * 8 + actor.phase)) * 0.24 : 0;
      if (playing && Math.random() < delta * 16) {
        sparks.emit({
          position: new THREE.Vector3(actor.object.position.x + (Math.random() - 0.5) * 0.5, actor.object.position.y + 0.08, actor.object.position.z + (Math.random() - 0.5) * 0.5),
          velocity: new THREE.Vector3(0, 2.4, 0), spread: 1.5, life: 0.5, size: 0.09, color: 0xcfe6f7, gravity: 8,
        });
      }
    }

    let activity: AgentActivity = "idle";
    if (actor.greet) {
      const greeting = updateGreeting(actor, simTime);
      if (greeting.landed) celebrationBurst(actor, 10);
    }
    if (actor.kind === "agent") activity = actor.greet ? agentActivity(actor) : agentBrain(actor);
    else if (!actor.soldier && !actor.moving && simTime >= actor.nextDecisionAt && simTime >= (actor.digestUntil ?? 0) &&
      (actor.worldActor ? actor.mode === "roaming" : actor.mode === "roaming")) {
      chooseDestination(actor);
    }
    if (actor.visual) {
      actor.visual.update({
        delta, time: simTime, activity, selected: currentSelected === actor.id, fade: actor.fade, rig: actor.rig,
        moving: actor.moving || actor.speed > 0.35, sparks, smoke, apprentice: Boolean(actor.apprentice),
      });
    }
    if (actor.greet) applyGreetingPose(actor, simTime);
    actor.extraPose?.(simTime);
  }

  function simulate(delta: number) {
    loco.time = simTime;
    const changed = dayNight.advance(delta);
    if (changed) applyPhase(changed);
    const rainChanged = weather?.update(delta, simTime, controls.target);
    if (rainChanged !== null && rainChanged !== undefined) applyRain(rainChanged);
    decor?.update(delta);
    updaters.forEach((updater) => updater.update(delta, simTime));
    willow.rotation.z = Math.sin(simTime * 0.55) * 0.012;
    sleigh?.update(delta);
    chimney?.update(delta, dayNight.daylight);
    gifts?.update(delta);
    actors.forEach((actor) => actor.rig?.update(delta));
    loco.index();
    ecology.update(delta, simTime);
    combat.update(delta, simTime);
    [...actors.values()].forEach((actor) => updateActor(actor, delta));
    loco.separate(delta);
    for (let index = effects.length - 1; index >= 0; index -= 1) {
      if (!effects[index].update(delta)) {
        effects[index].dispose();
        effects.splice(index, 1);
      }
    }
    [...civilianRespawns].forEach(([id, respawn]) => {
      if (simTime < respawn.at) return;
      civilianRespawns.delete(id);
      if (actors.has(id)) return;
      const entrance = respawn.fromHome ? landmark(interestFor(ctx, respawn.agent)) ?? rimEntry(0.32) : rimEntry(0.32);
      const actor = spawnActor(respawn.agent, { position: entrance ?? undefined, fadeIn: true });
      const home = actor.home ?? center;
      const spot = loco.freeSpot(home, actor, 4);
      if (spot) loco.route(actor, spot, { speed: "walk" });
    });
  }

  function syncLabels() {
    const refresh = labelTick++ % 6 === 0;
    actors.forEach((actor) => {
      if (actor.disposed || actor.id === firstPersonId) return;
      if (refresh) updateLabels(actor);
      const lift = actor.kind === "agent" ? actor.species.height + 1.05 : actor.wildlife === "dragon" ? actor.species.height + 1.2 : actor.species.height + 0.35;
      labels.position(actor.id, new THREE.Vector3(actor.object.position.x, actor.object.position.y + lift + (actor.labelLift ?? 0), actor.object.position.z));
    });
  }

  const CLICK_SLOP = 6;
  let pressed: { x: number; y: number; at: number } | null = null;

  const entityAt = (event: PointerEvent): string | null => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const roots = [...entityLayer.children, questBoard, willow, ...extraClickables]
      .filter((object) => !firstPersonId || object.userData.entityId !== firstPersonId);
    const hit = raycaster.intersectObjects(roots, true).find((item) => {
      let target: THREE.Object3D | null = item.object;
      while (target && !target.userData.entityId) target = target.parent;
      return Boolean(target);
    });
    let target: THREE.Object3D | null = hit?.object ?? null;
    while (target && !target.userData.entityId) target = target.parent;
    return target ? String(target.userData.entityId) : null;
  };

  function celebrationBurst(actor: Actor, count: number) {
    const at = actor.object.position.clone().setY(actor.object.position.y + 1);
    [0xff5a5a, 0x5aff9a, 0xffd54a].forEach((color) => {
      sparks.burst(at, count, { velocity: new THREE.Vector3(0, 2.2, 0), spread: 3.2, life: 0.9, size: 0.14, color, gravity: 2.4 });
    });
  }

  /** Clicking a villager or agent: they pause, turn to the camera, wave and say something. */
  function greet(actor: Actor) {
    if (!canGreet(actor)) return;
    beginGreeting(actor, "wave", simTime, camera.position, loco);
    updateLabels(actor);
    const line = actor.kind === "agent" && actor.foreign ? timeTraveler.line(actor) : callbacks.getChatter?.(actor, "chat");
    if (line) labels.say(actor.id, line);
  }

  /** Turns the cinematic camera to the creature behind a significant village event. */
  function spotlightEvent(kind: SceneEventKind) {
    if (!cinematic.active) return;
    if (kind === "dragon-slain") {
      const dragon = [...actors.values()].find((actor) => actor.wildlife === "dragon" && !actor.disposed);
      if (dragon) cinematic.follow(dragon.id, 9, PRIORITY.significant, { radius: [16, 20], height: [8, 11] });
    } else if (kind === "frog-prince") cinematic.follow(PRINCE_ID, 10, PRIORITY.significant, CLOSE_UP);
  }

  /** Clicking Santa: a twirl, a hearty laugh and a shower of gifts. */
  function celebrateSanta(actor: Actor) {
    if (!canGreet(actor) || simTime - lastSantaCelebration < 5) return;
    lastSantaCelebration = simTime;
    emitSceneEvent("santa");
    beginGreeting(actor, "santa", simTime, camera.position, loco);
    updateLabels(actor);
    const line = callbacks.getChatter?.(actor, "santa") ?? "Ho ho ho! Merry Christmas!";
    labels.say(actor.id, line, 4600);
    callbacks.onSound?.("hohoho", 1);
    celebrationBurst(actor, 16);
    void gifts?.drop({ x: actor.object.position.x, z: actor.object.position.z }, 26);
  }

  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const groundHit = new THREE.Vector3();

  function handleClick(event: PointerEvent) {
    const id = entityAt(event);
    const ground = raycaster.ray.intersectPlane(groundPlane, groundHit) ? { x: groundHit.x, z: groundHit.z } : null;
    const clicked = id && id !== "quest-board" && id !== "git-willow" ? actors.get(id) ?? null : null;
    if (clickHandlers.some((handler) => handler({ actor: clicked, ground, entityId: id }))) return;
    if (id?.startsWith("grave:")) return;
    if (!id) return;
    if (id === "quest-board" || id === "git-willow") {
      callbacks.onSelect(id);
      return;
    }
    const actor = actors.get(id);
    if (actor?.wildlife && actor.wildlife !== "santa") return;
    if (actor?.wildlife === "santa") {
      celebrateSanta(actor);
      return;
    }
    if (actor && !actor.soldier && (actor.kind === "villager" || actor.kind === "agent")) greet(actor);
    callbacks.onSelect(id);
  }

  const onPointerDown = (event: PointerEvent) => {
    centerTween = null;
    pressed = { x: event.clientX, y: event.clientY, at: performance.now() };
    if (firstPersonActive) firstPersonDrag = { x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!firstPersonActive || !firstPersonDrag) return;
    if (event.pointerType === "mouse" && event.buttons === 0) return;
    const dx = event.clientX - firstPersonDrag.x;
    const dy = event.clientY - firstPersonDrag.y;
    firstPersonDrag = { x: event.clientX, y: event.clientY };
    firstPersonYawOffset -= dx * 0.0045;
    firstPersonPitch = clampFirstPersonPitch(firstPersonPitch - dy * 0.0035);
  };
  const onPointerUp = (event: PointerEvent) => {
    firstPersonDrag = null;
    const start = pressed;
    pressed = null;
    if (!start || event.button !== 0) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP || performance.now() - start.at > 600) return;
    handleClick(event);
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  controls.addEventListener("start", () => { centerTween = null; });

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  function buildWorld(kit: GLTF | null) {
    let source: NavSource;
    if (kit) {
      const root = kit.scene;
      root.updateMatrixWorld(true);
      const bounds3 = new THREE.Box3().setFromObject(root);
      const size = bounds3.getSize(new THREE.Vector3());
      const middle = bounds3.getCenter(new THREE.Vector3());
      const scale = 40 / Math.max(size.x, size.z);
      const normalized = new THREE.Group();
      normalized.scale.setScalar(scale);
      normalized.position.set(-middle.x * scale, -bounds3.min.y * scale, -middle.z * scale);
      normalized.add(root);
      scene.add(normalized);
      normalized.updateMatrixWorld(true);
      villageRoot = normalized;
      normalized.traverse((object) => {
        if (object.name.toLowerCase() === "sails") windmillRotors.push(object);
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => atmosphere.patchSnow(material));
        }
      });
      navigation = new VillageNavigation(normalized, kit.parser.json);
      source = extractNavSource(normalized);
      fallbackWorld.visible = false;
    } else {
      source = fallbackNavSource();
    }

    sourceCounts = { ground: source.ground.length / 9, paths: source.paths.length / 9, obstacles: source.obstacles.length / 9, water: source.water.length / 9 };
    // Buildings are raised on new land, so find where the map can grow and make the grid big enough to hold it.
    const plan = villageRoot ? planExpansion(villageRoot, NavGrid.build(source), buildingCount()) : NO_EXPANSION;
    mapWater = source.water;
    mapPlots = plan.plots.map((plot) => ({ label: `plot ${plot.index + 1}`, point: plot.anchor }));
    const buildNav = () => NavGrid.build(source, plan.reserve ? { reserve: plan.reserve } : {});
    nav = buildNav();
    const well = navigation?.landmarks.get("well") ?? new THREE.Vector3(4, 0, 1);
    const hallPoint = navigation?.landmarks.get("house-two-story") ?? new THREE.Vector3(-4, 0, -8);
    const toHall = new THREE.Vector3(hallPoint.x - well.x, 0, hallPoint.z - well.z).normalize();
    const wanted = { x: well.x + toHall.x * 2.6, z: well.z + toHall.z * 2.6 };
    const boardSpot = nav.nearestWalkable(wanted.x, wanted.z, 1.1, 8, true) ?? { x: wanted.x, z: wanted.z };
    const boardGround = nav.groundAt(boardSpot.x, boardSpot.z, 0);
    questBoard.position.set(boardSpot.x, boardGround, boardSpot.z);
    questBoard.rotation.y = Math.atan2(camera.position.x - boardSpot.x, camera.position.z - boardSpot.z);
    questBoard.visible = true;
    source = { ...source, obstacles: concat(source.obstacles, boxTriangles(boardSpot.x, boardSpot.z, 1.0, 0.8, boardGround, boardGround + 2)) };
    nav = buildNav();
    const sideways = new THREE.Vector3(-toHall.z, 0, toHall.x);
    const willowWanted = { x: boardSpot.x + sideways.x * 3.4, z: boardSpot.z + sideways.z * 3.4 };
    const willowSpot = nav.nearestWalkable(willowWanted.x, willowWanted.z, 1.2, 8, true)
      ?? nav.nearestWalkable(boardSpot.x - sideways.x * 3.4, boardSpot.z - sideways.z * 3.4, 1.2, 8, true);
    if (willowSpot) {
      const willowGround = nav.groundAt(willowSpot.x, willowSpot.z, 0);
      willow.position.set(willowSpot.x, willowGround, willowSpot.z);
      willow.rotation.y = random() * Math.PI * 2;
      willow.visible = true;
      source = { ...source, obstacles: concat(source.obstacles, boxTriangles(willowSpot.x, willowSpot.z, 0.7, 0.7, willowGround, willowGround + 3)) };
      nav = buildNav();
    }

    bounds = { minX: nav.minX + 1, maxX: nav.maxX - 1, minZ: nav.minZ + 1, maxZ: nav.maxZ - 1 };
    rimCache = nav.rimCells(0.4);
    center = nav.nearestWalkable(0, 0, 0.9, 14, true) ?? { x: 0, z: 0 };
    const target = new THREE.Vector3(center.x, 0.6, center.z);
    controls.target.copy(target);

    ctx.nav = nav;
    loco = new Locomotion(nav, actors, random);
    ctx.loco = loco;
    dragonController = new DragonController(ctx, (victim, dragon) => combat.scorch(victim, dragon));
    combat = new Combat(ctx);
    ecology = new Ecology(ctx, combat, dragonController, (active, kind) => callbacks.onThreatChange(active, kind));
    weather = new Weather({
      scene, nav, sparks, center, random, load: loadModel,
      onThunder: (distance) => callbacks.onSound?.("thunder", THREE.MathUtils.clamp(1 - distance / 90, 0.35, 0.9)),
    });
    weather.setMode(weatherMode, simTime);
    weather.setLiveConditions(liveWeatherConditions);
    weatherStation = new WeatherStation(ctx, loadModel, () => callbacks.onWeatherStationClick?.());
    weatherStation.setEnabled(weatherMode === "live");
    ctx.addUpdater(weatherStation);
    sleigh = new SleighFlight({
      scene, load: loadModel, random, center: () => center, bounds: () => bounds,
      worldHeight: (x, z) => nav.groundAt(x, z, 0), sparks, sound: (cue) => callbacks.onSound?.(cue, 1),
    });
    if (villageRoot) {
      decor = new ChristmasDecor({ scene, root: villageRoot, nav, center, landmark, load: loadModel, random });
      const hall = villageRoot.getObjectByName("house-two-story")?.getObjectByName("house-shell");
      if (hall) chimney = new Chimney({ hall, smoke, sparks, prepare: (material) => atmosphere.patchSnow(material) });
    }
    gifts = new GiftShower({ scene, load: loadModel, groundAt: (x, z) => nav.groundAt(x, z, 0), random, sparks });
    gifts.preload();
    if (villageRoot) {
      const trees: THREE.Object3D[] = [];
      villageRoot.traverse((object) => {
        if (object.name.startsWith("tree-oak")) trees.push(object);
      });
      scorch = new Scorch(ctx, scene, trees, () => loadModel(SCORCHED_TREE_MODEL));
      ctx.addUpdater(scorch);
    }
    ctx.addUpdater(new ChapelBell(ctx, (at) => ecology.scatterBirds(at)));
    // EXTRAS: modules register themselves here with ctx.addUpdater / ctx.onClick / ctx.onOutcome.
    ctx.addUpdater(new Interactions(ctx));
    ctx.addUpdater(new Bard(ctx, {
      getRealmId: callbacks.getRealmId, getBallad: callbacks.getBallad,
      onBalladPerformed: callbacks.onBalladPerformed, onBardClick: callbacks.onBardClick,
    }));
    ctx.addUpdater(new Social(ctx));
    ctx.addUpdater(new Graveyard(ctx, loadModel, (record) => callbacks.onGraveClick?.(record)));
    ctx.addUpdater(new Rainbow(ctx));
    ctx.addUpdater(new Campfire(ctx));
    priest = new Priest(ctx);
    pendingWorkNews.splice(0).forEach((line) => priest!.announce(line));
    ctx.addUpdater(priest);
    terrain = new TerrainExpansion(nav, plan, () => { rimCache = nav.rimCells(0.4); });
    progression = new Progression(ctx, { root: villageRoot, terrain });
    ctx.addUpdater(progression);
    progression.setLevel(pendingLevel);
    trophyHall = new TrophyHall(ctx, () => callbacks.onSelect("trophy-hall"));
    ctx.addUpdater(trophyHall);
    trophyHall.setTrophies(pendingTrophies);
    lyre = new Lyre(ctx, loadModel, () => callbacks.onLyreClick?.(), trophyHall.position);
    lyre.setPlaying(Boolean(musicState?.playing));
    ctx.addUpdater(lyre);
    const lyreSpot = lyre.position;
    priestess = new Priestess(ctx, () => lyreSpot, () => callbacks.onPriestessClick?.(), () => landmark("chapel"));
    priestess.setMusic(musicState);
    ctx.addUpdater(priestess);
    ctx.addUpdater(new FrogPrince(ctx));
    starGirl = new StarGirl(ctx, () => callbacks.onStarGirlClick?.(), () => cinematic.follow(STAR_GIRL_ID, 9, PRIORITY.announcement, CLOSE_UP));
    starGirl.setDashboard(prDashboard);
    ctx.addUpdater(starGirl);
    herald = new Herald(ctx, () => callbacks.onHeraldClick?.(), () => cinematic.follow(HERALD_ID, 9, PRIORITY.announcement, CLOSE_UP));
    pendingHeraldNews.splice(0).forEach((line) => herald!.announce(line));
    ctx.addUpdater(herald);
    timekeeper = new Timekeeper(ctx, () => callbacks.onTimekeeperClick?.(), (text) => callbacks.onTimekeeperSay?.(text) ?? false);
    ctx.addUpdater(timekeeper);
    atmosphere.addLanterns(["tavern", "gate", "well", "blacksmith"].map((name) => landmark(name)).filter((point): point is Vec2 => point !== null)
      .map((point) => ({ x: point.x, y: nav.groundAt(point.x, point.z, 0), z: point.z })));
    ready = true;
    ecology.start();
    if (christmasOn) {
      decor?.setEnabled(true);
      ecology.setSnowy(true);
    }
    applyPhase(dayNight.phase);
    if (pendingAgents) syncAgents(pendingAgents);
    callbacks.onReady?.();
  }

  void loadModel(VILLAGE_KIT, (fraction) => callbacks.onProgress?.(fraction * 0.95))
    .then((gltf) => {
      if (disposed) return;
      callbacks.onProgress?.(0.97);
      buildWorld(gltf);
      callbacks.onProgress?.(1);
    })
    .catch(() => {
      if (disposed) return;
      buildWorld(null);
      callbacks.onProgress?.(1);
    });

  const followTarget = new THREE.Vector3();
  const followBefore = new THREE.Vector3();
  const firstPersonLook = new THREE.Vector3();

  const startCenterView = (fromPosition = camera.position.clone().sub(shakeOffset)) => {
    const toTarget = new THREE.Vector3(center.x, 0.6, center.z);
    centerTween = {
      startedAt: performance.now(),
      fromTarget: controls.target.clone(),
      toTarget,
      fromPosition: fromPosition.clone(),
      toPosition: toTarget.clone().add(CENTER_OFFSET),
    };
  };

  const restoreFirstPersonActor = () => {
    if (!firstPersonId) return;
    const actor = actors.get(firstPersonId);
    if (actor && !actor.disposed) {
      actor.object.visible = true;
      updateLabels(actor);
    }
    firstPersonId = null;
  };

  const deactivateFirstPerson = (restoreView: boolean) => {
    const wasActive = firstPersonActive || firstPersonId !== null;
    restoreFirstPersonActor();
    firstPersonActive = false;
    firstPersonDrag = null;
    firstPersonYawOffset = 0;
    firstPersonPitch = 0;
    if (camera.fov !== BASE_CAMERA_FOV) {
      camera.fov = BASE_CAMERA_FOV;
      camera.updateProjectionMatrix();
    }
    if (restoreView && firstPersonReturn) {
      camera.position.copy(firstPersonReturn.position);
      controls.target.copy(firstPersonReturn.target);
      controls.enabled = !cinematic.active;
      if (!cinematic.active) controls.update();
    } else {
      controls.enabled = !cinematic.active;
    }
    firstPersonReturn = null;
    return wasActive;
  };

  const activateFirstPerson = (actor: Actor) => {
    if (!firstPersonActive) {
      firstPersonReturn = { position: camera.position.clone().sub(shakeOffset), target: controls.target.clone() };
    }
    if (firstPersonId !== actor.id) {
      restoreFirstPersonActor();
      firstPersonId = actor.id;
      actor.object.visible = false;
      firstPersonYawOffset = 0;
      firstPersonPitch = 0;
      firstPersonDrag = null;
      labels.remove(actor.id);
    }
    firstPersonActive = true;
    firstPersonLostId = null;
    centerTween = null;
    controls.enabled = false;
    if (camera.fov !== FIRST_PERSON_FOV) {
      camera.fov = FIRST_PERSON_FOV;
      camera.updateProjectionMatrix();
    }
  };

  const applyFirstPersonCamera = (actor: Actor) => {
    const pose = firstPersonPose(
      { x: actor.object.position.x, y: actor.object.position.y + actor.tilt.position.y, z: actor.object.position.z },
      actor.yaw,
      actor.species.height,
      firstPersonYawOffset,
      firstPersonPitch,
    );
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    firstPersonLook.set(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
    camera.lookAt(firstPersonLook);
  };

  const updateFirstPersonCamera = (): "active" | "lost" | "inactive" => {
    if (currentMode !== "firstPerson") {
      if (firstPersonActive || firstPersonId || firstPersonReturn) deactivateFirstPerson(true);
      firstPersonLostId = null;
      return "inactive";
    }
    if (!ready) return "inactive";
    const targetId = currentSelected;
    const actor = targetId ? actors.get(targetId) : undefined;
    if (actor && !actor.disposed && actor.fade > 0.02) {
      activateFirstPerson(actor);
      applyFirstPersonCamera(actor);
      return "active";
    }
    if (firstPersonActive || firstPersonId) {
      deactivateFirstPerson(false);
      firstPersonLostId = targetId;
      startCenterView(camera.position.clone());
      callbacks.onFirstPersonLost?.();
      return "lost";
    }
    if (targetId && firstPersonLostId !== targetId) {
      firstPersonLostId = targetId;
      startCenterView(camera.position.clone());
      callbacks.onFirstPersonLost?.();
      return "lost";
    }
    return "inactive";
  };

  const applyQuality = () => {
    const settings = quality.settings;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.pixelRatio));
    renderer.shadowMap.enabled = settings.shadows;
    if (sun.shadow.mapSize.x !== settings.shadowSize) {
      sun.shadow.mapSize.set(settings.shadowSize, settings.shadowSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    renderer.shadowMap.needsUpdate = true;
  };
  const resetTiming = () => { lastFrameTime = 0; sampleStarted = 0; sampleFrames = 0; measuredFps = 0; frameMs = 0; frameSamples.length = 0; };
  const animate = (now: number) => {
    if (disposed || document.hidden) { frame = 0; return; }
    frame = requestAnimationFrame(animate);
    if (!lastFrameTime) { lastFrameTime = now; sampleStarted = now; return; }
    const elapsed = now - lastFrameTime;
    const next = nextFrameTime(lastFrameTime, now, quality.fps);
    if (next === null) return;
    lastFrameTime = next;
    sampleFrames++;
    if (now - sampleStarted >= 5000) {
      measuredFps = sampleFrames * 1000 / (now - sampleStarted);
      if (quality.sample(measuredFps)) applyQuality();
      sampleStarted = now;
      sampleFrames = 0;
    }
    const frameStarted = performance.now();
    const raw = Math.min(elapsed / 1000, 0.05);
    const delta = raw * playbackSpeed;
    simTime += delta;
    camera.position.sub(shakeOffset);
    const firstPersonStatus = updateFirstPersonCamera();
    const firstPersonHandled = firstPersonStatus === "active" || firstPersonStatus === "lost";
    if (!firstPersonHandled) {
      if (cinematic.active) cinematic.update(raw);
      else controls.update();
      if (centerTween && !cinematic.active) {
        const t = Math.min(1, (performance.now() - centerTween.startedAt) / 800);
        const eased = t * t * (3 - 2 * t);
        controls.target.lerpVectors(centerTween.fromTarget, centerTween.toTarget, eased);
        camera.position.lerpVectors(centerTween.fromPosition, centerTween.toPosition, eased);
        if (t >= 1) centerTween = null;
      }
      if (currentMode === "follow" && currentSelected && !centerTween && !cinematic.active) {
        const targetActor = actors.get(currentSelected);
        if (targetActor) {
          followTarget.set(targetActor.object.position.x, targetActor.object.position.y + 0.9, targetActor.object.position.z);
          followBefore.copy(controls.target);
          controls.target.lerp(followTarget, 1 - Math.exp(-5 * raw));
          camera.position.add(followBefore.subVectors(controls.target, followBefore));
        }
      }
    }
    shakeAmount *= Math.exp(-4 * raw);
    shakeOffset.set((Math.random() - 0.5) * shakeAmount, (Math.random() - 0.5) * shakeAmount, (Math.random() - 0.5) * shakeAmount);
    if (shakeAmount < 0.002) shakeOffset.set(0, 0, 0);
    camera.position.add(shakeOffset);
    windmillRotors.forEach((rotor) => { rotor.rotation.z += delta * 0.48; });
    if (ready) simulate(delta);
    sparks.update(delta);
    flames.update(delta);
    smoke.update(delta);
    slashes.update(delta);
    atmosphere.rain = weather?.amount ?? 0;
    atmosphere.flash = weather?.flash ?? 0;
    atmosphere.weatherFog = weather?.fog ?? 0;
    atmosphere.weatherSnow = weather?.snowfall ?? 0;
    atmosphere.cloudCover = weather?.cloudCover ?? 0;
    atmosphere.update(raw, dayNight.daylight, dayNight.progress, dayNight.phase, camera, controls.target);
    if (ready) syncLabels();
    labels.update(camera, canvas.clientWidth, canvas.clientHeight);
    renderer.render(scene, camera);
    const finishedAt = performance.now();
    frameMs = finishedAt - frameStarted;
    retainFrameSample(frameSamples, { at: finishedAt, intervalMs: elapsed, renderMs: frameMs });
  };
  const onVisibilityChange = () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      resetTiming();
    } else if (!disposed && !frame) {
      resetTiming();
      frame = requestAnimationFrame(animate);
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  applyQuality();
  if (!document.hidden) frame = requestAnimationFrame(animate);

  return {
    resize,
    setQuality: (profile, power) => {
      quality = new QualityController(profile, power);
      resetTiming();
      applyQuality();
    },
    update: (agents, selectedId, mode) => {
      currentSelected = selectedId;
      currentMode = mode;
      if (mode !== "firstPerson") {
        if (firstPersonActive || firstPersonId || firstPersonReturn) deactivateFirstPerson(true);
        firstPersonLostId = null;
      }
      if (!ready) {
        pendingAgents = agents;
        return;
      }
      pendingAgents = agents;
      syncAgents(agents, !document.hidden);
    },
    triggerWildlife: (trigger) => (ready ? ecology.trigger(trigger) : false),
    setPeaceful: (on) => { if (ready) ecology.setPeaceful(on); },
    setPhase: (phase) => {
      if (dayNight.set(phase)) applyPhase(phase);
    },
    togglePhase: () => {
      const phase = dayNight.toggle();
      applyPhase(phase);
      return phase;
    },
    clock: () => ({ time: dayNight.time, label: clockLabel(dayNight.time).label, phase: dayNight.phase, daylight: dayNight.daylight }),
    setChristmas: (on) => {
      christmasOn = on;
      atmosphere.setSnow(on);
      if (!ready) return;
      decor?.setEnabled(on);
      ecology.setSnowy(on);
    },
    setWeather: (mode) => {
      weatherMode = mode;
      weather?.setMode(mode, simTime);
      weatherStation?.setEnabled(mode === "live");
    },
    setLiveWeather: (conditions) => {
      liveWeatherConditions = conditions;
      weather?.setLiveConditions(conditions);
    },
    centerView: () => {
      deactivateFirstPerson(false);
      startCenterView();
    },
    focusDebug: (id, distance = 5, azimuth = 0.6, height?: number) => {
      if (firstPersonActive || firstPersonId) deactivateFirstPerson(false);
      centerTween = null;
      controls.enabled = !cinematic.active;
      const actor = actors.get(id) ?? [...actors.values()].find((item) => item.wildlife === id || item.name === id);
      const spot = actor ? null : landmark(id);
      if (!actor && !spot) return false;
      const target = actor
        ? new THREE.Vector3(actor.object.position.x, actor.object.position.y + actor.species.height * 0.55, actor.object.position.z)
        : new THREE.Vector3(spot!.x, height ?? 1, spot!.z);
      controls.target.copy(target);
      camera.position.set(target.x + Math.sin(azimuth) * distance, target.y + distance * 0.62, target.z + Math.cos(azimuth) * distance);
      controls.update();
      return true;
    },
    advance: (seconds, step = 0.05) => {
      if (!ready) return;
      for (let elapsed = 0; elapsed < seconds; elapsed += step) {
        simTime += step;
        simulate(step);
      }
    },
    debug: () => ({
      ready,
      time: simTime,
      phase: dayNight.phase,
      daylight: dayNight.daylight,
      snowy: christmasOn,
      raining: weather?.isRaining ?? false,
      guards: ready ? ecology.guardsOnDuty : 0,
      bounds,
      center,
      camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z, fov: camera.fov },
      cameraMode: currentMode,
      firstPersonId: firstPersonActive ? firstPersonId : null,
      performance: { fps: document.hidden ? 0 : measuredFps, frameMs, ...summarizeFrameSamples(frameSamples), pixelRatio: renderer.getPixelRatio(), shadows: renderer.shadowMap.enabled, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
      grid: nav ? { minX: nav.minX, maxX: nav.maxX, minZ: nav.minZ, maxZ: nav.maxZ, walkable: nav.cellsFor(0.4).length, source: sourceCounts } : undefined,
      landmarks: Object.fromEntries(["house-two-story", "blacksmith", "tavern", "chapel", "watchtower", "windmill", "cottage-small", "well", "market-stall", "gate"].map((name) => [name, ready ? landmark(name) : null])),
      actors: [...actors.values()].map((actor) => ({
        id: actor.id, kind: actor.kind, mode: actor.mode,
        x: actor.object.position.x, y: actor.object.position.y, z: actor.object.position.z,
        ground: nav ? nav.groundAt(actor.object.position.x, actor.object.position.z, 0) : 0,
        walkable: nav ? nav.isWalkable(actor.object.position.x, actor.object.position.z, actor.species.radius * 0.5) : false,
        airborne: actor.airborne, moving: actor.moving, speed: actor.speed, wildlife: actor.wildlife,
        activity: actor.kind === "agent" ? agentActivity(actor) : undefined, fade: actor.fade, loaded: actor.loaded,
        hp: actor.hp, phase: actor.dragon?.phase ?? actor.fight?.phase, archer: actor.archer, soldier: actor.soldier,
        sleeping: actor.sleeping, alerted: actor.alerted,
        altitude: actor.airborne ? actor.object.position.y - (nav ? nav.groundAt(actor.object.position.x, actor.object.position.z, 0) : 0) : undefined,
      })),
    }),
    navMapSvg: () => {
      if (!ready || !nav) return null;
      return navigationMapSvg(nav, mapWater, {
        landmarks: [...(navigation?.landmarks ?? [])].map(([label, point]) => ({ label, point })),
        plots: mapPlots,
        actors: [...actors.values()].filter((actor) => !actor.disposed).map((actor) => ({ x: actor.object.position.x, z: actor.object.position.z })),
        camera: camera.position,
        bounds,
      });
    },
    setPlaybackSpeed: (speed) => { playbackSpeed = speed; },
    setProgress: (level) => { pendingLevel = level; progression?.setLevel(level); },
    setTrophies: (list) => { pendingTrophies = list; trophyHall?.setTrophies(list); },
    setMusic: (state) => { musicState = state; lyre?.setPlaying(Boolean(state?.playing)); priestess?.setMusic(state); },
    setPrDashboard: (dashboard) => { prDashboard = dashboard; starGirl?.setDashboard(dashboard); },
    announcePrs: (list) => { starGirl?.announce(list); },
    announceWork: (text) => {
      if (priest) priest.announce(text);
      else { pendingWorkNews.push(text); if (pendingWorkNews.length > 8) pendingWorkNews.shift(); }
    },
    announceHerald: (text) => {
      if (herald) herald.announce(text);
      else { pendingHeraldNews.push(text); if (pendingHeraldNews.length > 20) pendingHeraldNews.shift(); }
    },
    announcePomodoro: (text, tone) => {
      timekeeper?.announce(text, tone);
      cinematic.follow(TIMEKEEPER_ID, 9, PRIORITY.announcement, CLOSE_UP);
    },
    priestessScreen: () => {
      if (!ready || !priestess?.headAt(cinematicPoint)) return null;
      cinematicPoint.project(camera);
      return { x: (cinematicPoint.x * 0.5 + 0.5) * canvas.clientWidth, y: (1 - (cinematicPoint.y * 0.5 + 0.5)) * canvas.clientHeight, visible: cinematicPoint.z > -1 && cinematicPoint.z < 1 };
    },
    pomodoroScreen: () => {
      if (!ready || !timekeeper?.headAt(cinematicPoint)) return null;
      cinematicPoint.project(camera);
      return { x: (cinematicPoint.x * 0.5 + 0.5) * canvas.clientWidth, y: (1 - (cinematicPoint.y * 0.5 + 0.5)) * canvas.clientHeight, visible: cinematicPoint.z > -1 && cinematicPoint.z < 1 };
    },
    weatherStationScreen: () => {
      if (!ready || !weatherStation?.headAt(cinematicPoint)) return null;
      cinematicPoint.project(camera);
      return { x: (cinematicPoint.x * 0.5 + 0.5) * canvas.clientWidth, y: (1 - (cinematicPoint.y * 0.5 + 0.5)) * canvas.clientHeight, visible: cinematicPoint.z > -1 && cinematicPoint.z < 1 };
    },
    setCinematic: (on) => {
      if (on) {
        if (cinematic.active) return;
        if (firstPersonActive || firstPersonId || firstPersonReturn) deactivateFirstPerson(true);
        centerTween = null;
        controls.enabled = false;
        cinematic.start();
      } else stopCinematic(false);
    },
    dispose: () => {
      disposed = true;
      setSceneEventSink(null);
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener(UNIT_OVERRIDES_EVENT, onUnitOverrides);
      canvas.removeEventListener("pointerdown", takeOver);
      canvas.removeEventListener("wheel", takeOver);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      effects.forEach((effect) => effect.dispose());
      effects.length = 0;
      actors.forEach((actor) => { actor.visual?.dispose(); actor.rig?.dispose(); });
      combat?.dispose();
      decor?.dispose();
      chimney?.dispose();
      gifts?.dispose();
      weather?.dispose();
      updaters.forEach((updater) => updater.dispose?.());
      updaters.length = 0;
      willowProxy.geometry.dispose();
      (willowProxy.material as THREE.Material).dispose();
      sleigh?.dispose();
      atmosphere.dispose();
      sparks.dispose();
      flames.dispose();
      smoke.dispose();
      slashes.dispose();
      labels.dispose();
      renderer.dispose();
      scene.clear();
    },
  };
}

/** Small hoppers: bob height in metres, the speed they start at, the speed of a full hop, and the hop rate. */
const HOPS: Partial<Record<Species["key"], { height: number; from: number; full: number; rate: number }>> = {
  hare: { height: 0.11, from: 0.8, full: 2.5, rate: 11 },
  frog: { height: 0.07, from: 0.15, full: 1, rate: 10 },
  giantfrog: { height: 0.11, from: 0.15, full: 1, rate: 8 },
  cricket: { height: 0.06, from: 0.15, full: 1.2, rate: 14 },
};

function concat(a: Float32Array, b: Float32Array) {
  const result = new Float32Array(a.length + b.length);
  result.set(a);
  result.set(b, a.length);
  return result;
}

export function formatCost(value: number) {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(4)}`;
}

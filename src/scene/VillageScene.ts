import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import type { Agent } from "../types";
import { assetForAgent, VILLAGE_KIT } from "./AssetRegistry";
import { VillageNavigation } from "./Navigation";
import { agentActivity, escapeDestination, groundDistance, visibleInVillage } from "./Behavior";

type WildlifeKind = "cat" | "rat" | "pigeon" | "chicken" | "fox" | "rabbit" | "bear" | "dragon" | "stag" | "crow" | "butterfly";
type ActorMode = "roaming" | "fleeing" | "hunting" | "incursion" | "flying" | "exiting" | "caught";
export type WildlifeTrigger = "bear" | "dragon" | "rabbits" | "rats";

type Selectable = Agent & {
  object: THREE.Group;
  origin: THREE.Vector3;
  phase: number;
  mixer: THREE.AnimationMixer | null;
  clips: THREE.AnimationClip[];
  animationName: string;
  randomState: number;
  route: THREE.Vector3[];
  routeIndex: number;
  goal: THREE.Vector3 | null;
  moving: boolean;
  nextDecisionAt: number;
  behaviorMode: string;
  moveSpeed: number;
  wildlife?: WildlifeKind;
  worldActor?: boolean;
  permanent?: boolean;
  lifeState?: ActorMode;
  lifetimeEndsAt?: number;
  respawnAt?: number;
  preyId?: string;
  threatId?: string;
  homePosition?: THREE.Vector3;
  bornAt: number;
  flightDirection?: THREE.Vector3;
  flightHeight?: number;
  flyAwayAt?: number;
  dragonPhase?: "approach" | "circle" | "landing" | "grounded" | "fly-out";
  phaseEndsAt?: number;
  orbitCenter?: THREE.Vector3;
  orbitAngle?: number;
  flightTarget?: THREE.Vector3;
  landingStartY?: number;
  groundY: number;
  nextGroundCheckAt: number;
  soldier?: boolean;
  statusBubble?: THREE.Sprite;
  magic?: THREE.Group;
  sword?: THREE.Group;
  fighting?: boolean;
  digestUntil?: number;
};
type CivilianRespawn = { at: number; actor: Agent };

const palette = {
  grass: 0x637b4c,
  grassLight: 0x8a9a62,
  stone: 0xb8a47a,
  wood: 0x684832,
  roof: 0x8c4537,
  dark: 0x25332a,
  gold: 0xd4ad62,
};
const gltfLoader = new GLTFLoader();
const modelCache = new Map<string, Promise<GLTF>>();

function loadModel(path: string) {
  let loading = modelCache.get(path);
  if (!loading) {
    loading = gltfLoader.loadAsync(path);
    modelCache.set(path, loading);
  }
  return loading;
}

function randomFor(entity: Selectable): number {
  entity.randomState = (entity.randomState * 1664525 + 1013904223) >>> 0;
  return entity.randomState / 0x1_0000_0000;
}

function seedFor(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0 || 1;
}

function actorSpacing(actor: Selectable) {
  if (actor.wildlife === "bear") return 2.25;
  if (actor.wildlife === "dragon" || actor.wildlife === "stag") return 1.8;
  if (actor.kind === "agent") return 2.05;
  if (actor.kind === "villager") return 1.7;
  if (actor.wildlife === "rat" || actor.wildlife === "pigeon" || actor.wildlife === "butterfly") return 0.72;
  return 0.95;
}

function switchAnimation(entity: Selectable, requested?: string) {
  if (!entity.mixer || entity.clips.length === 0) return;
  const candidates = requested
    ? entity.clips.filter((clip) => clip.name.toLowerCase().includes(requested.toLowerCase()))
    : entity.clips;
  const options = candidates.length ? candidates : entity.clips;
  let clip = options[Math.floor(randomFor(entity) * options.length)];
  if (!requested && options.length > 1 && clip.name === entity.animationName) {
    clip = options[(options.indexOf(clip) + 1) % options.length];
  }
  if (clip.name === entity.animationName) return;
  entity.mixer.stopAllAction();
  entity.mixer.timeScale = 0.92 + randomFor(entity) * 0.16;
  entity.mixer.clipAction(clip).reset().play();
  // Desynchronize identical rigs so a crowd does not move like a single clone.
  entity.mixer.setTime(randomFor(entity) * Math.max(clip.duration, 0.1));
  entity.animationName = clip.name;
}

function switchIdleAnimation(entity: Selectable) {
  switchAnimation(entity, randomFor(entity) < 0.62 ? "Idle" : "Walk");
}

function statusBubble(label: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(255,248,220,.96)";
  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 78, 28);
  ctx.fill();
  ctx.fillStyle = "#44362a";
  ctx.font = "bold 32px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(label, 128, 55);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false }));
  sprite.position.y = 2.35;
  sprite.scale.set(1.65, 0.62, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function mat(color: number, roughness = 1) {
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });
}

function box(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function makeBuilding(
  scene: THREE.Object3D,
  name: string,
  position: [number, number, number],
  scale = 1,
  color = palette.roof,
) {
  const group = new THREE.Group();
  group.position.set(...position);
  group.scale.setScalar(scale);
  const plaster = mat(palette.stone);
  const timber = mat(palette.wood);
  const roof = mat(color);
  box(group, [3.2, 2.3, 2.6], [0, 1.15, 0], plaster);
  const roofMesh = new THREE.Mesh(new THREE.ConeGeometry(2.55, 1.8, 4), roof);
  roofMesh.position.set(0, 3.2, 0);
  roofMesh.rotation.y = Math.PI / 4;
  roofMesh.castShadow = true;
  group.add(roofMesh);
  box(group, [0.55, 1.25, 0.12], [0, 0.62, 1.34], timber);
  box(group, [0.32, 0.38, 0.08], [-0.85, 1.35, 1.34], mat(0x7e9c9a));
  box(group, [0.32, 0.38, 0.08], [0.85, 1.35, 1.34], mat(0x7e9c9a));
  const plaque = new THREE.Group();
  plaque.position.set(0, 4.2, 0.4);
  const label = document.createElement("canvas");
  label.width = 256;
  label.height = 64;
  const ctx = label.getContext("2d")!;
  ctx.fillStyle = "#19221b";
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = "#ead8ad";
  ctx.font = "bold 24px Georgia";
  ctx.textAlign = "center";
  ctx.fillText(name, 128, 41);
  const texture = new THREE.CanvasTexture(label);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 0.55),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true }),
  );
  plaque.add(sign);
  group.add(plaque);
  scene.add(group);
}

function makeTree(scene: THREE.Object3D, x: number, z: number, size = 1) {
  const tree = new THREE.Group();
  tree.position.set(x, 0, z);
  tree.scale.setScalar(size);
  box(tree, [0.28, 1.2, 0.28], [0, 0.6, 0], mat(palette.wood));
  const crown = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.92, 0),
    mat(0x4d7048),
  );
  crown.position.y = 1.65;
  crown.castShadow = true;
  tree.add(crown);
  scene.add(tree);
}

function makeEntity(agent: Selectable, position: THREE.Vector3, onLoaded: (mixer: THREE.AnimationMixer | null, clips: THREE.AnimationClip[]) => void): THREE.Group {
  const entity = new THREE.Group();
  entity.position.copy(position);
  if (!agent.worldActor) entity.userData.entityId = agent.id;
  const color = Number.parseInt(agent.color.replace("#", ""), 16) || 0xd4ad62;
  const fallback = new THREE.Group();
  const bodyMaterial = mat(color);
  const skin = mat(0xd6b28c);
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.33, 0.72, 6),
    bodyMaterial,
  );
  body.position.y = 0.62;
  body.castShadow = true;
  fallback.add(body);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 1), skin);
  head.position.y = 1.2;
  head.castShadow = true;
  fallback.add(head);
  const hat = new THREE.Mesh(
    new THREE.ConeGeometry(0.31, 0.43, 5),
    mat(agent.role.toLowerCase().includes("audit") ? 0x687b8f : 0x443d56),
  );
  hat.position.y = 1.53;
  fallback.add(hat);
  const badgeCanvas = document.createElement("canvas");
  badgeCanvas.width = 256;
  badgeCanvas.height = 72;
  const ctx = badgeCanvas.getContext("2d")!;
  ctx.fillStyle = "rgba(20,27,22,.88)";
  ctx.roundRect(4, 8, 248, 56, 15);
  ctx.fill();
  ctx.fillStyle = "#f1e5c7";
  ctx.font = "bold 25px Georgia";
  ctx.textAlign = "center";
  ctx.fillText(agent.name.slice(0, 18), 128, 43);
  const tag = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(badgeCanvas), transparent: true }),
  );
  tag.position.y = 2.08;
  tag.scale.set(1.65, 0.46, 1);
  fallback.add(tag);
  entity.add(fallback);
  const modelPath = assetForAgent(agent);
  void loadModel(modelPath).then((gltf) => {
    if (!entity.parent) return;
    const model = cloneSkeleton(gltf.scene);
    model.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const creatureName = `${agent.role} ${agent.name}`.toLowerCase();
    const targetHeight = agent.kind !== "pet" ? agent.kind === "villager" ? 1.68 : 1.82
      : creatureName.includes("bear") ? 1.8
        : creatureName.includes("dragon") ? 2.4
          : creatureName.includes("stag") ? 1.55
            : creatureName.includes("fox") ? 0.85
              : creatureName.includes("rat") ? 0.28
                : creatureName.includes("pigeon") || creatureName.includes("crow") ? 0.45
                  : creatureName.includes("butterfly") ? 0.25
                    : creatureName.includes("chicken") || creatureName.includes("hen") ? 0.48
                      : creatureName.includes("rabbit") || creatureName.includes("hare") ? 0.55
                        : 0.62;
    const scale = targetHeight / Math.max(size.y, 0.01);
    model.scale.setScalar(scale);
    model.position.y = -bounds.min.y * scale;
    entity.remove(fallback);
    entity.add(model);
    const mixer = gltf.animations.length ? new THREE.AnimationMixer(model) : null;
    onLoaded(mixer, gltf.animations);
  }).catch(() => {
    // Keep the geometric fallback if a provided GLB is unavailable.
  });
  return entity;
}

export interface SceneHandle {
  resize: () => void;
  update: (agents: Agent[], selectedId: string | null, mode: "overview" | "follow", underAttack: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  triggerWildlife: (trigger: WildlifeTrigger) => boolean;
  dispose: () => void;
}

export function mountVillageScene(
  canvas: HTMLCanvasElement,
  onSelect: (id: string) => void,
  onWorldThreatChange: (active: boolean) => void,
): SceneHandle {
  const sceneSeed = Math.floor(Math.random() * 0xffff_ffff) >>> 0;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa9c2be);
  scene.fog = new THREE.Fog(0xa9c2be, 38, 86);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(17, 22, 20);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene.add(new THREE.HemisphereLight(0xe6f3e6, 0x687047, 2));
  const sun = new THREE.DirectionalLight(0xffe3ae, 3);
  sun.position.set(-8, 15, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  scene.add(sun);
  const fallbackWorld = new THREE.Group();
  scene.add(fallbackWorld);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(23, 12),
    mat(palette.grass),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  fallbackWorld.add(ground);
  const square = new THREE.Mesh(new THREE.CircleGeometry(5.8, 8), mat(0xb4a27e));
  square.rotation.x = -Math.PI / 2;
  square.position.y = 0.025;
  fallbackWorld.add(square);
  const pathMaterial = mat(0xb8a47a);
  const paths = [
    { pos: [0, 0.04, 5.1] as [number, number, number], size: [1.2, 0.05, 7] as [number, number, number] },
    { pos: [-5.1, 0.04, 0] as [number, number, number], size: [7, 0.05, 1.2] as [number, number, number] },
    { pos: [5.1, 0.04, 0] as [number, number, number], size: [7, 0.05, 1.2] as [number, number, number] },
  ];
  paths.forEach(({ pos, size }) => box(fallbackWorld, size, pos, pathMaterial));
  makeBuilding(fallbackWorld, "GUILDHALL", [0, 0, -8], 1.35, 0x725446);
  makeBuilding(fallbackWorld, "SMITHY", [-9, 0, -1], 0.9, 0x7e4638);
  makeBuilding(fallbackWorld, "SCRIBE", [9, 0, -1], 0.92, 0x4d596c);
  makeBuilding(fallbackWorld, "TAVERN", [0, 0, 10], 0.8, 0x8c5d36);
  for (let i = 0; i < 18; i += 1) {
    const angle = (i / 18) * Math.PI * 2;
    makeTree(fallbackWorld, Math.cos(angle) * 17, Math.sin(angle) * 16, 0.8 + (i % 3) * 0.12);
  }
  const questBoard = new THREE.Group();
  questBoard.position.set(0, 0, 0);
  const boardBase = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 1.7, 6), mat(palette.wood));
  boardBase.position.y = 0.85;
  questBoard.add(boardBase);
  const boardFace = box(questBoard, [1.6, 1.1, 0.12], [0, 1.8, 0], mat(0x63462e));
  boardFace.userData.entityId = "quest-board";
  box(questBoard, [1.25, 0.8, 0.035], [0, 1.8, 0.09], mat(0xe0c989));
  scene.add(questBoard);
  let navigation: VillageNavigation | null = null;
  const groundMeshes: THREE.Object3D[] = [];
  const groundRaycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const groundHeightAt = (x: number, z: number, fallback = 0) => {
    if (!groundMeshes.length) return fallback;
    groundRaycaster.set(new THREE.Vector3(x, 55, z), down);
    const hit = groundRaycaster.intersectObjects(groundMeshes, false)[0];
    return hit?.point.y ?? fallback;
  };
  let pathBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  let wildlifeStarted = false;
  let wildlifeSerial = 0;
  let nextRabbitAt = 0;
  let nextFoxAt = 0;
  let nextBearAt = 0;
  let nextBirdAt = 0;
  let nextButterflyAt = 0;
  let nextStagAt = 0;
  let nextDragonAt = 0;
  let nextWildlifeThinkAt = 0;
  let bearActor: Selectable | null = null;
  let dragonActor: Selectable | null = null;
  let foxActor: Selectable | null = null;
  let catActor: Selectable | null = null;
  let worldThreatActive = false;
  let worldThreatKind: "bear" | "dragon" | null = null;
  let defendersEngagedAt = 0;
  const windmillRotors: THREE.Object3D[] = [];
  const delayedRespawns: Record<WildlifeKind, number[]> = {
    cat: [],
    rat: [],
    rabbit: [],
    pigeon: [],
    chicken: [],
    fox: [],
    bear: [],
    dragon: [],
    stag: [],
    crow: [],
    butterfly: [],
  };
  const civilianRespawns = new Map<string, CivilianRespawn>();
  void loadModel(VILLAGE_KIT).then((gltf) => {
    const kit = gltf.scene;
    kit.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(kit);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = 40 / Math.max(size.x, size.z);
    const normalized = new THREE.Group();
    normalized.scale.setScalar(scale);
    normalized.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    normalized.add(kit);
    scene.add(normalized);
    normalized.traverse((object) => {
      if (object.name.toLowerCase() === "sails") windmillRotors.push(object);
    });
    navigation = new VillageNavigation(normalized, gltf.parser.json);
    normalized.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      let parent: THREE.Object3D | null = object;
      while (parent && parent !== normalized) {
        const name = parent.name.toLowerCase();
        if (name === "grass-terrain-blob" || /^path-stone-[ab]$/.test(name)) {
          groundMeshes.push(object);
          break;
        }
        parent = parent.parent;
      }
    });
    pathBounds = navigation.points.reduce((result, point) => ({
      minX: Math.min(result.minX, point.x),
      maxX: Math.max(result.maxX, point.x),
      minZ: Math.min(result.minZ, point.z),
      maxZ: Math.max(result.maxZ, point.z),
    }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
    fallbackWorld.visible = false;
    placeActorsOnPaths();
    startWildlife();
  }).catch(() => {
    // The handcrafted low-poly world remains visible as a fallback.
  });

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0.6, 0);
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 7;
  controls.maxDistance = 42;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const entityLayer = new THREE.Group();
  scene.add(entityLayer);
  const entities = new Map<string, Selectable>();
  const mixers = new Set<THREE.AnimationMixer>();
  let currentSelected: string | null = null;
  let currentMode: "overview" | "follow" = "overview";
  let playbackSpeed = 1;
  let frame = 0;
  const onPointer = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects([...entityLayer.children, questBoard], true)[0];
    let target: THREE.Object3D | null = hit?.object ?? null;
    while (target && !target.userData.entityId) target = target.parent;
    const id = target?.userData.entityId;
    if (id) onSelect(String(id));
  };
  canvas.addEventListener("pointerdown", onPointer);

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  function navigationPoint(name: string) {
    return navigation?.landmarks.get(name)?.clone();
  }

  function habitatPoints(agent: Agent) {
    if (!navigation?.points.length) return [];
    const identity = `${agent.role} ${agent.name}`.toLowerCase();
    const well = navigation.landmarks.get("well") ?? navigation.landmarks.get("market-stall") ?? navigation.points[0];
    const center = well;
    const maxRadius = Math.max(...navigation.points.map((point) => point.distanceTo(center)));
    if (agent.kind === "agent") {
      const hall = navigation.landmarks.get("house-two-story") ?? navigation.points[0];
      const aroundHall = navigation.points.filter((point) => point.distanceTo(hall) <= 10.5);
      return aroundHall.length > 4 ? aroundHall : navigation.points;
    }
    if (identity.includes("rabbit") || identity.includes("hare") || identity.includes("fox") || identity.includes("stag")) {
      const outskirts = navigation.points.filter((point) => point.distanceTo(center) > maxRadius * 0.58);
      return outskirts.length > 4 ? outskirts : navigation.points;
    }
    if (identity.includes("pigeon") || identity.includes("chicken") || identity.includes("hen")) {
      const byWell = navigation.points.filter((point) => point.distanceTo(well) < 5.5);
      return byWell.length > 4 ? byWell : navigation.points;
    }
    if (identity.includes("rat")) {
      const buildings = ["blacksmith", "tavern", "cottage-small"].map((name) => navigation!.landmarks.get(name)).filter((point): point is THREE.Vector3 => Boolean(point));
      const buildingLanes = navigation.points.filter((point) =>
        point.distanceTo(well) > 3.5 && buildings.some((building) => point.distanceTo(building) < 6),
      );
      return buildingLanes.length > 4 ? buildingLanes : navigation.points;
    }
    if (identity.includes("cat")) {
      const buildings = ["blacksmith", "tavern", "cottage-small", "well"].map((name) => navigation!.landmarks.get(name)).filter((point): point is THREE.Vector3 => Boolean(point));
      const patrol = navigation.points.filter((point) => buildings.some((building) => point.distanceTo(building) < 7));
      return patrol.length > 4 ? patrol : navigation.points;
    }
    return navigation.points;
  }

  function allowedPathPoints(actor: Selectable) {
    if (!navigation?.points.length || !actor.worldActor) return navigation?.points ?? [];
    if (actor.lifeState === "hunting" || actor.wildlife === "bear" || actor.wildlife === "dragon" ||
        actor.threatId?.startsWith("wildlife-bear-") || actor.threatId?.startsWith("wildlife-dragon-")) {
      return navigation.points;
    }
    const habitat = habitatPoints(actor);
    return habitat.length > 3 ? habitat : navigation.points;
  }

  function primaryInterest(agent: Agent) {
    if (!navigation) return undefined;
    const role = `${agent.role} ${agent.name}`.toLowerCase();
    let landmark = "market-stall";
    if (agent.kind === "agent") landmark = "house-two-story";
    else if (role.includes("cat")) landmark = "blacksmith";
    else if (role.includes("rat")) landmark = "tavern";
    else if (role.includes("pigeon") || role.includes("chicken") || role.includes("hen")) landmark = "well";
    else if (role.includes("rabbit") || role.includes("hare") || role.includes("fox") || role.includes("stag") || role.includes("bear")) {
      const outskirts = habitatPoints(agent);
      return outskirts[seedFor(agent.id) % Math.max(outskirts.length, 1)]?.clone() ?? navigation.points[0].clone();
    }
    else if (role.includes("baker") || role.includes("woman")) landmark = "tavern";
    else if (role.includes("herbal")) landmark = "well";
    else if (role.includes("garden")) landmark = "cottage-small";
    else if (role.includes("scribe") || role.includes("research")) landmark = "chapel";
    return navigationPoint(landmark) ?? navigation.nearest(new THREE.Vector3());
  }

  function chooseSpawnPosition(agent: Agent, reserved: THREE.Vector3[] = [], excludeId?: string, ignoreExisting = false) {
    let randomState = (seedFor(agent.id) ^ sceneSeed) >>> 0 || 1;
    const nextRandom = () => {
      randomState = (randomState * 1664525 + 1013904223) >>> 0;
      return randomState / 0x1_0000_0000;
    };
    const occupied = [
      ...reserved,
      ...(!ignoreExisting ? [...entities.values()].filter((actor) => actor.id !== excludeId).map((actor) => actor.object.position) : []),
    ];
    if (!navigation?.points.length) {
      const angle = nextRandom() * Math.PI * 2;
      const radius = agent.kind === "agent" ? 0.9 + nextRandom() * 1.8 : 5 + nextRandom() * 10;
      const center = agent.kind === "agent" ? new THREE.Vector3(-5, 0, -11) : new THREE.Vector3();
      return center.add(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    }

    let candidates = habitatPoints(agent);
    if (candidates.length < 4) candidates = navigation.points;
    const onGround = candidates.filter((point) => {
      groundRaycaster.set(new THREE.Vector3(point.x, 55, point.z), down);
      return groundRaycaster.intersectObjects(groundMeshes, false).length > 0;
    });
    if (onGround.length) candidates = onGround;
    let best = candidates[0] ?? navigation.points[0];
    let bestScore = -Infinity;
    const creatureName = `${agent.role} ${agent.name}`.toLowerCase();
    const minimumSpacing = agent.kind === "agent" ? 2.05
      : agent.kind === "villager" ? 1.7
        : creatureName.includes("bear") || creatureName.includes("dragon") ? 2.2
          : creatureName.includes("rat") || creatureName.includes("pigeon") ? 0.55
            : 0.9;
    let foundSpacedPoint = false;
    for (const point of candidates) {
      const nearestActor = occupied.reduce((distance, position) => Math.min(distance, point.distanceTo(position)), Infinity);
      const hasSpace = nearestActor >= minimumSpacing;
      const score = Math.min(nearestActor, 8) + nextRandom() * 0.08;
      if ((hasSpace && !foundSpacedPoint) || (hasSpace === foundSpacedPoint && score > bestScore)) {
        best = point;
        bestScore = score;
        foundSpacedPoint ||= hasSpace;
      }
    }
    return best.clone();
  }

  function routeActor(actor: Selectable, destination: THREE.Vector3, force = false, allowNearId?: string) {
    const allowed = allowedPathPoints(actor);
    const isAllowed = allowed.length ? (candidate: THREE.Vector3) => allowed.some((point) => point.distanceToSquared(candidate) < 0.001) : undefined;
    let target = navigation?.nearest(destination, isAllowed) ?? destination.clone();
    if (navigation?.points.length) {
      const radius = actorSpacing(actor);
      const alternatives = (allowed.length ? allowed : navigation.points).filter((point) => point.distanceTo(destination) < 3.4);
      let bestScore = Infinity;
      alternatives.forEach((point) => {
        let nearest = Infinity;
        let crowded = 0;
        entities.forEach((other) => {
          if (other.id === actor.id || other.id === allowNearId || other.lifeState === "flying") return;
          const distance = Math.min(
            other.object.position.distanceTo(point),
            other.goal?.distanceTo(point) ?? Infinity,
          );
          nearest = Math.min(nearest, distance);
          if (distance < radius) crowded += 1;
        });
        const score = point.distanceTo(destination) * 0.55 + crowded * 4 + Math.max(0, radius - nearest) * 7;
        if (score < bestScore) {
          bestScore = score;
          target = point;
        }
      });
    }
    if (!force && actor.goal && actor.goal.distanceToSquared(target) < 0.3) return;
    actor.goal = target.clone();
    actor.route = navigation?.route(actor.object.position, target, isAllowed) ?? [target.clone()];
    actor.routeIndex = 0;
    if (actor.route.length > 1 && actor.object.position.distanceTo(actor.route[0]) < 0.35) actor.routeIndex = 1;
    actor.moving = actor.object.position.distanceTo(target) > 0.42;
    if (!actor.moving) return;
    actor.moveSpeed = actor.lifeState === "fleeing" ? 2.5
      : actor.lifeState === "hunting" ? 3.4
        : actor.soldier ? 2.6 : actor.kind === "pet" ? 1.15 : actor.kind === "villager" ? 0.85 : 0.9;
    if (actor.kind !== "agent") {
      const shouldRun = actor.lifeState === "fleeing" || actor.lifeState === "hunting" || actor.soldier;
      switchAnimation(actor, shouldRun ? "Run" : "Walk");
    } else {
      switchAnimation(actor, "Walk");
    }
  }

  function agentDestination(actor: Selectable) {
    if (!navigation?.points.length) return actor.object.position.clone();
    const role = `${actor.role} ${actor.name}`.toLowerCase();
    const landmark = role.includes("security") || role.includes("audit") || role.includes("review")
      ? "watchtower"
      : role.includes("doc") || role.includes("research") || role.includes("scribe")
        ? "chapel"
        : role.includes("code") || role.includes("feature") || role.includes("blacksmith")
          ? "blacksmith"
          : "market-stall";
    return navigationPoint(landmark) ?? navigation.nearest(actor.object.position);
  }

  function updateAgentBehavior(actor: Selectable) {
    const mode = agentActivity(actor);
    if (actor.behaviorMode === mode) return;
    actor.behaviorMode = mode;
    if (actor.statusBubble) {
      actor.object.remove(actor.statusBubble);
      actor.statusBubble.material.map?.dispose();
      actor.statusBubble.material.dispose();
      actor.statusBubble = undefined;
    }
    if (actor.magic) actor.magic.visible = mode === "skill";
    if (mode !== "idle") {
      actor.statusBubble = statusBubble(mode === "permission" ? "?" : mode === "tool" ? "⚒ Tool" : mode === "skill" ? "✦ Skill" : mode === "working" ? "⚒ Working" : "…");
      actor.object.add(actor.statusBubble);
    }
    if (mode === "working" || mode === "tool" || mode === "skill") {
      routeActor(actor, agentDestination(actor), true);
    } else {
      actor.moving = false;
      actor.goal = null;
      actor.route = [];
      actor.nextDecisionAt = performance.now() / 1000;
      switchAnimation(actor, "Idle");
    }
  }

  function disposeActorExtras(actor: Selectable) {
    if (actor.statusBubble) {
      actor.statusBubble.material.map?.dispose();
      actor.statusBubble.material.dispose();
    }
    for (const group of [actor.magic, actor.sword]) {
      group?.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
    }
  }

  function chooseNpcDestination(actor: Selectable) {
    if (!navigation?.points.length) return;
    if (actor.homePosition && randomFor(actor) < 0.24) {
      routeActor(actor, actor.homePosition, true);
      return;
    }
    const company = [...entities.values()].filter((other) => other.id !== actor.id && other.kind !== "agent" &&
      (!actor.worldActor || other.wildlife === actor.wildlife));
    if (company.length > 0 && randomFor(actor) < 0.28) {
      const companion = company[Math.floor(randomFor(actor) * company.length)];
      const angle = randomFor(actor) * Math.PI * 2;
      const socialSpot = companion.object.position.clone().add(new THREE.Vector3(Math.cos(angle) * 2, 0, Math.sin(angle) * 2));
      routeActor(actor, socialSpot, true);
      return;
    }
    const destinations = actor.worldActor ? habitatPoints(actor) : [...navigation.landmarks.values()];
    if (destinations.length && randomFor(actor) < 0.85) {
      const destination = destinations[Math.floor(randomFor(actor) * destinations.length)];
      routeActor(actor, destination, true);
      return;
    }
    routeActor(actor, destinations[Math.floor(randomFor(actor) * Math.max(destinations.length, 1))] ??
      navigation.points[Math.floor(randomFor(actor) * navigation.points.length)], true);
  }

  function placeActorsOnPaths() {
    const activeNavigation = navigation;
    if (!activeNavigation?.points.length) return;
    const now = performance.now() / 1000;
    const reserved: THREE.Vector3[] = [];
    const actors = [...entities.values()].sort((a, b) => Number(b.kind === "agent") - Number(a.kind === "agent"));
    actors.forEach((actor) => {
      const position = chooseSpawnPosition(actor, reserved, actor.id, true);
      actor.groundY = groundHeightAt(position.x, position.z, position.y);
      position.y = actor.groundY;
      actor.object.position.copy(position);
      actor.origin.copy(position);
      actor.homePosition = primaryInterest(actor) ?? position.clone();
      reserved.push(position);
      actor.behaviorMode = "";
      if (actor.kind === "agent") updateAgentBehavior(actor);
      else actor.nextDecisionAt = now + randomFor(actor) * 2.5;
    });
  }

  function advanceDragon(actor: Selectable, now: number, delta: number) {
    const center = actor.orbitCenter ?? navigationPoint("house-two-story") ?? new THREE.Vector3();
    if (actor.dragonPhase === "approach") {
      const target = actor.flightTarget ?? center;
      const direction = target.clone().sub(actor.object.position);
      direction.y = 0;
      if (direction.length() < 1.1) {
        actor.dragonPhase = "circle";
        actor.orbitAngle = Math.atan2(actor.object.position.z - center.z, actor.object.position.x - center.x);
        actor.phaseEndsAt = now + 14 + randomFor(actor) * 5;
      } else {
        direction.normalize();
        actor.object.position.addScaledVector(direction, actor.moveSpeed * delta);
        actor.object.position.y = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY) + (actor.flightHeight ?? 8);
        actor.object.rotation.y = Math.atan2(direction.x, direction.z);
      }
      return true;
    }
    if (actor.dragonPhase === "circle") {
      actor.orbitAngle = (actor.orbitAngle ?? 0) + delta * 0.58;
      const angle = actor.orbitAngle;
      const radius = 8.5;
      actor.object.position.set(
        center.x + Math.cos(angle) * radius,
        groundHeightAt(center.x + Math.cos(angle) * radius, center.z + Math.sin(angle) * radius, actor.groundY) + (actor.flightHeight ?? 8) + Math.sin(angle * 2) * 0.65,
        center.z + Math.sin(angle) * radius,
      );
      actor.object.rotation.y = Math.atan2(-Math.sin(angle), Math.cos(angle));
      if (now >= (actor.phaseEndsAt ?? now + 1)) {
        actor.dragonPhase = "landing";
        actor.lifeState = "incursion";
        actor.landingStartY = actor.object.position.y;
        actor.phaseEndsAt = now + 3.5;
        const landing = navigationPoint("market-stall") ?? navigationPoint("well") ?? center;
        routeActor(actor, landing, true);
        switchAnimation(actor, "Walk");
      }
      return true;
    }
    if (actor.dragonPhase === "landing") {
      if (actor.moving) return false;
      actor.dragonPhase = "grounded";
      actor.lifeState = "roaming";
      actor.phaseEndsAt = now + 10 + randomFor(actor) * 6;
      actor.nextDecisionAt = now + 0.8;
      switchAnimation(actor, "Idle");
      return true;
    }
    if (actor.dragonPhase === "grounded") {
      if (now >= (actor.phaseEndsAt ?? now + 1)) {
        actor.dragonPhase = "fly-out";
        actor.lifeState = "flying";
        actor.flightHeight = 8.5;
        actor.moveSpeed = 5.5;
        const edge = farthestFrom(center);
        actor.flightDirection = edge.sub(actor.object.position).setY(0).normalize();
        actor.lifetimeEndsAt = now + 30;
        switchAnimation(actor, "Run");
        return true;
      }
      if (!actor.moving && now >= actor.nextDecisionAt) {
        const nearby = navigation?.points.filter((point) => point.distanceTo(actor.object.position) < 6) ?? [];
        const target = nearby[Math.floor(randomFor(actor) * Math.max(nearby.length, 1))] ?? center;
        routeActor(actor, target, true);
        actor.nextDecisionAt = now + 2.5 + randomFor(actor) * 2;
        switchAnimation(actor, "Walk");
      }
      return !actor.moving;
    }
    if (actor.dragonPhase === "fly-out" && actor.flightDirection) {
      actor.object.position.addScaledVector(actor.flightDirection, actor.moveSpeed * delta);
      actor.object.position.y = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY) + (actor.flightHeight ?? 8.5) + Math.sin(now * 7 + actor.phase) * 0.25;
      actor.object.rotation.y = Math.atan2(actor.flightDirection.x, actor.flightDirection.z);
      if (pathBounds && (
        actor.object.position.x < pathBounds.minX - 7 || actor.object.position.x > pathBounds.maxX + 7 ||
        actor.object.position.z < pathBounds.minZ - 7 || actor.object.position.z > pathBounds.maxZ + 7
      )) removeWorldActor(actor, undefined, now);
      return true;
    }
    return false;
  }

  function spawnWildlife(
    species: WildlifeKind,
    permanent = false,
    lifetimeSeconds = 0,
    position?: THREE.Vector3,
  ): Selectable {
    const labels: Record<WildlifeKind, { name: string; role: string; color: string }> = {
      cat: { name: "Marmalade", role: "Cat", color: "#c9965d" },
      rat: { name: `Rat ${wildlifeSerial + 1}`, role: "Rat", color: "#9a8979" },
      pigeon: { name: `Pigeon ${wildlifeSerial + 1}`, role: "Pigeon", color: "#8795a1" },
      chicken: { name: `Chicken ${wildlifeSerial + 1}`, role: "Chicken", color: "#ead7a1" },
      fox: { name: "Vixen", role: "Red fox", color: "#cc7549" },
      rabbit: { name: `Rabbit ${wildlifeSerial + 1}`, role: "Mountain hare", color: "#baa58e" },
      bear: { name: "Bramble", role: "Black bear", color: "#645449" },
      dragon: { name: "Emberwing", role: "Red dragon", color: "#bb5444" },
      stag: { name: "Rowan", role: "Spectral stag", color: "#9b998b" },
      crow: { name: `Crow ${wildlifeSerial + 1}`, role: "Crow bird", color: "#515c65" },
      butterfly: { name: `Butterfly ${wildlifeSerial + 1}`, role: "Butterfly", color: "#d88f79" },
    };
    const label = labels[species];
    const id = `wildlife-${species}-${++wildlifeSerial}`;
    const agent: Agent = {
      id,
      name: label.name,
      role: label.role,
      state: "idle",
      sessionId: id,
      kind: "pet",
      color: label.color,
      routine: species === "cat" ? "Stalking rats along the market lane" : `Wandering near the ${species}`,
    };
    const actor = createSceneActor(agent, {
      wildlife: species,
      permanent,
      lifeState: species === "bear" || species === "fox" ? "incursion" : species === "crow" || species === "dragon" || species === "butterfly" ? "flying" : "roaming",
      lifetimeSeconds,
      position,
    });
    if (species === "cat") catActor = actor;
    if (species === "fox") foxActor = actor;
    if (species === "bear") bearActor = actor;
    if (species === "dragon") dragonActor = actor;
    return actor;
  }

  function startWildlife() {
    if (wildlifeStarted || !navigation?.points.length) return;
    wildlifeStarted = true;
    const now = performance.now() / 1000;
    catActor = spawnWildlife("cat", true);
    for (let index = 0; index < 4; index += 1) spawnWildlife("chicken", true);
    for (let index = 0; index < 3; index += 1) spawnWildlife("rat", false, 120 + Math.random() * 50);
    for (let index = 0; index < 4; index += 1) spawnWildlife("pigeon", false, 70 + Math.random() * 40);
    nextRabbitAt = now + 7 + Math.random() * 4;
    nextFoxAt = now + 38 + Math.random() * 12;
    nextBearAt = now + 26 + Math.random() * 14;
    nextBirdAt = now + 12 + Math.random() * 15;
    nextButterflyAt = now + 18 + Math.random() * 20;
    nextStagAt = now + 48 + Math.random() * 28;
    nextDragonAt = now + 85 + Math.random() * 35;
    nextWildlifeThinkAt = now;
  }

  function beginBearIncursion() {
    if (bearActor || !navigation?.points.length) return false;
    const main = navigationPoint("house-two-story") ?? new THREE.Vector3();
    bearActor = spawnWildlife("bear", false, 95, edgeSpawnPosition(main, 2.2));
    bearActor.lifeState = "incursion";
    bearActor.moveSpeed = 0.92;
    switchAnimation(bearActor, "Walk");
    routeActor(bearActor, navigationPoint("market-stall") ?? main, true);
    nextBearAt = performance.now() / 1000 + 115 + Math.random() * 55;
    return true;
  }

  function triggerWildlife(trigger: WildlifeTrigger) {
    if (!wildlifeStarted || !navigation?.points.length) return false;
    if (trigger === "bear") return beginBearIncursion();
    if (trigger === "dragon") {
      if (dragonActor) return false;
      return Boolean(spawnDragonArrival());
    }
    if (trigger === "rats") {
      const count = [...entities.values()].filter((actor) => actor.wildlife === "rat").length;
      if (count >= 4) return false;
      for (let index = count; index < 4; index += 1) spawnWildlife("rat");
      return true;
    }
    const count = [...entities.values()].filter((actor) => actor.wildlife === "rabbit").length;
    if (count >= 3) return false;
    for (let index = count; index < 3; index += 1) spawnWildlife("rabbit");
    return true;
  }

  function spawnFlyBy(species: "crow" | "butterfly", altitude?: number) {
    if (!navigation?.points.length || !pathBounds) return;
    const bounds = pathBounds;
    const axis = Math.random() < 0.5 ? "x" : "z";
    const reverse = Math.random() < 0.5;
    const start = new THREE.Vector3(
      axis === "x" ? (reverse ? bounds.maxX + 4 : bounds.minX - 4) : bounds.minX + Math.random() * (bounds.maxX - bounds.minX),
      0,
      axis === "z" ? (reverse ? bounds.maxZ + 4 : bounds.minZ - 4) : bounds.minZ + Math.random() * (bounds.maxZ - bounds.minZ),
    );
    const end = start.clone();
    if (axis === "x") end.x = reverse ? bounds.minX - 5 : bounds.maxX + 5;
    else end.z = reverse ? bounds.minZ - 5 : bounds.maxZ + 5;
    const actor = spawnWildlife(species, false, 0, start);
    actor.lifeState = "flying";
    actor.flightDirection = end.sub(start).normalize();
    actor.flightHeight = altitude ?? (species === "butterfly" ? 1.6 : 4.2);
    actor.moveSpeed = species === "butterfly" ? 2.1 : 3.2;
    actor.lifetimeEndsAt = performance.now() / 1000 + 45;
    actor.object.position.y = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY) + actor.flightHeight;
    switchAnimation(actor, species === "butterfly" ? "Fly fast" : "Fly");
    return actor;
  }

  function spawnDragonArrival() {
    if (!navigation?.points.length || !pathBounds || dragonActor) return null;
    const center = navigationPoint("house-two-story") ?? navigationPoint("market-stall") ?? new THREE.Vector3();
    const angle = Math.random() * Math.PI * 2;
    const orbitTarget = center.clone().add(new THREE.Vector3(Math.cos(angle) * 8.5, 0, Math.sin(angle) * 8.5));
    const side = Math.floor(Math.random() * 4);
    const start = new THREE.Vector3(
      side === 0 ? pathBounds.minX - 8 : side === 1 ? pathBounds.maxX + 8 : center.x + (Math.random() - 0.5) * 18,
      0,
      side === 2 ? pathBounds.minZ - 8 : side === 3 ? pathBounds.maxZ + 8 : center.z + (Math.random() - 0.5) * 18,
    );
    const actor = spawnWildlife("dragon", false, 0, start);
    actor.dragonPhase = "approach";
    actor.orbitCenter = center.clone();
    actor.orbitAngle = angle;
    actor.flightHeight = 8;
    actor.flightTarget = orbitTarget;
    actor.flightDirection = orbitTarget.clone().sub(start).setY(0).normalize();
    actor.moveSpeed = 5.2;
    actor.lifeState = "flying";
    actor.object.position.y = groundHeightAt(start.x, start.z, actor.groundY) + (actor.flightHeight ?? 8);
    nextDragonAt = performance.now() / 1000 + 145 + Math.random() * 65;
    switchAnimation(actor, "Run");
    return actor;
  }

  function removeWorldActor(actor: Selectable, respawnAfter?: number, now = performance.now() / 1000) {
    if (actor.mixer) {
      actor.mixer.stopAllAction();
      mixers.delete(actor.mixer);
    }
    disposeActorExtras(actor);
    entityLayer.remove(actor.object);
    entities.delete(actor.id);
    if (actor.wildlife === "bear" && bearActor?.id === actor.id) {
      bearActor = null;
    }
    if (actor.wildlife === "fox" && foxActor?.id === actor.id) {
      foxActor = null;
      nextFoxAt = now + 12 + Math.random() * 8;
    }
    if (actor.wildlife === "cat" && catActor?.id === actor.id) catActor = null;
    if (actor.wildlife === "dragon" && dragonActor?.id === actor.id) dragonActor = null;
    if (actor.wildlife === "bear" || actor.wildlife === "dragon") updateWorldThreat();
    if (actor.wildlife && respawnAfter !== undefined) delayedRespawns[actor.wildlife].push(now + respawnAfter);
  }

  function processWildlifeRespawns(now: number) {
    const limits: Record<WildlifeKind, number> = {
      cat: 1, rat: 4, pigeon: 5, chicken: 4, fox: 1, rabbit: 3,
      bear: 1, dragon: 1, stag: 1, crow: 2, butterfly: 3,
    };
    (Object.keys(delayedRespawns) as WildlifeKind[]).forEach((species) => {
      let live = [...entities.values()].filter((actor) => actor.wildlife === species).length;
      const queue = delayedRespawns[species];
      for (let index = queue.length - 1; index >= 0 && live < limits[species]; index -= 1) {
        if (queue[index] > now) continue;
        queue.splice(index, 1);
        const permanent = species === "cat" || species === "chicken";
        const lifetime = species === "rat" ? 120 + Math.random() * 50
          : species === "pigeon" ? 70 + Math.random() * 40
            : species === "fox" ? 60
              : species === "stag" ? 42
                : 0;
        spawnWildlife(species, permanent, lifetime);
        live += 1;
      }
    });
  }

  function destroyActor(actor: Selectable, now: number) {
    if (actor.kind === "agent") return;
    const respawnAfter = 10 + Math.random() * 12;
    if (actor.worldActor && actor.wildlife) {
      removeWorldActor(actor, respawnAfter, now);
      return;
    }
    const respawnActor: Agent = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      state: "idle",
      sessionId: actor.sessionId,
      kind: actor.kind,
      color: actor.color,
      routine: actor.routine,
      villageId: actor.villageId,
      location: actor.location,
      branch: actor.branch,
    };
    if (actor.mixer) {
      actor.mixer.stopAllAction();
      mixers.delete(actor.mixer);
    }
    disposeActorExtras(actor);
    entityLayer.remove(actor.object);
    entities.delete(actor.id);
    civilianRespawns.set(actor.id, { at: now + respawnAfter, actor: respawnActor });
  }

  function farthestFrom(point: THREE.Vector3) {
    if (!navigation?.points.length) return point.clone();
    return navigation.points.reduce((farthest, candidate) =>
      candidate.distanceToSquared(point) > farthest.distanceToSquared(point) ? candidate : farthest,
    navigation.points[0]).clone();
  }

  function edgeSpawnPosition(center: THREE.Vector3, spacing: number) {
    if (!navigation?.points.length) return center.clone();
    let best = navigation.points[0];
    let bestScore = -Infinity;
    for (const point of navigation.points) {
      const nearest = [...entities.values()].reduce((distance, actor) =>
        Math.min(distance, actor.object.position.distanceTo(point)), Infinity);
      const score = point.distanceTo(center) + Math.min(nearest, spacing * 2) * 2;
      if (nearest >= spacing && score > bestScore) {
        best = point;
        bestScore = score;
      }
    }
    return best.clone();
  }

  function fleeFrom(actor: Selectable, threat: Selectable, now: number, fly = false) {
    if (actor.lifeState === "flying" && actor.threatId === threat.id) return;
    const takeFlight = fly || actor.lifeState === "flying";
    actor.lifeState = takeFlight ? "flying" : "fleeing";
    actor.threatId = threat.id;
    if (takeFlight) {
      const direction = actor.object.position.clone().sub(threat.object.position);
      direction.y = 0;
      if (direction.lengthSq() < 0.01) direction.set(randomFor(actor) - 0.5, 0, randomFor(actor) - 0.5);
      actor.flightDirection = direction.normalize();
      actor.flightHeight = 1.15 + randomFor(actor) * 0.8;
      actor.moveSpeed = 3.3;
      actor.lifetimeEndsAt = now + 5 + randomFor(actor) * 3;
      actor.object.position.y = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY) + actor.flightHeight;
      switchAnimation(actor, "Run");
      return;
    }
    const safeDistance = threat.wildlife === "dragon" ? 12 : threat.wildlife === "bear" ? 9 : 7;
    if (groundDistance(actor.object.position, threat.object.position) >= safeDistance) {
      actor.moving = false;
      actor.goal = null;
      actor.route = [];
      switchAnimation(actor, "Idle");
      return;
    }
    const safe = escapeDestination(actor.object.position, threat.object.position, navigation?.points ?? []);
    if (!safe) {
      actor.moving = false;
      actor.goal = null;
      switchAnimation(actor, "Idle");
      return;
    }
    actor.goal = safe;
    actor.route = [safe];
    actor.routeIndex = 0;
    actor.moving = true;
    actor.moveSpeed = 2.5;
    switchAnimation(actor, "Run");
  }

  function updateWorldThreat() {
    const dragonIsOverhead = Boolean(dragonActor && dragonActor.dragonPhase !== "fly-out");
    const bearIsNearby = Boolean(bearActor && bearActor.lifeState !== "exiting");
    const nextKind = dragonIsOverhead ? "dragon" : bearIsNearby ? "bear" : null;
    const active = nextKind !== null;
    if (active === worldThreatActive && nextKind === worldThreatKind) return;
    const wasActive = worldThreatActive;
    worldThreatActive = active;
    worldThreatKind = nextKind;
    if (active !== wasActive) onWorldThreatChange(active);
    defendersEngagedAt = 0;
    if (active && !wasActive) {
      for (let index = 0; index < 3; index += 1) {
        const id = `village-soldier-${index}`;
        const soldier = createSceneActor({ id, sessionId: id, name: `Guard ${index + 1}`, role: "Village soldier", state: "idle", kind: "villager", color: "#8192a4" });
        soldier.soldier = true;
        const sword = new THREE.Group();
        sword.position.set(0.45, 0.95, 0.3);
        box(sword, [0.1, 0.8, 0.08], [0, 0.4, 0], mat(0xdce5e7));
        box(sword, [0.35, 0.08, 0.12], [0, 0.05, 0], mat(palette.gold));
        soldier.object.add(sword);
        soldier.sword = sword;
      }
    } else if (!active) {
      [...entities.values()].filter((actor) => actor.soldier).forEach((actor) => {
        if (actor.mixer) {
          actor.mixer.stopAllAction();
          mixers.delete(actor.mixer);
        }
        disposeActorExtras(actor);
        entityLayer.remove(actor.object);
        entities.delete(actor.id);
      });
    }
  }

  function simulateWildlife(now: number) {
    if (!wildlifeStarted || !navigation?.points.length || now < nextWildlifeThinkAt) return;
    nextWildlifeThinkAt = now + 0.35;
    [...civilianRespawns].forEach(([id, respawn]) => {
      if (now < respawn.at) return;
      civilianRespawns.delete(id);
      if (!entities.has(id)) createSceneActor(respawn.actor);
    });
    processWildlifeRespawns(now);
    const animals = [...entities.values()].filter((actor) => actor.worldActor);
    const main = navigationPoint("house-two-story") ?? new THREE.Vector3();
    if (![...entities.values()].some((actor) => actor.wildlife === "rabbit") && now >= nextRabbitAt) {
      for (let index = 0; index < 3; index += 1) spawnWildlife("rabbit", false, 0);
      nextRabbitAt = now + 55 + Math.random() * 25;
    }
    if (!foxActor && now >= nextFoxAt) {
      const edge = edgeSpawnPosition(main, 1.2);
      foxActor = spawnWildlife("fox", false, 60, edge);
      foxActor.lifeState = "hunting";
      const firstRabbit = [...entities.values()].find((actor) => actor.wildlife === "rabbit");
      routeActor(foxActor, firstRabbit?.object.position ?? navigationPoint("market-stall") ?? main, true);
      nextFoxAt = now + 85 + Math.random() * 40;
    }
    if (!bearActor && now >= nextBearAt) {
      beginBearIncursion();
      nextBearAt = now + 115 + Math.random() * 55;
    }
    if (now >= nextBirdAt) {
      const flock = 1 + Math.floor(Math.random() * 3);
      for (let index = 0; index < flock; index += 1) spawnFlyBy("crow", 4 + Math.random() * 3);
      nextBirdAt = now + 28 + Math.random() * 36;
    }
    if (!animals.some((actor) => actor.wildlife === "stag") && now >= nextStagAt) {
      const stag = spawnWildlife("stag", false, 42, edgeSpawnPosition(main, 1.8));
      stag.lifeState = "roaming";
      nextStagAt = now + 95 + Math.random() * 55;
    }
    if (now >= nextDragonAt) {
      spawnDragonArrival();
      nextDragonAt = now + 145 + Math.random() * 65;
    }
    if (now >= nextButterflyAt) {
      spawnFlyBy("butterfly", 1.2 + Math.random());
      nextButterflyAt = now + 35 + Math.random() * 35;
    }

    const currentAnimals = [...entities.values()].filter((actor) => actor.worldActor);
    const cat = currentAnimals.find((actor) => actor.wildlife === "cat");
    const bear = bearActor;
    const fox = foxActor;
    const currentRats = currentAnimals.filter((actor) => actor.wildlife === "rat");
    const currentRabbits = currentAnimals.filter((actor) => actor.wildlife === "rabbit");
    if (cat) {
      currentRats.forEach((rat) => fleeFrom(rat, cat, now));
    }
    if (cat && currentRats.length && now >= (cat.digestUntil ?? 0) && cat.lifeState !== "fleeing") {
      const prey = currentRats.sort((a, b) => groundDistance(a.object.position, cat.object.position) - groundDistance(b.object.position, cat.object.position))[0];
      const distance = groundDistance(prey.object.position, cat.object.position);
      if (distance < 1.25) {
        removeWorldActor(prey, 18 + Math.random() * 22, now);
        cat.lifeState = "roaming";
        cat.preyId = undefined;
        cat.digestUntil = now + 4;
        cat.moving = false;
        cat.goal = null;
        cat.route = [];
        cat.nextDecisionAt = cat.digestUntil;
        switchAnimation(cat, "Lounge");
      } else if (cat.preyId !== prey.id || !cat.goal || groundDistance(cat.goal, prey.object.position) > 1) {
        cat.lifeState = "hunting";
        cat.preyId = prey.id;
        cat.goal = prey.object.position.clone();
        cat.route = [cat.goal];
        cat.routeIndex = 0;
        cat.moving = true;
        cat.moveSpeed = 3.4;
        switchAnimation(cat, "Run");
      }
    } else if (cat && !currentRats.length && cat.lifeState === "hunting") {
      cat.lifeState = "roaming";
      cat.preyId = undefined;
      cat.moving = false;
    }

    if (fox && fox.lifeState !== "exiting") {
      currentRabbits.forEach((rabbit) => fleeFrom(rabbit, fox, now));
      const prey = currentRabbits.sort((a, b) => groundDistance(a.object.position, fox.object.position) - groundDistance(b.object.position, fox.object.position))[0];
      if (prey) {
        const distance = groundDistance(prey.object.position, fox.object.position);
        if (distance < 1.25) {
          removeWorldActor(prey, 18 + Math.random() * 16, now);
          nextRabbitAt = Math.min(nextRabbitAt, now + 24 + Math.random() * 18);
          fox.lifeState = "exiting";
          fox.preyId = undefined;
          fox.lifetimeEndsAt = now + 42;
          routeActor(fox, farthestFrom(main), true);
        } else {
          if (fox.preyId !== prey.id || !fox.goal || groundDistance(fox.goal, prey.object.position) > 1) {
            fox.lifeState = "hunting";
            fox.preyId = prey.id;
            fox.goal = prey.object.position.clone();
            fox.route = [fox.goal];
            fox.routeIndex = 0;
            fox.moving = true;
            fox.moveSpeed = 3.4;
            switchAnimation(fox, "Run");
          }
        }
      }
    } else if (fox && !fox.moving) {
      removeWorldActor(fox, undefined, now);
    }

    if (bear && bear.lifeState === "incursion" && (bear.object.position.distanceTo(main) < 4 || now - bear.bornAt > 30)) {
      bear.lifeState = "exiting";
      bear.lifetimeEndsAt = now + 40;
      routeActor(bear, farthestFrom(main), true);
    } else if (bear && bear.lifeState === "incursion" && !bear.moving && now >= bear.nextDecisionAt) {
      const paths = navigation.points.filter((point) => point.distanceTo(main) < 13);
      const destination = paths[Math.floor(randomFor(bear) * Math.max(paths.length, 1))] ?? main;
      routeActor(bear, destination, true);
      bear.nextDecisionAt = now + 2.5 + randomFor(bear) * 3;
    }

    const activeThreat = worldThreatKind === "dragon" ? dragonActor : worldThreatKind === "bear" ? bear : null;
    if (activeThreat && worldThreatActive) {
      currentAnimals.forEach((animal) => {
        if (animal.id === activeThreat.id || animal.wildlife === "bear" || animal.wildlife === "dragon") return;
        const shouldFly = animal.lifeState === "flying" || animal.wildlife === "pigeon" && worldThreatKind === "dragon";
        fleeFrom(animal, activeThreat, now, shouldFly);
      });
      entities.forEach((actor) => {
        if (actor.worldActor || actor.kind === "agent" || actor.soldier) return;
        fleeFrom(actor, activeThreat, now);
      });
    } else {
      entities.forEach((actor) => {
        if (actor.lifeState !== "fleeing" || (!actor.threatId?.startsWith("wildlife-bear-") && !actor.threatId?.startsWith("wildlife-dragon-"))) return;
        actor.lifeState = "roaming";
        actor.threatId = undefined;
        actor.moveSpeed = actor.kind === "villager" ? 0.85 : 1.15;
        const home = actor.homePosition ?? navigationPoint("house-two-story") ?? new THREE.Vector3();
        routeActor(actor, home, true);
      });
    }

    if (activeThreat && worldThreatActive) {
      const soldiers = [...entities.values()].filter((actor) => actor.soldier);
      let engaged = false;
      soldiers.forEach((soldier) => {
        const distance = groundDistance(soldier.object.position, activeThreat.object.position);
        soldier.fighting = distance < 3.8;
        if (distance < 3.8) {
          engaged = true;
          soldier.moving = false;
          soldier.goal = null;
          soldier.object.rotation.y = Math.atan2(activeThreat.object.position.x - soldier.object.position.x, activeThreat.object.position.z - soldier.object.position.z);
          switchAnimation(soldier, "Run");
        } else if (!soldier.goal || groundDistance(soldier.goal, activeThreat.object.position) > 2) {
          routeActor(soldier, activeThreat.object.position, true, activeThreat.id);
        }
      });
      if (engaged && !defendersEngagedAt) defendersEngagedAt = now;
      if (defendersEngagedAt && now - defendersEngagedAt > 8) {
        if (activeThreat.wildlife === "bear") {
          activeThreat.lifeState = "exiting";
          routeActor(activeThreat, farthestFrom(main), true);
        } else {
          activeThreat.dragonPhase = "fly-out";
          activeThreat.lifeState = "flying";
          activeThreat.flightHeight = 8.5;
          activeThreat.moveSpeed = 5.5;
          activeThreat.flightDirection = farthestFrom(main).sub(activeThreat.object.position).setY(0).normalize();
          activeThreat.lifetimeEndsAt = now + 30;
          switchAnimation(activeThreat, "Run");
        }
        updateWorldThreat();
      }
    }

    const physicalThreats = [
      bear && (bear.lifeState === "incursion" || bear.lifeState === "exiting") ? bear : null,
      dragonActor && (dragonActor.dragonPhase === "grounded" || dragonActor.dragonPhase === "landing") ? dragonActor : null,
    ].filter((actor): actor is Selectable => actor !== null);
    for (const attacker of physicalThreats) {
      const victim = [...entities.values()].find((target) => {
        if (target.id === attacker.id || target.kind === "agent" || target.soldier ||
            target.wildlife === "bear" || target.wildlife === "dragon" ||
            target.lifeState === "flying") return false;
        const contactDistance = Math.max(actorSpacing(attacker), actorSpacing(target)) + 0.12;
        return attacker.object.position.distanceTo(target.object.position) < contactDistance;
      });
      if (victim) {
        attacker.preyId = victim.id;
        switchAnimation(attacker, attacker.wildlife === "dragon" ? "FireBreath" : "Run");
        destroyActor(victim, now);
      }
    }

    entities.forEach((actor) => {
      if (actor.lifeState !== "fleeing") return;
      if (actor.threatId && !entities.has(actor.threatId)) {
        actor.lifeState = "roaming";
        actor.threatId = undefined;
        actor.nextDecisionAt = now;
      }
    });

    currentAnimals.forEach((actor) => {
      if (actor.lifetimeEndsAt && now >= actor.lifetimeEndsAt) {
        if (actor.wildlife === "rat" && !actor.permanent) removeWorldActor(actor, 8 + Math.random() * 14, now);
        else if (actor.wildlife === "pigeon") removeWorldActor(actor, 12 + Math.random() * 20, now);
        else if (actor.wildlife === "rabbit") removeWorldActor(actor, 12 + Math.random() * 20, now);
        else if (actor.wildlife === "bear" || actor.wildlife === "fox" || actor.wildlife === "stag") removeWorldActor(actor, undefined, now);
        else if (actor.wildlife === "crow" || actor.wildlife === "dragon" || actor.wildlife === "butterfly") removeWorldActor(actor, undefined, now);
      }
    });
    updateWorldThreat();
  }

  function resolveActorCollisions() {
    const actors = [...entities.values()];
    for (let pass = 0; pass < 3; pass += 1) {
      for (let left = 0; left < actors.length; left += 1) {
        const a = actors[left];
        for (let right = left + 1; right < actors.length; right += 1) {
          const b = actors[right];
          if (a.preyId === b.id || b.preyId === a.id ||
              a.threatId === b.id || b.threatId === a.id) continue;
          const minimum = Math.max(actorSpacing(a), actorSpacing(b));
          if (Math.abs(a.object.position.y - b.object.position.y) > minimum * 0.72) continue;
          const offset = new THREE.Vector3(a.object.position.x - b.object.position.x, 0, a.object.position.z - b.object.position.z);
          const distance = offset.length();
          if (distance >= minimum) continue;
          if (distance < 0.001) {
            const angle = (seedFor(a.id) ^ seedFor(b.id)) % 360 * Math.PI / 180;
            offset.set(Math.cos(angle), 0, Math.sin(angle));
          } else {
            offset.multiplyScalar(1 / distance);
          }
          const overlap = minimum - distance + 0.03;
          if (a.moving && b.moving) {
            a.object.position.addScaledVector(offset, overlap * 0.5);
            b.object.position.addScaledVector(offset, -overlap * 0.5);
          } else if (a.moving) {
            a.object.position.addScaledVector(offset, overlap);
          } else if (b.moving) {
            b.object.position.addScaledVector(offset, -overlap);
          } else {
            a.object.position.addScaledVector(offset, overlap * 0.5);
            b.object.position.addScaledVector(offset, -overlap * 0.5);
          }
          for (const actor of [a, b]) {
            actor.groundY = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY);
            actor.object.position.y = actor.groundY;
          }
        }
      }
    }
  }

  function createSceneActor(
    agent: Agent,
    options: {
      wildlife?: WildlifeKind;
      permanent?: boolean;
      lifeState?: ActorMode;
      lifetimeSeconds?: number;
      position?: THREE.Vector3;
    } = {},
  ): Selectable {
    const position = options.position?.clone() ?? chooseSpawnPosition(agent);
    position.y = groundHeightAt(position.x, position.z, position.y);
    const actor: Selectable = {
      ...agent,
      object: new THREE.Group(),
      origin: position.clone(),
      phase: 0,
      mixer: null,
      clips: [],
      animationName: "",
      randomState: (seedFor(agent.id) ^ sceneSeed) >>> 0 || 1,
      route: [],
      routeIndex: 0,
      goal: null,
      moving: false,
      nextDecisionAt: performance.now() / 1000 + Math.random() * 4,
      behaviorMode: "",
      moveSpeed: agent.kind === "pet" ? 1.15 : agent.kind === "villager" ? 0.85 : 0.9,
      wildlife: options.wildlife,
      worldActor: Boolean(options.wildlife),
      permanent: options.permanent,
      lifeState: options.lifeState ?? (options.wildlife ? "roaming" : undefined),
      lifetimeEndsAt: options.lifetimeSeconds ? performance.now() / 1000 + options.lifetimeSeconds : undefined,
      homePosition: primaryInterest(agent) ?? position.clone(),
      bornAt: performance.now() / 1000,
      groundY: position.y,
      nextGroundCheckAt: 0,
    };
    actor.phase = randomFor(actor) * Math.PI * 2;
    const object = makeEntity(actor, position, (mixer, clips) => {
      actor.mixer = mixer;
      actor.clips = clips;
      if (mixer) mixers.add(mixer);
      if (actor.kind === "agent") {
        actor.behaviorMode = "";
        updateAgentBehavior(actor);
      } else if (actor.lifeState === "flying") {
        switchAnimation(actor, actor.wildlife === "dragon" ? "Run" : "Fly");
      } else if (actor.moving) {
        switchAnimation(actor, actor.lifeState === "fleeing" || actor.lifeState === "hunting" || actor.soldier ? "Run" : "Walk");
      } else {
        switchIdleAnimation(actor);
      }
    });
    entityLayer.add(object);
    actor.object = object;
    if (actor.kind === "agent") {
      const magic = new THREE.Group();
      const material = new THREE.MeshBasicMaterial({ color: 0xc69aff });
      for (let index = 0; index < 5; index += 1) {
        const spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), material);
        const angle = index * Math.PI * 2 / 5;
        spark.position.set(Math.cos(angle) * 0.8, 0.6 + index * 0.22, Math.sin(angle) * 0.8);
        magic.add(spark);
      }
      magic.visible = false;
      actor.magic = magic;
      object.add(magic);
      updateAgentBehavior(actor);
    }
    entities.set(actor.id, actor);
    return actor;
  }

  const animate = () => {
    frame = requestAnimationFrame(animate);
    controls.update();
    if (currentMode === "follow" && currentSelected) {
      const targetEntity = entities.get(currentSelected);
      if (targetEntity) {
        const target = targetEntity.object.position;
        controls.target.lerp(new THREE.Vector3(target.x, 0.9, target.z), 0.075);
      }
    }
    const delta = clock.getDelta();
    mixers.forEach((mixer) => mixer.update(delta * playbackSpeed));
    windmillRotors.forEach((rotor) => { rotor.rotation.z += delta * playbackSpeed * 0.48; });
    const now = performance.now() / 1000;
    entities.forEach((actor) => {
      if (actor.magic?.visible) actor.magic.rotation.y += delta * 2;
      if (actor.sword) actor.sword.rotation.x = actor.fighting ? Math.sin(now * 9 + actor.phase) * 1.1 : 0;
      if (actor.kind === "agent") {
        const model = actor.object.children.find((child) => child !== actor.statusBubble && child !== actor.magic);
        if (model) model.rotation.z = !actor.moving && ["working", "tool", "skill"].includes(actor.behaviorMode)
          ? Math.sin(now * 5 + actor.phase) * 0.1 : 0;
      }
      if (actor.wildlife === "dragon" && actor.dragonPhase &&
          advanceDragon(actor, now, delta * playbackSpeed)) return;
      if (actor.lifeState === "flying" && actor.flightDirection) {
        actor.object.position.addScaledVector(actor.flightDirection, actor.moveSpeed * delta * playbackSpeed);
        actor.groundY = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY);
        actor.object.position.y = actor.groundY + (actor.flightHeight ?? 2) + Math.sin(now * 8 + actor.phase) * 0.18;
        actor.object.rotation.y = Math.atan2(actor.flightDirection.x, actor.flightDirection.z);
        if (pathBounds && (
          actor.object.position.x < pathBounds.minX - 7 || actor.object.position.x > pathBounds.maxX + 7 ||
          actor.object.position.z < pathBounds.minZ - 7 || actor.object.position.z > pathBounds.maxZ + 7
        )) {
          removeWorldActor(actor, actor.wildlife === "pigeon" ? 12 + Math.random() * 20 : undefined, now);
        }
        return;
      }
      if (!actor.soldier && !actor.moving && now >= actor.nextDecisionAt &&
          (actor.kind === "agent" ? actor.behaviorMode === "idle" : !actor.worldActor || actor.lifeState === "roaming") &&
          now >= (actor.digestUntil ?? 0)) chooseNpcDestination(actor);
      if (actor.moving) {
        const waypoint = actor.route[Math.min(actor.routeIndex, actor.route.length - 1)];
        if (waypoint) {
          const direction = waypoint.clone().sub(actor.object.position);
          direction.y = 0;
          for (const other of entities.values()) {
            if (other.id === actor.id) continue;
            if (actor.preyId === other.id || other.preyId === actor.id) continue;
            const separation = actor.object.position.clone().sub(other.object.position);
            separation.y = 0;
            const distance = separation.length();
            const keepApart = Math.max(actorSpacing(actor), actorSpacing(other));
            if (distance > 0.001 && distance < keepApart) {
              direction.add(separation.normalize().multiplyScalar((keepApart - distance) * 1.65));
            }
          }
          if (actor.lifeState === "fleeing" && actor.threatId) {
            const threat = entities.get(actor.threatId);
            if (threat) {
              const away = actor.object.position.clone().sub(threat.object.position).setY(0);
              if (away.lengthSq() > 0.001 && direction.dot(away) <= 0) direction.copy(away);
            }
          }
          if (direction.length() < 0.001 || actor.object.position.distanceTo(waypoint) < 0.28) {
            actor.routeIndex += 1;
            if (actor.routeIndex >= actor.route.length) {
              actor.moving = false;
              actor.goal = null;
              actor.nextDecisionAt = now + 1.5 + randomFor(actor) * 4.5;
              if (actor.kind !== "agent") {
                const shouldRun = actor.lifeState === "fleeing" ||
                  actor.lifeState === "hunting" || actor.soldier;
                switchAnimation(actor, shouldRun ? "Run" : randomFor(actor) < 0.62 ? "Idle" : "Walk");
              } else switchAnimation(actor, "Idle");
            }
          } else {
            direction.normalize();
            actor.object.position.addScaledVector(direction, actor.moveSpeed * delta * playbackSpeed);
            if (now >= actor.nextGroundCheckAt) {
              actor.groundY = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY);
              actor.nextGroundCheckAt = now + 0.08;
            }
            if (actor.wildlife === "dragon" && actor.dragonPhase === "landing") {
              const progress = THREE.MathUtils.clamp(1 - ((actor.phaseEndsAt ?? now) - now) / 3.5, 0, 1);
              actor.object.position.y = actor.groundY + ((actor.landingStartY ?? actor.groundY + 8) - actor.groundY) * (1 - progress);
            } else {
              actor.object.position.y = actor.wildlife === "rabbit"
                ? actor.groundY + Math.max(0, Math.sin(now * 10 + actor.phase)) * 0.18
                : actor.groundY + Math.sin(now * 4 + actor.phase) * 0.018;
            }
            actor.object.rotation.y = Math.atan2(direction.x, direction.z);
          }
        }
      } else {
        if (now >= actor.nextGroundCheckAt) {
          actor.groundY = groundHeightAt(actor.object.position.x, actor.object.position.z, actor.groundY);
          actor.nextGroundCheckAt = now + 0.08;
        }
        actor.object.position.y = actor.groundY + Math.sin(now * 2 + actor.phase) * 0.025;
      }
    });
    simulateWildlife(now);
    resolveActorCollisions();
    renderer.render(scene, camera);
  };
  const clock = new THREE.Clock();
  animate();

  return {
    resize,
    update: (agents, selectedId, mode, underAttack) => {
      currentSelected = selectedId;
      currentMode = mode;
      void underAttack;
      const visibleAgents = agents.filter(visibleInVillage);
      const ids = new Set(visibleAgents.map((agent) => agent.id));
      entities.forEach(({ object }, id) => {
        const existingActor = entities.get(id);
        if (!ids.has(id) && !existingActor?.worldActor && !existingActor?.soldier) {
          const removed = entities.get(id);
          if (removed?.mixer) {
            removed.mixer.stopAllAction();
            mixers.delete(removed.mixer);
          }
          if (removed) disposeActorExtras(removed);
          entityLayer.remove(object);
          entities.delete(id);
        }
      });
      visibleAgents.forEach((agent) => {
        const casualty = civilianRespawns.get(agent.id);
        if (casualty && performance.now() / 1000 < casualty.at) return;
        if (casualty) civilianRespawns.delete(agent.id);
        const existing = entities.get(agent.id);
        if (existing) {
          existing.state = agent.state;
          existing.permission = agent.permission;
          existing.toolName = agent.toolName;
          if (existing.kind === "agent") updateAgentBehavior(existing);
          return;
        }
        createSceneActor(agent);
      });
    },
    triggerWildlife,
    setPlaybackSpeed: (speed) => {
      playbackSpeed = speed;
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", onPointer);
      controls.dispose();
      mixers.forEach((mixer) => mixer.stopAllAction());
      mixers.clear();
      entities.forEach(disposeActorExtras);
      renderer.dispose();
      scene.clear();
    },
  };
}

import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor, WildlifeKind } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { Combat } from "./Combat";
import type { WorldContext } from "./context";
import type { DragonController } from "./Dragon";
import type { Phase } from "./DayNight";
import { habitatFor } from "./habitat";
import { NightWatch } from "./NightWatch";
import { SCREAM_GAP, screamCue, shouldVillagerScream } from "./screams";

export type WildlifeTrigger = "bear" | "dragon" | "rabbits" | "rats" | "santa" | "sleigh";

/** Creatures that sleep at night: they fade away at dusk and return at dawn (or never, for visitors). */
const DAY_ONLY: ReadonlySet<WildlifeKind> = new Set(["cat", "rat", "pigeon", "chicken", "stag", "crow", "butterfly", "bear", "dragon", "santa"]);
const RETURNS_AT_DAWN: ReadonlySet<WildlifeKind> = new Set(["cat", "rat", "pigeon", "chicken"]);

const LABELS: Record<WildlifeKind, { name: (n: number) => string; role: string; color: string }> = {
  cat: { name: () => "Marmalade", role: "Cat", color: "#c9965d" },
  rat: { name: (n) => `Rat ${n}`, role: "Rat", color: "#9a8979" },
  pigeon: { name: (n) => `Pigeon ${n}`, role: "Pigeon", color: "#8795a1" },
  chicken: { name: (n) => `Chicken ${n}`, role: "Chicken", color: "#ead7a1" },
  fox: { name: () => "Vixen", role: "Red fox", color: "#cc7549" },
  rabbit: { name: (n) => `Rabbit ${n}`, role: "Mountain hare", color: "#baa58e" },
  bear: { name: () => "Bramble", role: "Black bear", color: "#645449" },
  dragon: { name: () => "Emberwing", role: "Red dragon", color: "#bb5444" },
  stag: { name: () => "Rowan", role: "Spectral stag", color: "#9b998b" },
  crow: { name: (n) => `Crow ${n}`, role: "Crow bird", color: "#515c65" },
  butterfly: { name: (n) => `Butterfly ${n}`, role: "Butterfly", color: "#d88f79" },
  dog: { name: () => "Biscuit", role: "Farm dog", color: "#b48a5a" },
  owl: { name: (n) => `Owl ${n}`, role: "Owl", color: "#9a8467" },
  santa: { name: () => "Santa Claus", role: "Father Christmas", color: "#c0392b" },
};

const LIMITS: Record<WildlifeKind, number> = {
  cat: 1, rat: 4, pigeon: 5, chicken: 4, fox: 1, rabbit: 3, bear: 1, dragon: 1, stag: 1, crow: 2, butterfly: 3, dog: 1, owl: 2, santa: 1,
};

const groundDistance = (a: Actor, b: Actor) =>
  Math.hypot(a.object.position.x - b.object.position.x, a.object.position.z - b.object.position.z);

export class Ecology {
  started = false;
  threat: Actor | null = null;
  private serial = 0;
  private nextThinkAt = 0;
  private next: Record<"rabbit" | "fox" | "bear" | "bird" | "butterfly" | "stag" | "dragon" | "owl" | "santa" | "sleigh", number> = {
    rabbit: 0, fox: 0, bear: 0, bird: 0, butterfly: 0, stag: 0, dragon: 0, owl: 0, santa: Infinity, sleigh: Infinity,
  };
  private readonly delayed: Record<WildlifeKind, number[]> = {
    cat: [], rat: [], pigeon: [], chicken: [], fox: [], rabbit: [], bear: [], dragon: [], stag: [], crow: [], butterfly: [],
    dog: [], owl: [], santa: [],
  };
  private nextBearGrowlAt = 0;
  private nextMeowAt = 0;
  /** When each running villager screams next, and when anyone last did. */
  private readonly screamAt = new Map<string, number>();
  private lastScreamAt = -Infinity;
  private nextCluckAt = 0;
  private nextChirpAt = 0;
  private nextOwlHootAt = 0;
  private nextHowlAt = 0;
  private maxRadius = 20;
  phase: Phase = "day";
  snowy = false;
  private readonly nightWatch: NightWatch;

  constructor(
    private readonly ctx: WorldContext,
    private readonly combat: Combat,
    private readonly dragonController: DragonController,
    private readonly onThreatChange: (active: boolean, kind: "bear" | "dragon" | null) => void,
  ) {
    this.nightWatch = new NightWatch(ctx);
  }

  get guardsOnDuty() {
    return this.nightWatch.count;
  }

  private all(kind?: WildlifeKind): Actor[] {
    return [...this.ctx.actors.values()].filter((actor) => actor.worldActor && (!kind || actor.wildlife === kind));
  }

  private one(kind: WildlifeKind): Actor | null {
    return this.all(kind)[0] ?? null;
  }

  start() {
    if (this.started) return;
    this.started = true;
    const { ctx } = this;
    const now = ctx.now();
    this.maxRadius = Math.max(8, ...ctx.nav.rimCells(0.4).map((point) => Math.hypot(point.x - ctx.center.x, point.z - ctx.center.z)));
    this.spawn("dog", { permanent: true });
    this.spawn("cat", { permanent: true });
    for (let index = 0; index < 4; index += 1) this.spawn("chicken", { permanent: true });
    for (let index = 0; index < 3; index += 1) this.spawn("rat", { lifetime: 120 + ctx.random() * 50 });
    for (let index = 0; index < 4; index += 1) this.spawn("pigeon", { lifetime: 70 + ctx.random() * 40 });
    this.next.rabbit = now + 7 + ctx.random() * 4;
    this.next.fox = now + 38 + ctx.random() * 12;
    this.next.bear = now + 26 + ctx.random() * 14;
    this.next.bird = now + 12 + ctx.random() * 15;
    this.next.butterfly = now + 18 + ctx.random() * 20;
    this.next.stag = now + 48 + ctx.random() * 28;
    this.next.dragon = now + 85 + ctx.random() * 35;
    this.nextMeowAt = now + 20 + ctx.random() * 30;
    this.nextCluckAt = now + 25 + ctx.random() * 35;
    this.nextChirpAt = now + 10 + ctx.random() * 20;
    this.nextThinkAt = now;
  }

  spawn(kind: WildlifeKind, options: { permanent?: boolean; lifetime?: number; position?: Vec2; mode?: Actor["mode"]; airborne?: boolean; fadeIn?: boolean } = {}): Actor {
    const { ctx } = this;
    const label = LABELS[kind];
    const number = ++this.serial;
    const id = `wildlife-${kind}-${number}`;
    const agent: Agent = {
      id, name: label.name(number), role: kind === "owl" && this.snowy ? "Snowy owl" : label.role, state: "idle", sessionId: id, kind: "pet", color: label.color,
      routine: kind === "cat" ? "Stalking rats along the market lane" : `Wandering near the ${kind}`,
    };
    const mode = options.mode ?? (kind === "bear" || kind === "fox" ? "incursion" : kind === "crow" || kind === "butterfly" || kind === "owl" ? "flying" : "roaming");
    const actor = ctx.spawn(agent, { wildlife: kind, permanent: options.permanent, lifetime: options.lifetime, position: options.position, mode, airborne: options.airborne, fadeIn: options.fadeIn });
    if (kind === "bear") actor.hp = actor.maxHp = 120;
    return actor;
  }

  trigger(kind: WildlifeTrigger): boolean {
    if (!this.started) return false;
    if (kind === "bear") return this.beginBear();
    if (kind === "dragon") return this.beginDragon();
    if (kind === "santa") return this.beginSanta();
    if (kind === "sleigh") return this.beginSleigh(true);
    if (kind === "rats") {
      const count = this.all("rat").length;
      if (count >= 4) return false;
      for (let index = count; index < 4; index += 1) this.spawnEntering("rat");
      return true;
    }
    const count = this.all("rabbit").length;
    if (count >= 3) return false;
    for (let index = count; index < 3; index += 1) this.spawnEntering("rabbit");
    return true;
  }

  private spawnEntering(kind: WildlifeKind, lifetime = 0): Actor | null {
    const { ctx } = this;
    const radius = kind === "bear" ? 0.62 : kind === "stag" || kind === "santa" ? 0.45 : kind === "fox" ? 0.28 : 0.2;
    const position = ctx.rimEntry(radius);
    if (!position) return null;
    const actor = this.spawn(kind, { position, lifetime, fadeIn: kind === "santa" });
    const filter = habitatFor(ctx, actor, this.maxRadius);
    const target = ctx.nav.randomCell(() => ctx.random(), radius, filter) ?? ctx.center;
    ctx.loco.route(actor, target, { speed: "walk" });
    return actor;
  }

  private beginBear(): boolean {
    const { ctx } = this;
    if (this.phase === "night" || this.one("bear")) return false;
    const entry = ctx.rimEntry(0.62, ctx.landmark("watchtower") ?? ctx.center);
    if (!entry) return false;
    const bear = this.spawn("bear", { position: entry, lifetime: 95 });
    bear.mode = "incursion";
    const target = ctx.landmark("market-stall") ?? ctx.center;
    ctx.loco.route(bear, target, { speed: bear.species.walk });
    ctx.sound("growl", entry);
    this.nextBearGrowlAt = ctx.now() + 12 + ctx.random() * 10;
    this.next.bear = ctx.now() + 115 + ctx.random() * 55;
    return true;
  }

  private beginDragon(): boolean {
    const { ctx } = this;
    if (this.phase === "night" || this.one("dragon")) return false;
    const angle = ctx.random() * Math.PI * 2;
    const b = ctx.bounds;
    const reach = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5 + 12;
    const start = { x: ctx.center.x + Math.cos(angle) * reach, z: ctx.center.z + Math.sin(angle) * reach };
    const actor = this.spawn("dragon", { position: start, airborne: true, mode: "flying" });
    this.dragonController.begin(actor, start);
    ctx.sound("roar", start);
    this.next.dragon = ctx.now() + 145 + ctx.random() * 65;
    return true;
  }

  private beginSanta(): boolean {
    const { ctx } = this;
    if (!this.snowy || this.phase === "night" || this.one("santa")) return false;
    const santa = this.spawnEntering("santa", 85 + ctx.random() * 45);
    if (!santa) return false;
    ctx.sound("jingle");
    this.next.santa = ctx.now() + 110 + ctx.random() * 70;
    return true;
  }

  private beginSleigh(manual = false): boolean {
    const { ctx } = this;
    if (!this.snowy || ctx.sleighActive) return false;
    if (!manual && this.phase !== "night") return false;
    const started = ctx.launchSleigh();
    this.next.sleigh = ctx.now() + 120 + ctx.random() * 160;
    return started;
  }

  /** Called when the day turns to night or back. */
  setPhase(phase: Phase) {
    if (phase === this.phase) return;
    this.phase = phase;
    if (!this.started) return;
    const now = this.ctx.now();
    if (phase === "night") this.beginNight(now);
    else this.beginDay(now);
  }

  setSnowy(on: boolean) {
    if (on === this.snowy) return;
    this.snowy = on;
    if (!this.started) return;
    const { ctx } = this;
    const now = ctx.now();
    if (on) {
      this.next.santa = this.phase === "day" ? now + 5 : Infinity;
      this.next.sleigh = this.phase === "night" ? now + 25 + ctx.random() * 70 : Infinity;
    } else {
      this.next.santa = Infinity;
      this.next.sleigh = Infinity;
      const santa = this.one("santa");
      if (santa) this.dismissSanta(santa);
    }
  }

  private dismissSanta(santa: Actor) {
    if (santa.mode === "exiting") return;
    this.leave(santa);
  }

  private beginNight(now: number) {
    const { ctx } = this;
    this.nextOwlHootAt = now + 8 + ctx.random() * 6;
    this.nextHowlAt = now + 15 + ctx.random() * 25;
    const bear = this.one("bear");
    if (bear && bear.mode !== "exiting") this.leave(bear);
    const dragon = this.one("dragon");
    if (dragon) this.dragonController.dismiss(dragon, now);
    this.all().forEach((actor) => {
      const kind = actor.wildlife!;
      if (!DAY_ONLY.has(kind) || kind === "bear" || kind === "dragon" || actor.mode === "dying") return;
      ctx.remove(actor, { fade: 0.9, respawnAfter: RETURNS_AT_DAWN.has(kind) ? 0 : undefined });
    });
    this.next.rabbit = Math.min(this.next.rabbit, now + 6);
    this.next.fox = Math.min(this.next.fox, now + 20 + ctx.random() * 20);
    this.next.owl = now + 6;
    this.next.sleigh = this.snowy ? now + 25 + ctx.random() * 80 : Infinity;
    this.next.santa = Infinity;
    this.nightWatch.begin();
  }

  private beginDay(now: number) {
    const { ctx } = this;
    this.all("owl").forEach((owl) => ctx.remove(owl, { fade: 1.2 }));
    this.nightWatch.end();
    this.next.bear = Math.max(this.next.bear, now + 70 + ctx.random() * 50);
    this.next.dragon = Math.max(this.next.dragon, now + 150 + ctx.random() * 60);
    this.next.bird = now + 10 + ctx.random() * 10;
    this.next.butterfly = now + 15 + ctx.random() * 15;
    this.next.stag = Math.max(this.next.stag, now + 60);
    this.next.sleigh = Infinity;
    this.next.santa = this.snowy ? now + 12 + ctx.random() * 25 : Infinity;
  }

  private spawnFlyBy(kind: "crow" | "butterfly" | "owl", height: number): Actor {
    const { ctx } = this;
    const b = ctx.bounds;
    const axis = ctx.random() < 0.5 ? "x" : "z";
    const reverse = ctx.random() < 0.5;
    const along = ctx.random();
    const start: Vec2 = axis === "x"
      ? { x: reverse ? b.maxX + 4 : b.minX - 4, z: b.minZ + along * (b.maxZ - b.minZ) }
      : { x: b.minX + along * (b.maxX - b.minX), z: reverse ? b.maxZ + 4 : b.minZ - 4 };
    const direction = new THREE.Vector3(axis === "x" ? (reverse ? -1 : 1) : 0, 0, axis === "z" ? (reverse ? -1 : 1) : 0);
    const actor = this.spawn(kind, { position: start, airborne: true, mode: "flying" });
    actor.flight = { direction, height, speed: kind === "butterfly" ? 2.1 : kind === "owl" ? 3 : 3.3 };
    actor.yaw = Math.atan2(direction.x, direction.z);
    actor.object.rotation.y = actor.yaw;
    actor.object.position.y = ctx.worldHeight(start.x, start.z, 0) + height;
    actor.rig?.play(kind === "butterfly" ? "Fly fast" : "Fly");
    return actor;
  }

  noteRemoved(actor: Actor, respawnAfter?: number) {
    const { ctx } = this;
    if (!actor.wildlife) return;
    const now = ctx.now();
    if (actor.wildlife === "fox") this.next.fox = now + 50 + ctx.random() * 35;
    if (this.threat === actor) this.refreshThreat(now);
    if (respawnAfter !== undefined) this.delayed[actor.wildlife].push(now + respawnAfter);
  }

  private processRespawns(now: number) {
    (Object.keys(this.delayed) as WildlifeKind[]).forEach((kind) => {
      const queue = this.delayed[kind];
      if (this.phase === "night" && DAY_ONLY.has(kind)) return;
      let live = this.all(kind).length;
      for (let index = queue.length - 1; index >= 0 && live < LIMITS[kind]; index -= 1) {
        if (queue[index] > now) continue;
        queue.splice(index, 1);
        const lifetime = kind === "rat" ? 120 + this.ctx.random() * 50 : kind === "pigeon" ? 70 + this.ctx.random() * 40 : kind === "fox" ? 60 : kind === "stag" ? 42 : 0;
        const permanent = kind === "cat" || kind === "chicken";
        if (kind === "pigeon" || kind === "chicken" || kind === "cat") this.spawn(kind, { permanent, lifetime, fadeIn: true });
        else this.spawnEntering(kind, lifetime);
        live += 1;
      }
    });
  }

  private flee(actor: Actor, threat: Actor, now: number, fly = false) {
    const { ctx } = this;
    if (actor.mode === "flying" || actor.airborne || actor.mode === "dying") return;
    const distance = groundDistance(actor, threat);
    const safe = threat.wildlife === "dragon" ? 14 : threat.wildlife === "bear" ? 10 : 5.5;
    if (distance >= safe) {
      if (actor.mode === "fleeing" && !actor.moving) {
        actor.mode = "roaming";
        actor.threatId = undefined;
        actor.nextDecisionAt = now + 1 + ctx.random() * 2;
      }
      return;
    }
    if (fly) {
      this.takeFlight(actor, threat, now);
      return;
    }
    if (actor.mode === "fleeing" && actor.moving && now < actor.nextDecisionAt) return;
    if (threat.wildlife === "cat" && actor.wildlife === "rat") ctx.sound("squeak", { x: actor.object.position.x, z: actor.object.position.z });
    actor.mode = "fleeing";
    actor.threatId = threat.id;
    actor.nextDecisionAt = now + 1.2;
    const radius = actor.species.radius;
    let best: Vec2 | null = null;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const cell = ctx.nav.randomCell(() => ctx.random(), radius, (point) =>
        Math.hypot(point.x - threat.object.position.x, point.z - threat.object.position.z) > distance + 3 &&
        Math.hypot(point.x - actor.object.position.x, point.z - actor.object.position.z) < 16, 12);
      if (!cell) continue;
      const score = Math.hypot(cell.x - threat.object.position.x, cell.z - threat.object.position.z) -
        0.35 * Math.hypot(cell.x - actor.object.position.x, cell.z - actor.object.position.z);
      if (score > bestScore) {
        bestScore = score;
        best = cell;
      }
    }
    if (!best || !ctx.loco.route(actor, best, { speed: "run", avoid: { x: threat.object.position.x, z: threat.object.position.z, radius: 5 } })) {
      ctx.loco.stop(actor);
    }
  }

  private takeFlight(actor: Actor, threat: Actor, now: number) {
    const { ctx } = this;
    ctx.loco.stop(actor);
    const away = new THREE.Vector3(actor.object.position.x - threat.object.position.x, 0, actor.object.position.z - threat.object.position.z);
    if (away.lengthSq() < 0.01) away.set(ctx.random() - 0.5, 0, ctx.random() - 0.5);
    actor.airborne = true;
    actor.mode = "flying";
    actor.threatId = threat.id;
    if (actor.wildlife === "pigeon") ctx.sound("wings", { x: actor.object.position.x, z: actor.object.position.z });
    actor.flight = { direction: away.normalize(), height: 1.6 + ctx.random() * 1.4, speed: 3.6 };
    actor.lifetimeEndsAt = now + 6 + ctx.random() * 3;
    actor.rig?.play(actor.rig.has("Fly") ? "Fly" : "Run", { fade: 0.15 });
  }

  private stepFlyers(delta: number, now: number) {
    const { ctx } = this;
    this.ctx.actors.forEach((actor) => {
      if (!actor.airborne || !actor.flight || actor.dragon) return;
      const flight = actor.flight;
      const position = actor.object.position;
      position.addScaledVector(flight.direction, flight.speed * delta);
      const ground = ctx.worldHeight(position.x, position.z, 0);
      const flutter = actor.wildlife === "butterfly" ? 0.35 : 0.18;
      position.y += (ground + flight.height + Math.sin(now * (actor.wildlife === "butterfly" ? 6 : 8) + actor.phase) * flutter - position.y) * Math.min(1, delta * 4);
      const yaw = Math.atan2(flight.direction.x, flight.direction.z);
      actor.yaw = yaw;
      actor.object.rotation.y = yaw;
      const b = ctx.bounds;
      if (position.x < b.minX - 7 || position.x > b.maxX + 7 || position.z < b.minZ - 7 || position.z > b.maxZ + 7) {
        ctx.remove(actor, { respawnAfter: actor.wildlife === "pigeon" ? 12 + ctx.random() * 20 : undefined });
      }
    });
  }

  /** Picks the dragon or bear as the active danger and hands it to the guards. */
  private refreshThreat(now: number) {
    void now;
    const dragon = this.one("dragon");
    const bear = this.one("bear");
    const next = dragon && this.dragonController.isThreatening(dragon)
      ? dragon
      : bear && bear.mode !== "exiting" ? bear : null;
    if (next === this.threat) return;
    const was = this.threat;
    this.threat = next;
    if (was) this.combat.stop();
    if (next) this.combat.start(next);
    this.onThreatChange(next !== null, next ? (next.wildlife === "dragon" ? "dragon" : "bear") : null);
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (!this.started) return;
    this.stepFlyers(delta, now);
    this.nightWatch.update(delta, now);
    this.all("dragon").forEach((dragon) => {
      this.dragonController.update(dragon, delta, now);
    });
    if (now < this.nextThinkAt) return;
    this.nextThinkAt = now + 0.3;

    this.processRespawns(now);
    const animals = this.all();
    const night = this.phase === "night";
    if (!this.all("rabbit").length && now >= this.next.rabbit) {
      for (let index = 0; index < 3; index += 1) this.spawnEntering("rabbit");
      this.next.rabbit = now + 55 + ctx.random() * 25;
    }
    if (!this.one("fox") && now >= this.next.fox) {
      const fox = this.spawnEntering("fox", 60);
      if (fox) fox.mode = "hunting";
      this.next.fox = now + 85 + ctx.random() * 40;
    }
    if (!night && !this.one("bear") && now >= this.next.bear) this.beginBear();
    if (night && now >= this.next.owl && this.all("owl").length < LIMITS.owl) {
      this.spawnFlyBy("owl", 2.6 + ctx.random() * 2.4);
      this.next.owl = now + 18 + ctx.random() * 25;
    }
    if (!night && this.snowy && !this.one("santa") && now >= this.next.santa) this.beginSanta();
    if (night && this.snowy && now >= this.next.sleigh) this.beginSleigh();
    if (!night && now >= this.next.bird) {
      const flock = 1 + Math.floor(ctx.random() * 3);
      for (let index = 0; index < flock; index += 1) {
        const crow = this.spawnFlyBy("crow", 4 + ctx.random() * 3);
        if (index === 0) ctx.sound("crow", { x: crow.object.position.x, z: crow.object.position.z });
      }
      this.next.bird = now + 28 + ctx.random() * 36;
    }
    if (!night && !this.one("stag") && now >= this.next.stag) {
      this.spawnEntering("stag", 42);
      this.next.stag = now + 95 + ctx.random() * 55;
    }
    if (!night && !this.one("dragon") && now >= this.next.dragon) this.beginDragon();
    if (!night && now >= this.next.butterfly) {
      this.spawnFlyBy("butterfly", 1.2 + ctx.random());
      this.next.butterfly = now + 35 + ctx.random() * 35;
    }

    this.ambientSounds(now);
    this.updateDog(now);
    this.updateCat(now);
    this.updateFox(now);
    this.updateBear(now);
    this.refreshThreat(now);
    this.reactToThreat(animals, now);
    this.updateScreams(now);
    this.contactDamage(now);
    this.expireLifetimes(now);
  }

  /** The nearest thing the dog should bark at: a bear or dragon in the village, or a fox coming close. */
  private dogDanger(dog: Actor): { actor: Actor; distance: number; kind: "bear" | "dragon" | "fox" } | null {
    const candidates: Array<{ actor: Actor; kind: "bear" | "dragon" | "fox"; reach: number }> = [];
    const bear = this.one("bear");
    const dragon = this.one("dragon");
    const fox = this.one("fox");
    if (bear && bear.mode !== "dying") candidates.push({ actor: bear, kind: "bear", reach: 26 });
    if (dragon) candidates.push({ actor: dragon, kind: "dragon", reach: 45 });
    if (fox && fox.mode !== "dying") candidates.push({ actor: fox, kind: "fox", reach: 11 });
    let best: { actor: Actor; distance: number; kind: "bear" | "dragon" | "fox" } | null = null;
    candidates.forEach((candidate) => {
      const distance = groundDistance(dog, candidate.actor);
      if (distance > candidate.reach) return;
      if (!best || distance < best.distance) best = { actor: candidate.actor, distance, kind: candidate.kind };
    });
    return best;
  }

  /** Occasional daytime animal calls; the scene drops them when the camera is far away. */
  private ambientSounds(now: number) {
    const { ctx } = this;
    const at = (actor: Actor) => ({ x: actor.object.position.x, z: actor.object.position.z });
    if (this.phase === "night") {
      if (now >= this.nextOwlHootAt) {
        this.nextOwlHootAt = now + 12 + ctx.random() * 20;
        const owl = this.all("owl").find((candidate) => !candidate.disposed);
        const angle = ctx.random() * Math.PI * 2;
        const spot = owl ? at(owl) : { x: ctx.center.x + Math.cos(angle) * 9, z: ctx.center.z + Math.sin(angle) * 9 };
        ctx.sound("owl", spot);
      }
      if (now >= this.nextHowlAt) {
        this.nextHowlAt = now + 35 + ctx.random() * 55;
        ctx.sound("howl");
      }
      return;
    }
    if (now >= this.nextMeowAt) {
      this.nextMeowAt = now + 20 + ctx.random() * 30;
      const cat = this.one("cat");
      if (cat && !cat.disposed) ctx.sound("meow", at(cat));
    }
    if (now >= this.nextCluckAt) {
      this.nextCluckAt = now + 25 + ctx.random() * 35;
      const chickens = this.all("chicken").filter((chicken) => !chicken.disposed);
      if (chickens.length) ctx.sound("cluck", at(chickens[Math.floor(ctx.random() * chickens.length)]));
    }
    if (now >= this.nextChirpAt) {
      this.nextChirpAt = now + 18 + ctx.random() * 30;
      const birds = [...this.all("crow"), ...this.all("pigeon")].filter((bird) => !bird.disposed);
      if (birds.length) {
        const bird = birds[Math.floor(ctx.random() * birds.length)];
        ctx.sound(bird.wildlife === "crow" ? "crow" : "chirp", at(bird));
      }
    }
  }

  private wake(dog: Actor, now: number, growl = true) {
    if (!dog.sleeping) return;
    dog.sleeping = false;
    dog.tilt.rotation.z = 0;
    dog.tilt.position.set(0, 0, 0);
    if (dog.rig) dog.rig.mixer.timeScale = 1;
    dog.nextDecisionAt = now + 0.6;
    if (growl) this.ctx.sound("bark", { x: dog.object.position.x, z: dog.object.position.z });
  }

  private bark(dog: Actor, now: number) {
    if (now < (dog.nextBarkAt ?? 0)) return;
    dog.nextBarkAt = now + 1.1 + this.ctx.random() * 1.0;
    dog.barkedAt = now;
    this.ctx.sound("bark", { x: dog.object.position.x, z: dog.object.position.z });
    this.ctx.labels.popup(dog.id, "Woof!", "bad");
  }

  private updateDog(now: number) {
    const { ctx } = this;
    const dog = this.one("dog");
    if (!dog || dog.disposed) return;
    const danger = this.dogDanger(dog);
    if (danger) {
      this.wake(dog, now);
      this.guardAgainst(dog, danger, now);
      return;
    }
    if (dog.alerted) {
      dog.alerted = false;
      dog.faceTarget = null;
      dog.followId = undefined;
      dog.nextDecisionAt = now + 1 + ctx.random() * 2;
    }
    if (this.phase === "night") this.sleepDog(dog, now);
    else this.dogDay(dog, now);
  }

  private guardAgainst(dog: Actor, danger: { actor: Actor; distance: number; kind: "bear" | "dragon" | "fox" }, now: number) {
    const { ctx } = this;
    const threat = danger.actor;
    dog.alerted = true;
    dog.followId = undefined;
    dog.nextDecisionAt = now + 1.2;
    dog.faceTarget = { x: threat.object.position.x, z: threat.object.position.z };
    const standoff = danger.kind === "bear" ? 7 : danger.kind === "fox" ? 4.5 : 9;
    const away = new THREE.Vector2(dog.object.position.x - threat.object.position.x, dog.object.position.z - threat.object.position.z);
    if (away.lengthSq() < 0.01) away.set(1, 0);
    away.normalize();
    const goTo = (distance: number, speed: "walk" | "run") => {
      const target = { x: threat.object.position.x + away.x * distance, z: threat.object.position.z + away.y * distance };
      const spot = ctx.loco.freeSpot(target, dog, 2.5);
      if (spot) ctx.loco.route(dog, spot, { speed });
    };
    if (danger.kind !== "dragon" && danger.distance > standoff + 1.5) {
      if (!dog.moving || now >= (dog.followReplanAt ?? 0)) {
        dog.followReplanAt = now + 0.8;
        goTo(standoff, "run");
      }
    } else if (danger.distance < standoff - 1.5) {
      if (!dog.moving || now >= (dog.followReplanAt ?? 0)) {
        dog.followReplanAt = now + 0.6;
        goTo(standoff + 2.5, "run");
      }
    }
    if (danger.distance < 40) this.bark(dog, now);
  }

  private dogDay(dog: Actor, now: number) {
    const { ctx } = this;
    this.wake(dog, now, false);
    if (dog.followId) {
      const target = ctx.actors.get(dog.followId);
      if (!target || target.disposed || target.mode === "dying" || now > (dog.followUntil ?? 0)) {
        dog.followId = undefined;
        dog.nextDecisionAt = now + 1.5;
        return;
      }
      dog.nextDecisionAt = now + 1.5;
      const distance = groundDistance(dog, target);
      if (distance > 2.6 && (!dog.moving || now >= (dog.followReplanAt ?? 0))) {
        dog.followReplanAt = now + 1;
        const behind = {
          x: target.object.position.x - Math.sin(target.yaw) * 1.4,
          z: target.object.position.z - Math.cos(target.yaw) * 1.4,
        };
        const spot = ctx.loco.freeSpot(behind, dog, 2);
        if (spot) ctx.loco.route(dog, spot, { speed: distance > 7 ? "run" : "walk" });
      } else if (distance <= 2.6 && !dog.moving) {
        dog.faceTarget = { x: target.object.position.x, z: target.object.position.z };
      }
      return;
    }
    if (now >= (dog.nextFollowAt ?? 0)) {
      dog.nextFollowAt = now + 8 + ctx.random() * 12;
      if (ctx.random() < 0.65) {
        const people = [...ctx.actors.values()].filter((actor) =>
          actor.kind === "villager" && !actor.soldier && !actor.airborne && actor.mode !== "dying" && actor.mode !== "leaving");
        if (people.length) {
          const person = people[Math.floor(ctx.random() * people.length)];
          dog.followId = person.id;
          dog.followUntil = now + 20 + ctx.random() * 25;
          dog.nextFollowAt = dog.followUntil + 12 + ctx.random() * 20;
        }
      }
    }
  }

  private sleepDog(dog: Actor, now: number) {
    const { ctx } = this;
    dog.followId = undefined;
    if (dog.sleeping) {
      dog.nextDecisionAt = now + 2;
      if (ctx.random() < 0.4) {
        ctx.sparks.emit({
          position: new THREE.Vector3(dog.object.position.x - 0.2, dog.object.position.y + 0.6, dog.object.position.z),
          velocity: new THREE.Vector3(0.12, 0.45, 0), spread: 0.1, life: 1.8, size: 0.2, color: 0xa8c0ff,
        });
      }
      return;
    }
    if (!dog.sleepSpot) {
      const hall = ctx.landmark("house-two-story") ?? ctx.center;
      dog.sleepSpot = ctx.loco.freeSpot({ x: hall.x + 1.4, z: hall.z + 1.4 }, dog, 4) ?? hall;
    }
    dog.nextDecisionAt = now + 2;
    const distance = Math.hypot(dog.object.position.x - dog.sleepSpot.x, dog.object.position.z - dog.sleepSpot.z);
    if (distance > 1.1) {
      if (!dog.moving) ctx.loco.route(dog, dog.sleepSpot, { speed: "walk" });
      return;
    }
    ctx.loco.stop(dog);
    dog.sleeping = true;
    dog.tilt.rotation.z = 1.45;
    dog.tilt.position.set(0.3, 0.14, 0);
    if (dog.rig) dog.rig.mixer.timeScale = 0.2;
  }

  private updateCat(now: number) {
    const { ctx } = this;
    const cat = this.one("cat");
    const rats = this.all("rat").filter((rat) => !rat.airborne && rat.mode !== "dying");
    if (!cat) return;
    rats.forEach((rat) => this.flee(rat, cat, now));
    if (!rats.length || now < (cat.digestUntil ?? 0) || cat.mode === "fleeing" || this.threat) {
      if (!rats.length && cat.mode === "hunting") cat.mode = "roaming";
      return;
    }
    const prey = rats.sort((a, b) => groundDistance(a, cat) - groundDistance(b, cat))[0];
    if (groundDistance(prey, cat) < 0.85) {
      ctx.remove(prey, { respawnAfter: 18 + ctx.random() * 22 });
      if (this.phase !== "night") ctx.sound("meow", { x: cat.object.position.x, z: cat.object.position.z });
      cat.mode = "roaming";
      cat.preyId = undefined;
      cat.digestUntil = now + 4;
      ctx.loco.stop(cat);
      cat.nextDecisionAt = cat.digestUntil;
      cat.rig?.play("Lounge", { fade: 0.3 });
      return;
    }
    cat.mode = "hunting";
    cat.preyId = prey.id;
    if (!cat.moving || now >= cat.nextDecisionAt) {
      cat.nextDecisionAt = now + 0.5;
      ctx.loco.route(cat, { x: prey.object.position.x, z: prey.object.position.z }, { speed: "run" });
    }
  }

  private updateFox(now: number) {
    const { ctx } = this;
    const fox = this.one("fox");
    const rabbits = this.all("rabbit").filter((rabbit) => !rabbit.airborne && rabbit.mode !== "dying");
    if (!fox) return;
    if (fox.mode === "exiting") {
      if (!fox.moving) ctx.remove(fox);
      return;
    }
    rabbits.forEach((rabbit) => this.flee(rabbit, fox, now));
    const prey = rabbits.sort((a, b) => groundDistance(a, fox) - groundDistance(b, fox))[0];
    if (!prey) {
      if (!fox.moving) this.leave(fox);
      return;
    }
    if (groundDistance(prey, fox) < 0.9) {
      ctx.remove(prey, { respawnAfter: 18 + ctx.random() * 16 });
      this.next.rabbit = Math.min(this.next.rabbit, now + 24 + ctx.random() * 18);
      this.leave(fox);
      return;
    }
    fox.mode = "hunting";
    fox.preyId = prey.id;
    if (!fox.moving || now >= fox.nextDecisionAt) {
      fox.nextDecisionAt = now + 0.5;
      ctx.loco.route(fox, { x: prey.object.position.x, z: prey.object.position.z }, { speed: "run" });
    }
  }

  /** Sends a visitor back out over the rim; it is removed on arrival. */
  private leave(actor: Actor) {
    const { ctx } = this;
    actor.mode = "exiting";
    actor.preyId = undefined;
    actor.lifetimeEndsAt = ctx.now() + 40;
    const exit = ctx.rimExit({ x: actor.object.position.x, z: actor.object.position.z }, actor.species.radius);
    if (!exit || !ctx.loco.route(actor, exit, { speed: actor.species.key === "bear" ? actor.species.walk * 1.5 : "walk", onArrive: () => ctx.remove(actor) })) {
      ctx.remove(actor);
    }
  }

  private updateBear(now: number) {
    const { ctx } = this;
    const bear = this.one("bear");
    if (!bear || bear.mode === "exiting") return;
    const guards = [...ctx.actors.values()].filter((actor) => actor.soldier && !actor.archer && !actor.disposed);
    const close = guards.filter((guard) => groundDistance(guard, bear) < bear.species.radius + guard.species.radius + 2.2);
    if (close.length) {
      if (now >= this.nextBearGrowlAt) {
        this.nextBearGrowlAt = now + 9 + ctx.random() * 8;
        ctx.sound("growl", { x: bear.object.position.x, z: bear.object.position.z });
      }
      if (bear.moving) ctx.loco.stop(bear);
      bear.faceTarget = { x: close[0].object.position.x, z: close[0].object.position.z };
    } else if (bear.faceTarget && !this.combat.engaged) {
      bear.faceTarget = null;
    }
    const exhausted = (bear.hp ?? 1) <= 0 || (this.combat.engaged && now - bear.bornAt > 60);
    if (exhausted || (!close.length && now - bear.bornAt > 45)) {
      bear.faceTarget = null;
      this.leave(bear);
      return;
    }
    if (!bear.moving && now >= bear.nextDecisionAt && !close.length) {
      const center = ctx.landmark("market-stall") ?? ctx.center;
      const spot = ctx.nav.randomCell(() => ctx.random(), bear.species.radius, (point) => Math.hypot(point.x - center.x, point.z - center.z) < 12);
      if (spot) ctx.loco.route(bear, spot, { speed: bear.species.walk });
      bear.nextDecisionAt = now + 2.5 + ctx.random() * 3;
    }
  }

  private reactToThreat(animals: Actor[], now: number) {
    const { ctx } = this;
    const threat = this.threat;
    if (threat) {
      const dragon = threat.wildlife === "dragon";
      animals.forEach((animal) => {
        if (animal === threat || animal.wildlife === "bear" || animal.wildlife === "dragon" || animal.wildlife === "dog") return;
        this.flee(animal, threat, now, dragon && animal.wildlife === "pigeon");
      });
      ctx.actors.forEach((actor) => {
        if (actor.worldActor || actor.kind === "agent" || actor.soldier) return;
        this.flee(actor, threat, now);
      });
      return;
    }
    ctx.actors.forEach((actor) => {
      if (actor.mode !== "fleeing" || !(actor.threatId?.startsWith("wildlife-bear-") || actor.threatId?.startsWith("wildlife-dragon-"))) return;
      actor.mode = "roaming";
      actor.threatId = undefined;
      const home = actor.home ?? ctx.center;
      const spot = ctx.loco.freeSpot(home, actor, 4);
      if (spot) ctx.loco.route(actor, spot, { speed: "walk" });
    });
  }

  private updateScreams(now: number) {
    const { ctx } = this;
    const threat = this.threat;
    if (!threat || (threat.wildlife !== "dragon" && threat.wildlife !== "bear")) {
      this.screamAt.clear();
      return;
    }
    ctx.actors.forEach((actor) => {
      const screaming = !actor.disposed && shouldVillagerScream({
        kind: actor.kind, soldier: actor.soldier, worldActor: actor.worldActor, mode: actor.mode, moving: actor.moving,
        distance: groundDistance(actor, threat), threat: threat.wildlife as "bear" | "dragon",
      });
      if (!screaming) {
        this.screamAt.delete(actor.id);
        return;
      }
      const due = this.screamAt.get(actor.id) ?? now + ctx.random() * 0.4;
      this.screamAt.set(actor.id, due);
      if (now < due || now - this.lastScreamAt < SCREAM_GAP) return;
      this.lastScreamAt = now;
      this.screamAt.set(actor.id, now + 2.5 + ctx.random() * 2.5);
      ctx.sound(screamCue(actor), { x: actor.object.position.x, z: actor.object.position.z });
    });
  }

  private contactDamage(now: number) {
    const { ctx } = this;
    const bear = this.one("bear");
    const dragon = this.one("dragon");
    const attackers = [
      bear && bear.mode !== "dying" ? bear : null,
      dragon && !dragon.airborne ? dragon : null,
    ].filter((actor): actor is Actor => actor !== null);
    for (const attacker of attackers) {
      for (const target of ctx.actors.values()) {
        if (target === attacker || target.kind === "agent" || target.soldier || target.airborne || target.mode === "dying") continue;
        if (target.wildlife === "bear" || target.wildlife === "dragon" || target.wildlife === "dog") continue;
        const contact = attacker.species.radius + target.species.radius + 0.3;
        if (groundDistance(attacker, target) < contact) {
          attacker.preyId = target.id;
          ctx.knockDown(target);
          ctx.shake(attacker.wildlife === "dragon" ? 0.3 : 0.12);
        }
      }
    }
    void now;
  }

  private expireLifetimes(now: number) {
    const { ctx } = this;
    this.all().forEach((actor) => {
      if (!actor.lifetimeEndsAt || now < actor.lifetimeEndsAt) return;
      if (actor.wildlife === "santa") {
        if (actor.mode === "exiting") ctx.remove(actor, { fade: 1 });
        else this.leave(actor);
      } else if (actor.wildlife === "rat" && !actor.permanent) ctx.remove(actor, { respawnAfter: 8 + ctx.random() * 14 });
      else if (actor.wildlife === "pigeon" || actor.wildlife === "rabbit") ctx.remove(actor, { respawnAfter: 12 + ctx.random() * 20 });
      else if (actor.wildlife !== "cat" && actor.wildlife !== "chicken" && actor.wildlife !== "dog") ctx.remove(actor);
    });
  }
}

import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor, WildlifeKind } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { Combat } from "./Combat";
import type { WorldContext } from "./context";
import type { DragonController } from "./Dragon";
import { habitatFor } from "./habitat";

export type WildlifeTrigger = "bear" | "dragon" | "rabbits" | "rats";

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
};

const LIMITS: Record<WildlifeKind, number> = {
  cat: 1, rat: 4, pigeon: 5, chicken: 4, fox: 1, rabbit: 3, bear: 1, dragon: 1, stag: 1, crow: 2, butterfly: 3,
};

const groundDistance = (a: Actor, b: Actor) =>
  Math.hypot(a.object.position.x - b.object.position.x, a.object.position.z - b.object.position.z);

export class Ecology {
  started = false;
  threat: Actor | null = null;
  private serial = 0;
  private nextThinkAt = 0;
  private next: Record<"rabbit" | "fox" | "bear" | "bird" | "butterfly" | "stag" | "dragon", number> = {
    rabbit: 0, fox: 0, bear: 0, bird: 0, butterfly: 0, stag: 0, dragon: 0,
  };
  private readonly delayed: Record<WildlifeKind, number[]> = {
    cat: [], rat: [], pigeon: [], chicken: [], fox: [], rabbit: [], bear: [], dragon: [], stag: [], crow: [], butterfly: [],
  };
  private maxRadius = 20;

  constructor(
    private readonly ctx: WorldContext,
    private readonly combat: Combat,
    private readonly dragonController: DragonController,
    private readonly onThreatChange: (active: boolean, kind: "bear" | "dragon" | null) => void,
  ) {}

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
    this.nextThinkAt = now;
  }

  spawn(kind: WildlifeKind, options: { permanent?: boolean; lifetime?: number; position?: Vec2; mode?: Actor["mode"]; airborne?: boolean } = {}): Actor {
    const { ctx } = this;
    const label = LABELS[kind];
    const number = ++this.serial;
    const id = `wildlife-${kind}-${number}`;
    const agent: Agent = {
      id, name: label.name(number), role: label.role, state: "idle", sessionId: id, kind: "pet", color: label.color,
      routine: kind === "cat" ? "Stalking rats along the market lane" : `Wandering near the ${kind}`,
    };
    const mode = options.mode ?? (kind === "bear" || kind === "fox" ? "incursion" : kind === "crow" || kind === "butterfly" ? "flying" : "roaming");
    const actor = ctx.spawn(agent, { wildlife: kind, permanent: options.permanent, lifetime: options.lifetime, position: options.position, mode, airborne: options.airborne });
    if (kind === "bear") actor.hp = actor.maxHp = 120;
    return actor;
  }

  trigger(kind: WildlifeTrigger): boolean {
    if (!this.started) return false;
    if (kind === "bear") return this.beginBear();
    if (kind === "dragon") return this.beginDragon();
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
    const species = LABELS[kind];
    void species;
    const radius = kind === "bear" ? 0.62 : kind === "stag" ? 0.45 : kind === "fox" ? 0.28 : 0.2;
    const position = ctx.rimEntry(radius);
    if (!position) return null;
    const actor = this.spawn(kind, { position, lifetime });
    const filter = habitatFor(ctx, actor, this.maxRadius);
    const target = ctx.nav.randomCell(() => ctx.random(), radius, filter) ?? ctx.center;
    ctx.loco.route(actor, target, { speed: "walk" });
    return actor;
  }

  private beginBear(): boolean {
    const { ctx } = this;
    if (this.one("bear")) return false;
    const entry = ctx.rimEntry(0.62, ctx.landmark("watchtower") ?? ctx.center);
    if (!entry) return false;
    const bear = this.spawn("bear", { position: entry, lifetime: 95 });
    bear.mode = "incursion";
    const target = ctx.landmark("market-stall") ?? ctx.center;
    ctx.loco.route(bear, target, { speed: bear.species.walk });
    this.next.bear = ctx.now() + 115 + ctx.random() * 55;
    return true;
  }

  private beginDragon(): boolean {
    const { ctx } = this;
    if (this.one("dragon")) return false;
    const angle = ctx.random() * Math.PI * 2;
    const b = ctx.bounds;
    const reach = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5 + 12;
    const start = { x: ctx.center.x + Math.cos(angle) * reach, z: ctx.center.z + Math.sin(angle) * reach };
    const actor = this.spawn("dragon", { position: start, airborne: true, mode: "flying" });
    this.dragonController.begin(actor, start);
    this.next.dragon = ctx.now() + 145 + ctx.random() * 65;
    return true;
  }

  private spawnFlyBy(kind: "crow" | "butterfly", height: number) {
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
    actor.flight = { direction, height, speed: kind === "butterfly" ? 2.1 : 3.3 };
    actor.yaw = Math.atan2(direction.x, direction.z);
    actor.object.rotation.y = actor.yaw;
    actor.object.position.y = ctx.worldHeight(start.x, start.z, 0) + height;
    actor.rig?.play(kind === "butterfly" ? "Fly fast" : "Fly");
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
      let live = this.all(kind).length;
      for (let index = queue.length - 1; index >= 0 && live < LIMITS[kind]; index -= 1) {
        if (queue[index] > now) continue;
        queue.splice(index, 1);
        const lifetime = kind === "rat" ? 120 + this.ctx.random() * 50 : kind === "pigeon" ? 70 + this.ctx.random() * 40 : kind === "fox" ? 60 : kind === "stag" ? 42 : 0;
        const permanent = kind === "cat" || kind === "chicken";
        if (kind === "pigeon" || kind === "chicken" || kind === "cat") this.spawn(kind, { permanent, lifetime });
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
    this.all("dragon").forEach((dragon) => {
      this.dragonController.update(dragon, delta, now);
    });
    if (now < this.nextThinkAt) return;
    this.nextThinkAt = now + 0.3;

    this.processRespawns(now);
    const animals = this.all();
    if (!this.all("rabbit").length && now >= this.next.rabbit) {
      for (let index = 0; index < 3; index += 1) this.spawnEntering("rabbit");
      this.next.rabbit = now + 55 + ctx.random() * 25;
    }
    if (!this.one("fox") && now >= this.next.fox) {
      const fox = this.spawnEntering("fox", 60);
      if (fox) fox.mode = "hunting";
      this.next.fox = now + 85 + ctx.random() * 40;
    }
    if (!this.one("bear") && now >= this.next.bear) this.beginBear();
    if (now >= this.next.bird) {
      const flock = 1 + Math.floor(ctx.random() * 3);
      for (let index = 0; index < flock; index += 1) this.spawnFlyBy("crow", 4 + ctx.random() * 3);
      this.next.bird = now + 28 + ctx.random() * 36;
    }
    if (!this.one("stag") && now >= this.next.stag) {
      this.spawnEntering("stag", 42);
      this.next.stag = now + 95 + ctx.random() * 55;
    }
    if (!this.one("dragon") && now >= this.next.dragon) this.beginDragon();
    if (now >= this.next.butterfly) {
      this.spawnFlyBy("butterfly", 1.2 + ctx.random());
      this.next.butterfly = now + 35 + ctx.random() * 35;
    }

    this.updateCat(now);
    this.updateFox(now);
    this.updateBear(now);
    this.refreshThreat(now);
    this.reactToThreat(animals, now);
    this.contactDamage(now);
    this.expireLifetimes(now);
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
        if (animal === threat || animal.wildlife === "bear" || animal.wildlife === "dragon") return;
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
        if (target.wildlife === "bear" || target.wildlife === "dragon") continue;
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
      if (actor.wildlife === "rat" && !actor.permanent) ctx.remove(actor, { respawnAfter: 8 + ctx.random() * 14 });
      else if (actor.wildlife === "pigeon" || actor.wildlife === "rabbit") ctx.remove(actor, { respawnAfter: 12 + ctx.random() * 20 });
      else if (actor.wildlife !== "cat" && actor.wildlife !== "chicken") ctx.remove(actor);
    });
  }
}

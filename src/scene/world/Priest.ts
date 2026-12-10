import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import { disposeObject } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { graveSites } from "./graves";
import { scatterSeed } from "./seed";
import { pickVerse } from "./verses";
import { cleanLine } from "../../starGirlLogic";

const ID = "village-priest";
const PET_RANGE = 2.5;
const FEED_RANGE = 7;

type State = "idle" | "walk" | "approach" | "feed" | "pet" | "grave" | "praying" | "door";

function lantern() {
  const group = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 5), new THREE.MeshStandardMaterial({ color: 0x3b2c1f }));
  handle.position.y = 0.11;
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc766 }));
  group.add(handle, glow);
  group.position.set(0.32, 0.72, 0.3);
  return group;
}

/** Father Aldric: the village priest who tends the chapel, feeds the birds, pets the animals and visits the graves. */
export class Priest {
  private actor: Actor | null = null;
  private state: State = "idle";
  private until = 0;
  private next = 0;
  private nextSpawnAt = 0;
  private nextGraveAt = 0;
  private feedCooldown = 0;
  private throws = 0;
  private angle = 0;
  private graveStage: "walk" | "stand" = "walk";
  private grave: Vec2 | null = null;
  private subject: Actor | null = null;
  private lastVerse: string | undefined;
  private prayerStartedAt = 0;
  private lit: THREE.Group | null = null;
  private drop = 0;
  private readonly petted = new Map<string, number>();
  private readonly flame = new THREE.Vector3();
  private readonly news: string[] = [];
  private nextNews = 0;

  constructor(private readonly ctx: WorldContext) {
    this.angle = ctx.random() * Math.PI * 2;
    ctx.onClick((click) => this.handleClick(click));
  }

  announce(text: string) {
    const line = cleanLine(text);
    if (line && !this.news.includes(line)) {
      this.news.push(line);
      if (this.news.length > 8) this.news.shift();
    }
  }

  private get home(): Vec2 {
    return this.ctx.landmark("chapel") ?? this.ctx.center;
  }

  private spawn(now: number) {
    const { ctx } = this;
    const chapel = this.home;
    const spot = ctx.nav.bestCellNear(chapel.x, chapel.z, 0.4, 7, (cell) =>
      Math.hypot(cell.x - chapel.x, cell.z - chapel.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? chapel;
    const agent: Agent = { id: ID, sessionId: ID, name: "Father Aldric", role: "Village priest", state: "idle", kind: "villager", color: "#d8d2c4" };
    const actor = ctx.spawn(agent, { position: spot, permanent: true, fadeIn: true, mode: "tending" });
    actor.resident = true;
    actor.mode = "tending";
    this.actor = actor;
    this.state = "idle";
    this.until = now + 2;
    this.nextGraveAt = now + 60 + ctx.random() * 40;
  }

  private dropLantern() {
    if (!this.lit) return;
    this.lit.removeFromParent();
    disposeObject(this.lit);
    this.lit = null;
  }

  private distance(actor: Actor, other: Vec2) {
    return Math.hypot(actor.object.position.x - other.x, actor.object.position.z - other.z);
  }

  private walkTo(actor: Actor, spot: Vec2, factor = 0.7): boolean {
    return this.ctx.loco.route(actor, spot, { speed: actor.species.walk * factor });
  }

  private findNearest(actor: Actor, kinds: string[], range: number, skip?: (other: Actor) => boolean): Actor | null {
    let best: Actor | null = null;
    let bestDistance = range;
    for (const other of this.ctx.actors.values()) {
      if (other === actor || other.disposed || other.airborne || other.mode === "dying" || !other.wildlife || !kinds.includes(other.wildlife)) continue;
      if (skip?.(other)) continue;
      const distance = this.distance(actor, other.object.position);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = other;
      }
    }
    return best;
  }

  private handleClick(click: { actor: Actor | null; ground: Vec2 | null }): boolean {
    const actor = this.actor;
    if (!actor || click.actor?.id !== ID || actor.disposed) return false;
    if (this.state === "pet") return true;
    const { ctx } = this;
    const now = ctx.now();
    ctx.loco.stop(actor);
    this.state = "praying";
    this.prayerStartedAt = now;
    this.until = now + 6.5;
    actor.faceTarget = ctx.cameraPosition;
    const verse = pickVerse(() => ctx.random(), { raining: ctx.raining, underAttack: ctx.underAttack }, this.lastVerse);
    this.lastVerse = verse;
    ctx.say(actor, verse, 6500);
    return true;
  }

  private pose(actor: Actor, delta: number, now: number) {
    const petting = this.state === "pet";
    const praying = this.state === "praying";
    const prayerBow = praying ? 0.28 + Math.sin((now - this.prayerStartedAt) * Math.PI * 2 / 2.2) * 0.12 : 0;
    const bow = petting ? 0.28 : praying ? prayerBow : this.state === "grave" && this.graveStage === "stand" ? 0.4 : 0;
    const dropTarget = petting ? -0.2 : praying ? -0.06 : 0;
    const k = 1 - Math.exp(-6 * delta);
    const nextDrop = this.drop + (dropTarget - this.drop) * k;
    actor.tilt.position.y += nextDrop - this.drop;
    this.drop = nextDrop;
    actor.tilt.rotation.x += (bow - actor.tilt.rotation.x) * k;
  }

  private updateLantern(actor: Actor, delta: number) {
    const wanted = this.ctx.phase === "night";
    if (wanted && !this.lit) {
      this.lit = lantern();
      actor.object.add(this.lit);
    } else if (!wanted && this.lit) {
      this.dropLantern();
    }
    if (this.lit && Math.random() < delta * 14) {
      this.lit.getWorldPosition(this.flame);
      this.flame.y += 0.1;
      this.ctx.flames.emit({
        position: this.flame, velocity: new THREE.Vector3(0, 0.7, 0), spread: 0.2, life: 0.45, size: 0.14, color: Math.random() < 0.5 ? 0xff9a3a : 0xffd070,
      });
    }
  }

  update(delta: number, now: number) {
    const { ctx } = this;
    if (this.actor && (this.actor.disposed || ctx.actors.get(ID) !== this.actor)) {
      this.dropLantern();
      this.actor = null;
      this.drop = 0;
      this.nextSpawnAt = now + 4;
    }
    if (!this.actor) {
      if (now >= this.nextSpawnAt) this.spawn(now);
      return;
    }
    const actor = this.actor;
    if (actor.mode === "roaming") actor.mode = "tending";
    if (actor.mode !== "tending" || actor.fadeTarget === 0) return;
    this.updateLantern(actor, delta);
    this.pose(actor, delta, now);
    if (!ctx.underAttack && this.state !== "praying" && now >= this.nextNews && this.news.length) {
      ctx.say(actor, this.news.shift()!, 5500);
      this.nextNews = now + 6;
    }
    if (this.state === "praying") actor.faceTarget = ctx.cameraPosition;

    const sheltered = ctx.phase === "night" || ctx.raining || ctx.underAttack;
    if (sheltered && this.state !== "praying") {
      this.shelter(actor, now);
      return;
    }
    if (!sheltered && this.state === "door") this.rest(now, 2 + ctx.random() * 3);

    if (!sheltered && this.state !== "grave" && this.state !== "praying" && this.state !== "pet") {
      const pet = this.findNearest(actor, ["dog", "cat"], PET_RANGE, (other) => (this.petted.get(other.id) ?? 0) > now);
      if (pet) {
        ctx.loco.stop(actor);
        this.subject = pet;
        this.petted.set(pet.id, now + 25);
        this.state = "pet";
        this.until = now + 3;
        this.next = now + 0.8;
        ctx.sparks.burst(new THREE.Vector3(pet.object.position.x, pet.object.position.y + 0.8, pet.object.position.z), 4, {
          velocity: new THREE.Vector3(0, 1, 0), spread: 0.6, life: 0.9, size: 0.16, color: 0xff7aa8, gravity: -0.4,
        });
      }
    }

    switch (this.state) {
      case "praying":
        if (now >= this.until) {
          actor.faceTarget = null;
          this.rest(now, 1);
        }
        break;
      case "pet":
        if (this.subject && !this.subject.disposed) {
          const at = this.subject.object.position;
          actor.faceTarget = { x: at.x, z: at.z };
          if (now >= this.next) {
            this.next = now + 0.8;
            ctx.sparks.emit({
              position: new THREE.Vector3(at.x, at.y + 0.8, at.z),
              velocity: new THREE.Vector3(0, 0.9, 0), spread: 0.3, life: 0.9, size: 0.16, color: 0xff7aa8, gravity: -0.3,
            });
          }
        }
        if (now >= this.until) {
          this.subject = null;
          this.rest(now, 1.5);
        }
        break;
      case "walk":
        if (!actor.moving) this.rest(now, 2 + ctx.random() * 5);
        break;
      case "approach":
        if (!actor.moving || now > this.until) {
          ctx.loco.stop(actor);
          if (this.subject && !this.subject.disposed && this.distance(actor, this.subject.object.position) < FEED_RANGE) {
            this.state = "feed";
            this.throws = 3 + Math.floor(ctx.random() * 2);
            this.next = now + 0.4;
          } else {
            this.rest(now, 1);
          }
        }
        break;
      case "feed": {
        const target = this.subject && !this.subject.disposed ? this.subject.object.position : null;
        if (target) actor.faceTarget = { x: target.x, z: target.z };
        if (now >= this.next) {
          if (!target || this.throws <= 0) {
            this.feedCooldown = now + 30 + ctx.random() * 20;
            this.subject = null;
            this.rest(now, 1.5);
            break;
          }
          scatterSeed(ctx, { x: actor.object.position.x, z: actor.object.position.z }, { x: target.x, z: target.z });
          this.throws -= 1;
          this.next = now + 0.9;
        }
        break;
      }
      case "grave":
        this.tendGrave(actor, now);
        break;
      case "idle":
        this.decide(actor, now);
        break;
      default:
        break;
    }
  }

  private rest(now: number, seconds: number) {
    this.state = "idle";
    this.until = now + seconds;
  }

  private shelter(actor: Actor, now: number) {
    if (this.state !== "door") {
      this.ctx.loco.stop(actor);
      this.subject = null;
      this.state = "door";
      this.next = 0;
    }
    if (actor.moving) return;
    const chapel = this.home;
    const spot = this.ctx.loco.freeSpot(chapel, actor, 3) ?? chapel;
    if (this.distance(actor, spot) > 1.3) {
      if (now >= this.next) {
        this.next = now + 3;
        this.walkTo(actor, spot, 1);
      }
    } else {
      actor.faceTarget = { x: chapel.x, z: chapel.z };
    }
  }

  private decide(actor: Actor, now: number) {
    const { ctx } = this;
    if (now < this.until || actor.moving) return;
    if (graveSites.length && now >= this.nextGraveAt) {
      const grave = graveSites[Math.floor(ctx.random() * graveSites.length)];
      const spot = ctx.nav.nearestWalkable(grave.x, grave.z + 0.9, actor.species.radius + 0.05, 4, true) ?? grave;
      if (this.walkTo(actor, spot, 0.8)) {
        this.grave = grave;
        this.state = "grave";
        this.graveStage = "walk";
        this.until = now + 40;
        return;
      }
      this.nextGraveAt = now + 30;
    }
    if (now >= this.feedCooldown) {
      const bird = this.findNearest(actor, ["chicken", "pigeon"], FEED_RANGE);
      if (bird) {
        const from = actor.object.position;
        const dx = from.x - bird.object.position.x;
        const dz = from.z - bird.object.position.z;
        const length = Math.hypot(dx, dz) || 1;
        if (length < 2.6) {
          this.subject = bird;
          this.state = "feed";
          this.throws = 3;
          this.next = now + 0.3;
          return;
        }
        const spot = ctx.nav.nearestWalkable(bird.object.position.x + (dx / length) * 2, bird.object.position.z + (dz / length) * 2, actor.species.radius + 0.05, 3, true);
        if (spot && this.walkTo(actor, spot, 0.8)) {
          this.subject = bird;
          this.state = "approach";
          this.until = now + 12;
          return;
        }
        this.feedCooldown = now + 10;
      }
    }
    if (ctx.random() < 0.4) {
      this.until = now + 3 + ctx.random() * 6;
      return;
    }
    const chapel = this.home;
    this.angle += 0.9 + ctx.random() * 0.6;
    const radius = 4 + ctx.random() * 2;
    const point = ctx.nav.nearestWalkable(chapel.x + Math.cos(this.angle) * radius, chapel.z + Math.sin(this.angle) * radius, actor.species.radius + 0.05, 4, true);
    if (point && this.walkTo(actor, point)) this.state = "walk";
    else this.until = now + 3;
  }

  private tendGrave(actor: Actor, now: number) {
    const grave = this.grave;
    if (!grave) {
      this.rest(now, 1);
      return;
    }
    if (this.graveStage === "walk") {
      if (!actor.moving || now > this.until) {
        this.ctx.loco.stop(actor);
        this.graveStage = "stand";
        this.until = now + 5;
        actor.faceTarget = { x: grave.x, z: grave.z };
      }
      return;
    }
    actor.faceTarget = { x: grave.x, z: grave.z };
    if (now >= this.until) {
      this.grave = null;
      this.nextGraveAt = now + 60 + this.ctx.random() * 40;
      this.rest(now, 2);
    }
  }

  dispose() {
    this.dropLantern();
  }
}

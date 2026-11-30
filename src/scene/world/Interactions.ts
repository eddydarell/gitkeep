import * as THREE from "three";
import type { Actor } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { scatterSeed } from "./seed";

export const SHAKE_DURATION = 0.9;
const FEED_COOLDOWN = 1.5;
const PECK_TIME = 6;
const BALL_FLIGHT = 0.9;
const BALL_REST = 5;
const FETCH_TIMEOUT = 30;

interface Vec3 { x: number; y: number; z: number }

/** Position along a thrown ball's path: a parabolic flight, then one small bounce, ending exactly at `end`. */
export function ballArc(start: Vec3, end: Vec3, t: number, peak = 2.4): Vec3 {
  const clamped = Math.max(0, Math.min(1, t));
  const flight = 0.7;
  let h: number;
  let lift: number;
  if (clamped < flight) {
    const p = clamped / flight;
    h = 0.85 * p;
    lift = start.y + (end.y - start.y) * p + 4 * peak * p * (1 - p);
  } else {
    const q = (clamped - flight) / (1 - flight);
    h = 0.85 + 0.15 * q;
    lift = end.y + 4 * 0.35 * q * (1 - q);
  }
  return { x: start.x + (end.x - start.x) * h, y: lift, z: start.z + (end.z - start.z) * h };
}

/** Tilt (radians) of a dog shaking off water, `age` seconds after it started. */
export function shakeAngle(age: number): number {
  if (age < 0 || age >= SHAKE_DURATION) return 0;
  return 0.25 * Math.sin(age * 25 * Math.PI * 2) * (1 - age / SHAKE_DURATION);
}

interface Peck { actor: Actor; until: number }
interface Ball {
  mesh: THREE.Mesh;
  start: Vec3;
  end: Vec3;
  born: number;
  stage: "flying" | "fetching" | "carried" | "returning" | "resting";
  dogId: string;
  home: Vec2;
  timeoutAt: number;
  restUntil: number;
}
interface Shake { actor: Actor; age: number; nextDropAt: number }

export class Interactions {
  private pecks: Peck[] = [];
  private ball: Ball | null = null;
  private readonly ballGeometry = new THREE.SphereGeometry(0.14, 12, 8);
  private readonly ballMaterial = new THREE.MeshStandardMaterial({ color: 0xd8432e, roughness: 0.6 });
  private lastFeedAt = -10;
  private nextRainSoundAt = 0;
  private readonly lastStage = new Map<string, string | undefined>();
  private shakes: Shake[] = [];

  constructor(private readonly ctx: WorldContext) {
    ctx.onClick((click) => this.handleClick(click));
  }

  private handleClick({ actor, ground }: { actor: Actor | null; ground: Vec2 | null }): boolean {
    if (!actor || actor.disposed || actor.airborne) return false;
    if (actor.wildlife === "chicken" || actor.wildlife === "pigeon") return this.feed(actor);
    if (actor.wildlife === "dog") return this.throwBall(actor, ground);
    return false;
  }

  private feed(clicked: Actor): boolean {
    const { ctx } = this;
    if (ctx.raining) return false;
    const now = ctx.now();
    if (now - this.lastFeedAt < FEED_COOLDOWN) return true;
    this.lastFeedAt = now;
    const at = { x: clicked.object.position.x, z: clicked.object.position.z };
    const towards = new THREE.Vector2(ctx.center.x - at.x, ctx.center.z - at.z);
    if (towards.lengthSq() < 0.01) towards.set(1, 0);
    towards.normalize();
    const from = { x: at.x + towards.x * 3, z: at.z + towards.y * 3 };
    scatterSeed(ctx, from, at, 12);

    const birds = [...ctx.actors.values()]
      .filter((a) => (a.wildlife === "chicken" || a.wildlife === "pigeon") && !a.disposed && !a.airborne && a.mode === "roaming" &&
        Math.hypot(a.object.position.x - at.x, a.object.position.z - at.z) <= 9)
      .sort((a, b) => Math.hypot(a.object.position.x - at.x, a.object.position.z - at.z) - Math.hypot(b.object.position.x - at.x, b.object.position.z - at.z));
    if (!birds.includes(clicked)) birds.unshift(clicked);
    birds.slice(0, 6).forEach((bird, index) => {
      const spot = ctx.loco.freeSpot(at, bird, 3.2);
      bird.nextDecisionAt = now + PECK_TIME;
      this.pecks = this.pecks.filter((p) => p.actor !== bird);
      this.pecks.push({ actor: bird, until: now + PECK_TIME });
      if (spot) ctx.loco.route(bird, spot, { speed: index % 2 ? "run" : "walk" });
      if (index < 2 && ctx.random() < 0.7) ctx.say(bird, bird.wildlife === "pigeon" ? "Coo!" : "Cluck!", 1800);
    });
    return true;
  }

  private throwBall(dog: Actor, ground: Vec2 | null): boolean {
    const { ctx } = this;
    if (this.ball || dog.sleeping || dog.alerted || dog.visit || ctx.underAttack || ctx.raining) return false;
    const pos = { x: dog.object.position.x, z: dog.object.position.z };
    const dist = (p: Vec2) => Math.hypot(p.x - pos.x, p.z - pos.z);
    let target: Vec2 | null = null;
    if (ground && dist(ground) >= 4 && dist(ground) <= 14 && ctx.nav.isWalkable(ground.x, ground.z, 0.3)) target = ground;
    target ??= ctx.nav.randomCell(ctx.random, 0.3, (p) => dist(p) >= 6 && dist(p) <= 9);
    target ??= ctx.nav.randomCell(ctx.random, 0.3, (p) => dist(p) >= 4 && dist(p) <= 14);
    if (!target) return false;
    const towards = new THREE.Vector2(ctx.center.x - pos.x, ctx.center.z - pos.z);
    if (towards.lengthSq() < 0.01) towards.set(1, 0);
    towards.normalize();
    const from = { x: pos.x + towards.x * 3, z: pos.z + towards.y * 3 };
    const now = ctx.now();
    const mesh = new THREE.Mesh(this.ballGeometry, this.ballMaterial);
    mesh.castShadow = true;
    const start = { x: from.x, y: ctx.worldHeight(from.x, from.z, 0) + 1.5, z: from.z };
    const end = { x: target.x, y: ctx.worldHeight(target.x, target.z, 0) + 0.14, z: target.z };
    mesh.position.set(start.x, start.y, start.z);
    ctx.scene.add(mesh);
    this.ball = { mesh, start, end, born: now, stage: "flying", dogId: dog.id, home: pos, timeoutAt: now + FETCH_TIMEOUT, restUntil: 0 };
    this.holdDog(dog, now);
    return true;
  }

  private holdDog(dog: Actor, now: number) {
    dog.nextDecisionAt = now + 3;
    dog.followId = undefined;
  }

  private clearBall() {
    if (!this.ball) return;
    this.ball.mesh.removeFromParent();
    this.ball = null;
  }

  update(delta: number, now: number) {
    this.updatePecks(now);
    this.updateBall(now);
    this.updateRainSounds(now);
    this.updateShake(delta, now);
  }

  private updatePecks(now: number) {
    this.pecks = this.pecks.filter((peck) => {
      const { actor } = peck;
      if (actor.disposed || actor.airborne) return false;
      if (now >= peck.until) {
        actor.tilt.rotation.x = 0;
        return false;
      }
      actor.tilt.rotation.x = actor.moving ? 0 : 0.45 * Math.abs(Math.sin(now * 11 + actor.phase));
      return true;
    });
  }

  private updateBall(now: number) {
    const { ctx } = this;
    const ball = this.ball;
    if (!ball) return;
    const dog = ctx.actors.get(ball.dogId);
    const abort = !dog || dog.disposed || dog.alerted || dog.visit || ctx.underAttack || ctx.raining;
    if (abort && ball.stage !== "resting") {
      this.clearBall();
      return;
    }
    if (ball.stage === "resting") {
      if (now >= ball.restUntil) this.clearBall();
      else if (ball.restUntil - now < 1) ball.mesh.scale.setScalar(Math.max(0.01, ball.restUntil - now));
      return;
    }
    if (!dog) return;
    this.holdDog(dog, now);
    const dogPos = dog.object.position;
    const dogAt = { x: dogPos.x, z: dogPos.z };
    if (now > ball.timeoutAt) {
      this.clearBall();
      return;
    }
    if (ball.stage === "flying") {
      const t = (now - ball.born) / BALL_FLIGHT;
      const p = ballArc(ball.start, ball.end, t);
      ball.mesh.position.set(p.x, p.y, p.z);
      if (t >= 1) {
        ball.stage = "fetching";
        ctx.loco.route(dog, { x: ball.end.x, z: ball.end.z }, { speed: "run" });
      }
      return;
    }
    if (ball.stage === "fetching") {
      if (Math.hypot(dogAt.x - ball.end.x, dogAt.z - ball.end.z) < 1.1) {
        ball.stage = "carried";
        const spot = ctx.loco.freeSpot(ball.home, dog, 3) ?? ball.home;
        ctx.loco.route(dog, spot, { speed: "run" });
      } else if (!dog.moving) {
        ctx.loco.route(dog, { x: ball.end.x, z: ball.end.z }, { speed: "run" });
      }
      return;
    }
    // carried: the ball rides above the dog's head until it is back home.
    const home = ball.home;
    ball.mesh.position.set(dogPos.x + Math.sin(dog.yaw) * 0.4, dogPos.y + 0.5, dogPos.z + Math.cos(dog.yaw) * 0.4);
    if (Math.hypot(dogAt.x - home.x, dogAt.z - home.z) < 2.2 || !dog.moving) {
      if (dog.moving && Math.hypot(dogAt.x - home.x, dogAt.z - home.z) >= 2.2) return;
      ball.stage = "resting";
      ball.restUntil = now + BALL_REST;
      const gx = dogPos.x + Math.sin(dog.yaw) * 0.7;
      const gz = dogPos.z + Math.cos(dog.yaw) * 0.7;
      ball.mesh.position.set(gx, ctx.worldHeight(gx, gz, 0) + 0.14, gz);
      ctx.loco.stop(dog);
      dog.nextDecisionAt = now + 1.5;
      ctx.sound("bark", dogAt);
    }
  }

  private updateRainSounds(now: number) {
    const { ctx } = this;
    if (!ctx.raining) {
      this.nextRainSoundAt = 0;
      return;
    }
    if (this.nextRainSoundAt === 0) this.nextRainSoundAt = now + 2 + ctx.random() * 3;
    if (now < this.nextRainSoundAt) return;
    this.nextRainSoundAt = now + 4 + ctx.random() * 5;
    const animals = [...ctx.actors.values()].filter((a) => !a.disposed && (a.wildlife === "frog" || a.wildlife === "duck"));
    if (!animals.length) return;
    const pick = animals[Math.floor(ctx.random() * animals.length)];
    ctx.sound(pick.wildlife === "duck" ? "quack" : "ribbit", { x: pick.object.position.x, z: pick.object.position.z });
  }

  private updateShake(delta: number, now: number) {
    const { ctx } = this;
    const seen = new Set<string>();
    ctx.actors.forEach((actor) => {
      if (actor.wildlife !== "dog" || actor.disposed) return;
      seen.add(actor.id);
      const stage = actor.visit?.stage;
      if (stage === "leave" && this.lastStage.get(actor.id) !== "leave" && !this.shakes.some((s) => s.actor === actor)) {
        this.shakes.push({ actor, age: 0, nextDropAt: 0 });
      }
      this.lastStage.set(actor.id, stage);
    });
    this.lastStage.forEach((_, id) => { if (!seen.has(id)) this.lastStage.delete(id); });
    this.shakes = this.shakes.filter((shake) => {
      const { actor } = shake;
      if (actor.disposed) return false;
      shake.age += delta;
      if (shake.age >= SHAKE_DURATION) {
        actor.tilt.rotation.z = 0;
        return false;
      }
      actor.tilt.rotation.z = shakeAngle(shake.age);
      if (shake.age >= shake.nextDropAt) {
        shake.nextDropAt = shake.age + 0.07;
        const body = new THREE.Vector3(actor.object.position.x, actor.object.position.y + 0.5, actor.object.position.z);
        ctx.sparks.burst(body, 4, { velocity: new THREE.Vector3(0, 1.2, 0), spread: 2.2, life: 0.5, size: 0.06, color: 0xbfe3ff, gravity: 8 });
      }
      return true;
    });
    void now;
  }

  dispose() {
    this.clearBall();
    this.pecks.forEach((p) => { p.actor.tilt.rotation.x = 0; });
    this.shakes.forEach((s) => { s.actor.tilt.rotation.z = 0; });
    this.pecks = [];
    this.shakes = [];
    this.ballGeometry.dispose();
    this.ballMaterial.dispose();
  }
}

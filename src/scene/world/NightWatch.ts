import * as THREE from "three";
import type { Agent } from "../../types";
import type { Actor } from "../actors/Actor";
import { disposeObject } from "../agents/poses";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { guardDialogue } from "./watchDialogue";

const STOPS = ["watchtower", "gate", "well", "tavern", "market-stall", "blacksmith", "chapel", "house-two-story"] as const;
const GUARDS = 3;

function torch() {
  const group = new THREE.Group();
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.5, 6), new THREE.MeshStandardMaterial({ color: 0x5b3f29 }));
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffb04a }));
  flame.position.y = 0.3;
  group.add(stick, flame);
  group.position.set(0.4, 0.95, 0.3);
  return group;
}

export type WatchRole = "melee" | "hunter" | "mage";

export interface GuardPool {
  /** Patrolling guards who answer an attack; they stop patrolling until `reclaim` gives them back. */
  lend(): Array<{ guard: Actor; role: WatchRole }>;
  /** Guards leaving a fight: back on patrol while the watch is still out, off duty otherwise. */
  reclaim(guards: Actor[]): void;
}

/** Guards who patrol the village between its landmarks while everyone else sleeps. */
export class NightWatch implements GuardPool {
  private guards: Actor[] = [];
  private readonly torches = new Map<string, THREE.Group>();
  private readonly cursor = new Map<string, number>();
  private readonly roles = new Map<string, WatchRole>();
  /** Guards currently fighting, with the watch they belonged to. */
  private readonly lent = new Map<string, number>();
  private generation = 0;
  private serial = 0;
  private route: Vec2[] = [];
  private active = false;
  private grove = false;
  private currentThreat: string | null = null;
  private recentAttacks: string[] = [];
  private readonly flame = new THREE.Vector3();

  constructor(private readonly ctx: WorldContext) {
    ctx.onClick(({ actor }) => this.handleClick(actor));
  }

  get count() {
    return this.guards.filter((guard) => !guard.disposed).length;
  }

  lend() {
    if (!this.active) return [];
    const out = this.guards.filter((guard) => !guard.disposed && guard.mode === "roaming" && !this.lent.has(guard.id));
    out.forEach((guard) => this.lent.set(guard.id, this.generation));
    return out.map((guard) => ({ guard, role: this.roles.get(guard.id) ?? "melee" }));
  }

  reclaim(guards: Actor[]) {
    guards.forEach((guard) => {
      const watch = this.lent.get(guard.id);
      this.lent.delete(guard.id);
      if (guard.disposed) return;
      if (this.active && watch === this.generation) {
        guard.mode = "roaming";
        guard.leaveDeadline = undefined;
        guard.nextDecisionAt = this.ctx.now() + 1 + this.ctx.random() * 2;
      } else this.dismiss(guard);
    });
  }

  private dismiss(guard: Actor) {
    const { ctx } = this;
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    guard.mode = "leaving";
    guard.leaveDeadline = ctx.now() + 40;
    const spot = ctx.loco.freeSpot(tower, guard, 5) ?? tower;
    const leave = () => ctx.remove(guard, { fade: 0.9 });
    if (!ctx.loco.route(guard, spot, { speed: "walk", onArrive: leave })) leave();
  }

  /** While it rains the watch is made up of dryad hunters and an elf mage instead of soldiers. */
  setGrove(on: boolean) {
    this.grove = on;
  }

  setThreat(threat: Actor | null) {
    this.currentThreat = threat?.name ?? null;
    if (!threat) return;
    this.recentAttacks = [threat.name, ...this.recentAttacks.filter((name) => name !== threat.name)].slice(0, 3);
  }

  private handleClick(actor: Actor | null): boolean {
    if (!this.active || !actor || actor.disposed || actor.mode !== "roaming" || !this.guards.includes(actor)) return false;
    const residentIds = new Set([...this.ctx.actors.values()].filter((other) =>
      !other.disposed && other.mode !== "dying" && !other.soldier && !other.ambient && (other.kind === "villager" || other.kind === "agent"),
    ).map((other) => other.id));
    this.ctx.sleepingResidents.forEach((id) => residentIds.add(id));
    const residents = residentIds.size;
    const threats = new Set(["bear", "dragon", "wolf", "boar", "colossus"]);
    const animals = [...this.ctx.actors.values()].filter((other) =>
      !other.disposed && !other.airborne && other.wildlife && !threats.has(other.wildlife),
    ).length;
    this.ctx.loco.stop(actor);
    actor.faceTarget = this.ctx.cameraPosition;
    actor.nextDecisionAt = this.ctx.now() + 4;
    const line = guardDialogue(() => this.ctx.random(), {
      currentThreat: this.currentThreat,
      recentAttacks: this.recentAttacks,
      underAttack: this.ctx.underAttack,
      raining: this.ctx.raining,
      snowy: this.ctx.snowy,
      wetness: this.ctx.wetness,
      residents,
      animals,
      guards: this.count,
    });
    this.ctx.say(actor, line, 4600);
    return true;
  }

  begin() {
    if (this.active) return;
    this.active = true;
    this.generation += 1;
    const { ctx } = this;
    this.route = STOPS.map((name) => ctx.landmark(name)).filter((point): point is Vec2 => point !== null);
    const tower = ctx.landmark("watchtower") ?? ctx.center;
    for (let index = 0; index < GUARDS; index += 1) {
      const id = `night-guard-${++this.serial}`;
      const role: WatchRole = this.grove ? (index === GUARDS - 1 ? "mage" : "hunter") : "melee";
      this.roles.set(id, role);
      const agent: Agent = { id, sessionId: id, name: `Night guard ${this.serial}`, role: role === "mage" ? "Elf mage" : role === "hunter" ? "Dryad hunter" : "Village soldier", state: "idle", kind: "villager", color: "#8192a4" };
      const free = ctx.nav.bestCellNear(tower.x, tower.z, 0.5, 6, (cell) =>
        Math.hypot(cell.x - tower.x, cell.z - tower.z) + (ctx.loco.occupied(cell, 0.4) ? 99 : 0)) ?? tower;
      const guard = ctx.spawn(agent, { soldier: true, position: free, fadeIn: true });
      guard.nextDecisionAt = ctx.now() + 1.5 + index * 2.2;
      this.cursor.set(id, Math.floor((index / GUARDS) * Math.max(1, this.route.length)));
      const lit = torch();
      guard.object.add(lit);
      this.torches.set(id, lit);
      this.guards.push(guard);
    }
  }

  /** Dawn: the guards walk back to the tower and go off duty. */
  end() {
    if (!this.active) return;
    this.active = false;
    this.guards.forEach((guard) => {
      if (guard.disposed || this.lent.has(guard.id)) return;
      this.dismiss(guard);
    });
  }

  update(delta: number, now: number) {
    this.guards = this.guards.filter((guard) => {
      if (!guard.disposed) return true;
      this.roles.delete(guard.id);
      this.lent.delete(guard.id);
      const lit = this.torches.get(guard.id);
      if (lit) {
        lit.removeFromParent();
        disposeObject(lit);
        this.torches.delete(guard.id);
      }
      return false;
    });
    if (!this.guards.length) return;
    this.guards.forEach((guard) => {
      const lit = this.torches.get(guard.id);
      if (lit && Math.random() < delta * 28) {
        lit.getWorldPosition(this.flame);
        this.flame.y += 0.32;
        this.ctx.flames.emit({
          position: this.flame, velocity: new THREE.Vector3(0, 0.9, 0), spread: 0.35, life: 0.5, size: 0.22, color: Math.random() < 0.5 ? 0xff9a3a : 0xffd070,
        });
      }
      if (!this.active || guard.mode !== "roaming" || guard.moving || now < guard.nextDecisionAt || !this.route.length) return;
      const next = ((this.cursor.get(guard.id) ?? 0) + 1) % this.route.length;
      this.cursor.set(guard.id, next);
      const stop = this.route[next];
      const spot = this.ctx.loco.freeSpot(stop, guard, 3) ?? stop;
      guard.nextDecisionAt = now + 2;
      this.ctx.loco.route(guard, spot, {
        speed: "walk",
        onArrive: () => {
          guard.nextDecisionAt = this.ctx.now() + 2.5 + this.ctx.random() * 3.5;
          guard.faceTarget = { x: stop.x, z: stop.z };
        },
      });
    });
  }

  dispose() {
    this.torches.forEach((lit) => {
      lit.removeFromParent();
      disposeObject(lit);
    });
    this.torches.clear();
  }
}

import type { AgentActivity } from "../../types";
import type { Actor } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";

export const LOST_LINES = [
  "Where am I? This isn't my realm.",
  "I don't recognize this place... or this century.",
  "Wasn't there a terminal here a moment ago?",
  "I think I took a wrong turn through time.",
  "How do I get back to my own realm?",
  "These aren't the coordinates I entered.",
];

interface TravelerContext {
  random(): number;
  say(actor: Actor, line: string): void;
  freeSpot(target: Vec2, actor: Actor): Vec2 | null;
  route(actor: Actor, target: Vec2, onArrive: () => void): boolean;
}

interface TravelerState {
  anchor: Vec2;
  angle: number;
  side: number;
  nextPace: number;
  nextLook: number;
  nextSpeech: number;
  lastLine: number;
}

/** A visitor paces locally and looks around without changing their actual work status. */
export class TimeTraveler {
  private readonly states = new WeakMap<Actor, TravelerState>();
  private nextSpeech = 0;

  constructor(private readonly ctx: TravelerContext) {}

  line(actor: Actor): string {
    const state = this.states.get(actor);
    let index = Math.floor(this.ctx.random() * LOST_LINES.length) % LOST_LINES.length;
    if (state && index === state.lastLine) index = (index + 1) % LOST_LINES.length;
    if (state) state.lastLine = index;
    return LOST_LINES[index];
  }

  forget(actor: Actor) {
    if (!this.states.has(actor)) return;
    this.states.delete(actor);
    actor.tilt.rotation.z = 0;
    if (!actor.greet) actor.tilt.rotation.y = 0;
    if (!actor.moving && !actor.greet) actor.faceTarget = null;
  }

  update(actor: Actor, activity: AgentActivity, now: number) {
    if (!actor.foreign || actor.kind !== "agent") { this.forget(actor); return; }
    if (actor.disposed || actor.mode !== "roaming" || actor.greet) return;
    let state = this.states.get(actor);
    if (!state) {
      state = {
        anchor: { x: actor.object.position.x, z: actor.object.position.z },
        angle: this.ctx.random() * Math.PI * 2, side: 1,
        nextPace: now + 2 + this.ctx.random() * 3,
        nextLook: now + 0.5,
        nextSpeech: now + 3 + this.ctx.random() * 6,
        lastLine: -1,
      };
      this.states.set(actor, state);
    }
    if (now >= state.nextSpeech && now >= this.nextSpeech) {
      this.ctx.say(actor, this.line(actor));
      state.nextSpeech = now + 25 + this.ctx.random() * 20;
      this.nextSpeech = now + 8;
    }
    // Leave permission requests and existing paths (including following a parent) undisturbed.
    if (activity === "permission" || actor.moving) {
      actor.tilt.rotation.z = 0;
      actor.tilt.rotation.y = 0;
      return;
    }
    const position = actor.object.position;
    if (Math.hypot(position.x - state.anchor.x, position.z - state.anchor.z) > 5) {
      state.anchor = { x: position.x, z: position.z };
    }
    actor.tilt.rotation.z = Math.sin(now * 3.2 + actor.phase) * 0.025;
    actor.tilt.rotation.y = Math.sin(now * 1.8 + actor.phase) * 0.12;
    if (now >= state.nextLook) {
      const angle = state.angle + (this.ctx.random() - 0.5) * Math.PI * 1.6;
      actor.faceTarget = { x: position.x + Math.sin(angle) * 3, z: position.z + Math.cos(angle) * 3 };
      state.nextLook = now + 1.5 + this.ctx.random() * 2;
    }
    if (now < state.nextPace) return;
    state.side *= -1;
    const target = { x: state.anchor.x + Math.sin(state.angle) * state.side * 1.7, z: state.anchor.z + Math.cos(state.angle) * state.side * 1.7 };
    const spot = this.ctx.freeSpot(target, actor);
    state.nextPace = now + 4 + this.ctx.random() * 4;
    if (!spot || Math.hypot(spot.x - state.anchor.x, spot.z - state.anchor.z) > 4) return;
    this.ctx.route(actor, spot, () => { if (!actor.disposed && actor.mode === "roaming") state!.nextLook = 0; });
  }
}

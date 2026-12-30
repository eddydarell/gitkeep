import type { Actor } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";
import { beginGreeting, endGreeting, GREET_SECONDS } from "./Greetings";

export type SocialAction = "wave" | "nod" | "chat";

export const GREETING_LINES = [
  "Good day to you!",
  "Well met, friend!",
  "Morning! Lovely day for it.",
  "Ah, there you are!",
  "Hail, neighbour!",
  "Hello there!",
];

export const NOD_LINES = [
  "Afternoon.",
  "Good day.",
  "Well met.",
  "Mm-hm.",
  "Aye.",
  "Quite so.",
];

export const VILLAGER_CHAT_LINES = [
  "Busy day in the village, isn't it?",
  "Have you seen the market stall today?",
  "The tavern smells wonderful.",
  "They say a dragon lives past the hills.",
  "Mind the puddles after the rain.",
  "The chapel bell keeps good time.",
  "Let us hope for a quiet night.",
  "Did you hear the bard is back?",
];

export const WEATHER_STATION_CHAT_LINES = [
  "That mast behind the guild hall wasn't there yesterday.",
  "No village smith could make metal that strange.",
  "Do you think it fell from the stars?",
  "It points at the clouds as if it's listening to them.",
  "The guildmaster swears nobody ordered that tower.",
];

export const VILLAGER_TO_AGENT_LINES = [
  "How goes the quest?",
  "Good luck with your work!",
  "Anything I can carry for you?",
  "You agents are always so busy.",
  "May your tests all pass.",
  "The guild hall is lively today.",
];

export const AGENT_TO_VILLAGER_LINES = [
  "The quest is underway. All is well.",
  "Just shipping a small change.",
  "Tests are green, praise the keep!",
  "I'm untangling a stubborn bug.",
  "Almost done with this task.",
  "Busy with a quest for the guild.",
];

export const AGENT_CHAT_LINES = [
  "Found the bug yet?",
  "Almost there — one more test.",
  "Have you tried turning it off and on?",
  "Green build ahead, I can feel it.",
  "This issue is trickier than it looked.",
  "The guild is busy today.",
];

export const SUCCESS_REACTIONS = [
  "Well done!",
  "Splendid work!",
  "A fine result!",
  "That deserves a toast!",
  "Bravo!",
];

export const FAILURE_REACTIONS = [
  "Don't fret — try again!",
  "A tough break. Keep at it!",
  "Next time will be better!",
  "Chin up!",
];

function pickLine(lines: string[], random: () => number, previous?: string): string {
  const pool = previous !== undefined && lines.length > 1 ? lines.filter((line) => line !== previous) : lines;
  return pool[Math.floor(random() * pool.length) % pool.length];
}

export function greetingLine(random: () => number, previous?: string): string {
  return pickLine(GREETING_LINES, random, previous);
}

export function nodLine(random: () => number, previous?: string): string {
  return pickLine(NOD_LINES, random, previous);
}

export function conversationLine(
  speaker: Pick<Actor, "kind" | "role" | "name">,
  listener: Pick<Actor, "kind" | "role" | "name">,
  random: () => number,
  previous?: string,
  weatherStationVisible = false,
): string {
  const regularPool = speaker.kind === "agent" && listener.kind === "agent"
    ? AGENT_CHAT_LINES
    : speaker.kind === "agent"
      ? AGENT_TO_VILLAGER_LINES
      : listener.kind === "agent"
        ? VILLAGER_TO_AGENT_LINES
        : VILLAGER_CHAT_LINES;
  const pool = weatherStationVisible && (speaker.kind === "villager" || listener.kind === "villager")
    ? [...WEATHER_STATION_CHAT_LINES, ...regularPool]
    : regularPool;
  return pickLine(pool, random, previous);
}

export function reactionLine(outcome: "success" | "failure", random: () => number, previous?: string): string {
  return pickLine(outcome === "success" ? SUCCESS_REACTIONS : FAILURE_REACTIONS, random, previous);
}

/** Normal villagers and live agents can take part in village life; soldiers, wildlife and fixture NPCs cannot. */
export function isSocialActor(actor: Actor): boolean {
  return (actor.kind === "agent" || actor.kind === "villager")
    && !actor.disposed && !actor.airborne && !actor.soldier && !actor.worldActor && !actor.ambient && !actor.resident
    && !actor.parentActorId && !actor.dyingAt && !actor.leaveDeadline && actor.mode === "roaming"
    && !actor.sleeping && !actor.greet && !actor.listening && !actor.fight && !actor.waitingForSubagents
    && actor.state !== "attention" && !actor.permission;
}

/** Chooses a fitting social action from proximity and whether both characters have stopped. */
export function chooseSocialAction(distance: number, bothStill: boolean, random: () => number): SocialAction {
  const roll = random();
  if (bothStill && distance <= 4.6) {
    if (roll < 0.58) return "chat";
    if (roll < 0.84) return "wave";
    return "nod";
  }
  if (distance <= 3.4) {
    if (roll < 0.42) return "wave";
    if (roll < 0.76) return "nod";
    return "chat";
  }
  return "nod";
}

interface ActiveChat {
  a: Actor;
  b: Actor;
  until: number;
  nextLineAt: number;
  speaker: 0 | 1;
  lastLine?: string;
}

const pairKey = (a: { id: string }, b: { id: string }) => (a.id < b.id ? `${a.id}\u0000${b.id}` : `${b.id}\u0000${a.id}`);
const positionOf = (actor: Actor): Vec2 => ({ x: actor.object.position.x, z: actor.object.position.z });

/**
 * Ambient village social life: neighbours and agents greet passing friends with a wave or nod, stop for short
 * conversations and react when an agent's work succeeds or fails.
 */
export class Social {
  private readonly actorReadyAt = new Map<string, number>();
  private readonly pairReadyAt = new Map<string, number>();
  private readonly chats: ActiveChat[] = [];
  private nextScanAt = 0;
  private nextBubbleAt = 0;
  private nextOutcomeReactionAt = 0;
  private lastReactionLine: string | undefined;

  constructor(private readonly ctx: WorldContext) {
    ctx.onOutcome((outcome, at, agent) => this.reactToOutcome(outcome, at, agent));
  }

  private prune(now: number) {
    if (this.actorReadyAt.size > 300) {
      this.actorReadyAt.forEach((at, id) => { if (at + 60 < now) this.actorReadyAt.delete(id); });
    }
    if (this.pairReadyAt.size > 400) {
      this.pairReadyAt.forEach((at, key) => { if (at + 60 < now) this.pairReadyAt.delete(key); });
    }
  }

  private speak(actor: Actor, line: string, now: number, ms: number) {
    if (now < this.nextBubbleAt) return;
    this.nextBubbleAt = now + 1.1 + this.ctx.random() * 1.1;
    this.ctx.say(actor, line, ms);
  }

  private startInteraction(kind: SocialAction, a: Actor, b: Actor, now: number) {
    const atA = positionOf(a);
    const atB = positionOf(b);
    const duration = kind === "chat" ? 6 + this.ctx.random() * 4 : kind === "wave" ? GREET_SECONDS.wave : 1.3 + this.ctx.random() * 0.7;
    const cooldown = kind === "chat" ? 28 + this.ctx.random() * 15 : 16 + this.ctx.random() * 14;
    this.pairReadyAt.set(pairKey(a, b), now + duration + cooldown);
    this.actorReadyAt.set(a.id, now + duration + cooldown * 0.55);
    this.actorReadyAt.set(b.id, now + duration + cooldown * 0.55);

    if (kind === "chat") {
      beginGreeting(a, "chat", now, atB, this.ctx.loco, duration);
      beginGreeting(b, "chat", now, atA, this.ctx.loco, duration);
      this.chats.push({ a, b, until: now + duration, nextLineAt: now + 0.15, speaker: this.ctx.random() < 0.5 ? 0 : 1 });
      return;
    }
    if (kind === "wave") {
      beginGreeting(a, "wave", now, atB, this.ctx.loco);
      beginGreeting(b, "wave", now, atA, this.ctx.loco);
      if (this.ctx.random() < 0.72) {
        const speaker = this.ctx.random() < 0.5 ? a : b;
        this.speak(speaker, greetingLine(() => this.ctx.random()), now, 2400);
      }
      return;
    }
    for (const [actor, other] of [[a, atB], [b, atA]] as const) {
      actor.faceTarget = { x: other.x, z: other.z };
      actor.greet = { kind: "nod", startedAt: now, until: now + duration, up: false };
      actor.nextDecisionAt = Math.max(actor.nextDecisionAt, now + duration + 0.6);
    }
    if (this.ctx.random() < 0.3) {
      const speaker = this.ctx.random() < 0.5 ? a : b;
      this.speak(speaker, nodLine(() => this.ctx.random()), now, 1600);
    }
  }

  private updateChats(now: number) {
    for (let index = this.chats.length - 1; index >= 0; index -= 1) {
      const chat = this.chats[index];
      const aValid = !chat.a.disposed && chat.a.mode === "roaming" && chat.a.greet?.kind === "chat";
      const bValid = !chat.b.disposed && chat.b.mode === "roaming" && chat.b.greet?.kind === "chat";
      if (!aValid || !bValid) {
        if (aValid) endGreeting(chat.a);
        if (bValid) endGreeting(chat.b);
        this.chats.splice(index, 1);
        continue;
      }
      if (now >= chat.until) {
        this.chats.splice(index, 1);
        continue;
      }
      if (now < chat.nextLineAt) continue;
      const speaker = chat.speaker === 0 ? chat.a : chat.b;
      const listener = chat.speaker === 0 ? chat.b : chat.a;
      if (now >= this.nextBubbleAt) {
        const line = conversationLine(speaker, listener, () => this.ctx.random(), chat.lastLine, Boolean(this.ctx.weatherStationVisible));
        this.speak(speaker, line, now, 2600);
        chat.lastLine = line;
      }
      chat.speaker = chat.speaker === 0 ? 1 : 0;
      chat.nextLineAt = now + 2.4 + this.ctx.random() * 1.4;
    }
  }

  private scan(now: number) {
    this.nextScanAt = now + 0.3 + this.ctx.random() * 0.2;
    if (this.ctx.underAttack) return;
    this.prune(now);
    if (this.chats.length >= 4) return;
    const actors = [...this.ctx.actors.values()].filter((actor) => isSocialActor(actor) && (this.actorReadyAt.get(actor.id) ?? 0) <= now);
    if (actors.length < 2) return;
    let started = 0;
    for (let i = 0; i < actors.length && started < 2; i += 1) {
      const a = actors[i];
      if ((this.actorReadyAt.get(a.id) ?? 0) > now) continue;
      for (let j = i + 1; j < actors.length && started < 2; j += 1) {
        const b = actors[j];
        if ((this.actorReadyAt.get(b.id) ?? 0) > now) continue;
        const bothStill = !a.moving && !b.moving;
        const maxDistance = bothStill ? 4.6 : 3.4;
        const distance = Math.hypot(a.object.position.x - b.object.position.x, a.object.position.z - b.object.position.z);
        if (distance > maxDistance) continue;
        if ((this.pairReadyAt.get(pairKey(a, b)) ?? 0) > now) continue;
        const kind = chooseSocialAction(distance, bothStill, () => this.ctx.random());
        this.startInteraction(kind, a, b, now);
        started += 1;
        break;
      }
    }
  }

  private reactToOutcome(outcome: "success" | "failure", at: Vec2, agent: { id: string }) {
    const now = this.ctx.now();
    if (this.ctx.underAttack || now < this.nextOutcomeReactionAt) return;
    this.nextOutcomeReactionAt = now + 7 + this.ctx.random() * 5;
    if (this.ctx.random() < 0.2) return;
    const candidates = [...this.ctx.actors.values()]
      .filter((actor) => actor.id !== agent.id && isSocialActor(actor)
        && (this.actorReadyAt.get(actor.id) ?? 0) <= now
        && Math.hypot(actor.object.position.x - at.x, actor.object.position.z - at.z) <= 7)
      .sort((left, right) => Math.hypot(left.object.position.x - at.x, left.object.position.z - at.z) - Math.hypot(right.object.position.x - at.x, right.object.position.z - at.z));
    if (!candidates.length) return;
    const actor = candidates[Math.floor(this.ctx.random() * Math.min(candidates.length, 3)) % Math.min(candidates.length, 3)];
    const kind = outcome === "success" ? "wave" : "nod";
    const duration = outcome === "success" ? 2.4 : 2;
    beginGreeting(actor, kind, now, at, this.ctx.loco, duration);
    this.lastReactionLine = reactionLine(outcome, () => this.ctx.random(), this.lastReactionLine);
    this.speak(actor, this.lastReactionLine, now, 2400);
    this.actorReadyAt.set(actor.id, now + duration + 10 + this.ctx.random() * 8);
    this.pairReadyAt.set(pairKey(actor, agent), now + duration + 24 + this.ctx.random() * 12);
  }

  update(_delta: number, now: number) {
    this.updateChats(now);
    if (now >= this.nextScanAt) this.scan(now);
  }

  dispose() {
    this.chats.forEach((chat) => {
      if (chat.a.greet?.kind === "chat") endGreeting(chat.a);
      if (chat.b.greet?.kind === "chat") endGreeting(chat.b);
    });
    this.chats.length = 0;
  }
}

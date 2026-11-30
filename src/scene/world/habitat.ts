import type { Actor } from "../actors/Actor";
import type { Vec2 } from "../nav/NavGrid";
import type { WorldContext } from "./context";

export type HabitatFilter = (point: Vec2) => boolean;

const near = (point: Vec2, anchor: Vec2 | null, distance: number) =>
  anchor !== null && Math.hypot(point.x - anchor.x, point.z - anchor.z) < distance;

/** Where each kind of creature or person likes to be, expressed as a filter over walkable points. */
export function habitatFor(ctx: WorldContext, actor: Pick<Actor, "species" | "kind" | "role" | "name">, maxRadius: number): HabitatFilter {
  const identity = `${actor.role} ${actor.name}`.toLowerCase();
  const well = ctx.landmark("well") ?? ctx.landmark("market-stall") ?? ctx.center;
  if (actor.kind === "agent") {
    const hall = ctx.landmark("house-two-story") ?? ctx.center;
    return (point) => near(point, hall, 10.5);
  }
  if (/rabbit|hare|fox|stag|bear/.test(identity)) {
    return (point) => Math.hypot(point.x - well.x, point.z - well.z) > maxRadius * 0.58;
  }
  if (/pigeon|chicken|hen/.test(identity)) return (point) => near(point, well, 5.5);
  const lanes = ["blacksmith", "tavern", "cottage-small"].map((name) => ctx.landmark(name)).filter((point): point is Vec2 => point !== null);
  if (/\brat\b/.test(identity)) {
    return (point) => !near(point, well, 3.5) && lanes.some((lane) => near(point, lane, 6));
  }
  if (/\bcat\b/.test(identity)) {
    const places = [...lanes, well];
    return (point) => places.some((place) => near(point, place, 7));
  }
  return () => true;
}

/** The landmark a creature or person is drawn to. */
export function interestFor(ctx: WorldContext, actor: Pick<Actor, "kind" | "role" | "name">): string {
  const role = `${actor.role} ${actor.name}`.toLowerCase();
  if (actor.kind === "agent") return "house-two-story";
  if (role.includes("cat")) return "blacksmith";
  if (role.includes("rat")) return "tavern";
  if (/pigeon|chicken|hen/.test(role)) return "well";
  if (role.includes("baker") || role.includes("woman")) return "tavern";
  if (role.includes("herbal")) return "well";
  if (role.includes("garden")) return "cottage-small";
  if (role.includes("scribe") || role.includes("research")) return "chapel";
  void ctx;
  return "market-stall";
}

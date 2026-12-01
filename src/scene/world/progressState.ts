import type { SceneEventKind } from "../../statsTypes";

/** Village-wide modifiers from realm level; read by combat. */
export const progressState = { extraGuards: 0, defenderStrength: 1 };

type Sink = (kind: SceneEventKind) => void;
let sink: Sink | null = null;
const lastEmit = new Map<SceneEventKind, number>();

export function setSceneEventSink(next: Sink | null) {
  sink = next;
}

/** Reports a village event (raid repelled, dragon slain, Santa caught, grave) to stats; `cooldownMs` collapses bursts. */
export function emitSceneEvent(kind: SceneEventKind, cooldownMs = 0) {
  const now = Date.now();
  if (cooldownMs && now - (lastEmit.get(kind) ?? -Infinity) < cooldownMs) return;
  lastEmit.set(kind, now);
  sink?.(kind);
}

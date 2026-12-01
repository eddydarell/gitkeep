import { normalizeBallad } from "./balladLogic";

export interface BalladSession {
  title: string;
  agent: string;
  outcome: string;
}

export interface Ballad {
  lines: string[];
  source: "ollama" | "template";
  model?: string;
  coverage: { since: number; sessions: BalladSession[] };
}

const url = (realmId: string) => `/api/ballad/${encodeURIComponent(realmId)}`;
const HEADERS = { "Content-Type": "application/json", "X-Gitkeep-Request": "1" };

async function read(response: Response): Promise<Ballad> {
  if (!response.ok) throw new Error("The bard lost his voice.");
  const ballad = normalizeBallad(await response.json());
  if (!ballad) throw new Error("The bard had no song.");
  return ballad;
}

export async function fetchBallad(realmId: string): Promise<Ballad> {
  return read(await fetch(url(realmId)));
}

export async function recomposeBallad(realmId: string): Promise<Ballad> {
  return read(await fetch(url(realmId), { method: "POST", headers: HEADERS, body: "{}" }));
}

export async function markBalladPerformed(realmId: string): Promise<void> {
  await fetch(`${url(realmId)}/performed`, { method: "POST", headers: HEADERS, body: "{}" });
}

/** A made-up ballad for the demo realm, which has no server data. */
export function demoBallad(realm = "Emberfall"): Ballad {
  const sessions: BalladSession[] = [
    { title: "A new session begins", agent: "Orion", outcome: "thinking" },
    { title: "A security review", agent: "Valen", outcome: "in progress" },
    { title: "A research step", agent: "Pip", outcome: "finished" },
  ];
  return {
    lines: [
      `Oh, gather round, ye folk of ${realm},`,
      "Brave Orion woke to plan the day,",
      "Valen read each line with careful eye,",
      "And no sly bug could slip away!",
      "Spark the apprentice lent a hand,",
      "Pip the scribe wrote notes with cheer,",
      "So sing, so sing, for the work is done,",
      `And all is well in ${realm} here!`,
    ],
    source: "template",
    coverage: { since: Date.now() - 24 * 60 * 60 * 1000, sessions },
  };
}

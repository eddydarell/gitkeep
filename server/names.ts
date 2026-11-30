import type { Agent } from "../src/types.js";

/**
 * Names for agents. None of them contain a role keyword the scene uses to pick a model
 * (king, mage, doc, code, review ...), so a name never changes how an agent looks.
 */
export const AGENT_NAMES = [
  "Aldric", "Bram", "Cedric", "Dara", "Edda", "Fenn", "Garrick", "Hilda", "Isolde", "Joren", "Kaelen", "Lyra", "Mirren",
  "Nyx", "Orla", "Perrin", "Quill", "Rhea", "Soren", "Tamsin", "Ulric", "Vesper", "Wren", "Xanthe", "Yara", "Zephyr",
  "Alder", "Briar", "Corin", "Dorian", "Elowen", "Finnian", "Gwen", "Hollis", "Ione", "Jasper", "Kestrel", "Lorcan",
  "Maren", "Nell", "Osric", "Petra", "Rowena", "Silas", "Thea", "Una", "Viggo", "Willa", "Yorick", "Zora",
] as const;

/** Names already used by the villagers and demo party, so a live agent never shares one. */
const RESERVED = new Set(["Mara", "Eli", "Rowan", "Ada", "Orion", "Valen", "Pip", "Spark"]);

const DEFAULT_NAME = /^Agent(\s|$)/;

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function roman(value: number): string {
  const numerals: Array<[number, string]> = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let rest = value;
  let text = "";
  for (const [size, symbol] of numerals) {
    while (rest >= size) {
      text += symbol;
      rest -= size;
    }
  }
  return text;
}

/**
 * A name derived from the session id, so the same session always starts from the same one.
 * If it is taken, the next free name is used; once every name is in use, a numeral is added.
 */
export function pickAgentName(sessionId: string, taken: ReadonlySet<string>): string {
  const start = hash(sessionId) % AGENT_NAMES.length;
  for (let round = 0; round < 100; round += 1) {
    for (let step = 0; step < AGENT_NAMES.length; step += 1) {
      const base = AGENT_NAMES[(start + step) % AGENT_NAMES.length];
      const name = round === 0 ? base : `${base} ${roman(round + 1)}`;
      if (!taken.has(name) && !RESERVED.has(name)) return name;
    }
  }
  return `Agent ${sessionId.slice(-6)}`;
}

/**
 * Gives every agent a unique, human name. Agents that already had a name keep it, so names
 * stay put as the list refreshes; the rest get new ones.
 */
export function assignAgentNames(next: Agent[], previous: readonly Agent[]): Agent[] {
  const known = new Map<string, string>();
  previous.forEach((agent) => {
    if (agent.kind === "agent" && !DEFAULT_NAME.test(agent.name)) known.set(agent.sessionId, agent.name);
  });
  const taken = new Set<string>();
  const kept = next.map((agent) => {
    if (agent.kind !== "agent") return undefined;
    const name = known.get(agent.sessionId);
    if (!name || taken.has(name)) return undefined;
    taken.add(name);
    return name;
  });
  return next.map((agent, index) => {
    if (agent.kind !== "agent") return agent;
    const name = kept[index] ?? pickAgentName(agent.sessionId, taken);
    taken.add(name);
    return name === agent.name ? agent : { ...agent, name };
  });
}

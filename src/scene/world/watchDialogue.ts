export interface WatchReport {
  currentThreat: string | null;
  recentAttacks: readonly string[];
  underAttack: boolean;
  residents: number;
  animals: number;
  guards: number;
}

const WATCH_LINES = [
  "I swear this torch burns brighter when I have company.",
  "Gate, well, tavern, market... a guard learns every cobblestone by name.",
  "If you hear an owl, it is probably an owl. Probably.",
  "My boots are holding up well. The left one squeaks on the chapel path.",
  "I keep the watchtower in sight, even when the path takes me elsewhere.",
];

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))];
}

export function guardDialogue(random: () => number, report: WatchReport): string {
  const topic = random();
  if (topic < 1 / 3) {
    if (report.underAttack && report.currentThreat) {
      return `We're holding the line against ${report.currentThreat}. Keep to safety.`;
    }
    if (report.recentAttacks.length > 1) {
      return `The latest alarm was ${report.recentAttacks[0]}; before that, ${report.recentAttacks[1]}. I keep watch either way.`;
    }
    if (report.recentAttacks.length) {
      return `The last alarm was ${report.recentAttacks[0]}. I still keep an eye on the hills.`;
    }
    return "No attacks on my watch yet. Let's keep it that way.";
  }
  if (topic < 2 / 3) {
    return `Watch report: ${report.residents} residents, ${report.animals} animals, and ${report.guards} guards on patrol.`;
  }
  return pick(WATCH_LINES, random);
}

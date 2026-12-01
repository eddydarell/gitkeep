import type { BalladInput } from "./input.js";

export type Rng = () => number;
const MAX = 60;
const pick = <T,>(items: T[], rng: Rng): T => items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
const trim = (line: string) => (line.length <= MAX ? line : `${line.slice(0, MAX - 1).trimEnd()}…`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const GENERIC: string[][] = [
  ["Oh the hearth is warm, the ale is deep,", "The watchmen nod, the cattle sleep,", "No quest was sung, no foe was met,", "Yet the realm stands strong and standing yet.", "So raise a cup to a quiet day,", "And ready the quills for the break of day."],
  ["The banners hang in a gentle breeze,", "The scribes are idle, taking their ease,", "No dragon came and no bug was slain,", "But peace is a song worth singing again.", "So fill your mugs and hum along,", "Tomorrow we'll have a braver song."],
];

/** A short, rhyming-ish folk ballad built only from counts and names. */
export function templateBallad(input: BalladInput, rng: Rng = Math.random): string[] {
  const { sessions, counts, commits } = input;
  const quiet = !sessions.length && !commits.length && !counts.failures && !counts.sessionsFinished;
  if (quiet) return pick(GENERIC, rng).slice(0, 4 + Math.floor(rng() * 3)).map(trim);

  const lines: string[] = [];
  lines.push(pick([`Hear ye, hear ye, of ${input.realm} fair,`, `Gather round, for ${input.realm} has tales to share,`, `Sing high of ${input.realm}, good folk, beware,`], rng));
  const rhymeA = pick([["Brave scribes at work in the morning air,", "Their tireless pens beyond compare."], ["Our scribes were up before the dawn,", "And toiled on till the light was gone."]], rng);
  lines.push(...rhymeA);

  const named = sessions.slice(0, 2);
  named.forEach((s) => {
    const verb = s.outcome === "failure" ? pick(["stumbled", "met a snag"], rng) : s.outcome === "success" ? pick(["triumphed", "won the day"], rng) : "still toils";
    lines.push(trim(`${s.agent} ${verb} on ${s.title.toLowerCase()},`));
  });
  if (named.length) lines.push(pick(["And the tavern cheered them all the way.", "While the minstrels sang along the way."], rng));

  if (counts.sessionsFinished) lines.push(trim(`${plural(counts.sessionsFinished, "quest")} done, the tally told,`), pick(["Worth more than a chest of gold.", "Each one a tale for young and old."], rng));
  const toolTotal = Object.values(counts.tools).reduce((a, b) => a + b, 0);
  if (toolTotal) lines.push(trim(`${plural(toolTotal, "tool")} swung with steady hand,`), "Across the keep and through the land.");
  if (counts.filesChanged) lines.push(trim(`${plural(counts.filesChanged, "scroll")} were mended through,`));
  if (counts.raidsRepelled) lines.push(trim(`${plural(counts.raidsRepelled, "raid")} were beaten back,`), "The gates held firm against attack.");
  if (counts.failures) lines.push(trim(`${plural(counts.failures, "stumble")} were met and mourned,`), "Yet no one's spirit there was torn.");
  if (commits[0]) lines.push(trim(`A deed was sealed: "${commits[0].slice(0, 36)}"`));

  const closing = pick([["So raise your cups, the realm stands tall,", "And the bard will sing it for you all!"], ["Now fill your mugs and sing with me,", "Of code and crown and victory!"]], rng);
  const body = lines.slice(0, 10 - 2);
  const out = [...body, ...closing].map(trim);
  return out.length >= 4 ? out.slice(0, 10) : [...out, "Hey nonny nonny, hey!"];
}

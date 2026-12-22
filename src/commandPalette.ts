export interface Command {
  id: string;
  label: string;
  description: string;
  keywords?: string;
  run: () => void;
}

export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    const text = `${command.label} ${command.description} ${command.keywords ?? ""}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export type LyricsFrequency = "off" | "sometimes" | "often";

export function lyricsFrequency(value: string | null): LyricsFrequency {
  return value === "sometimes" || value === "often" ? value : "off";
}

export function scheduleLyrics(frequency: LyricsFrequency, onDue: () => void): () => void {
  if (frequency === "off") return () => {};
  const [min, max] = frequency === "sometimes" ? [5, 10] : [2, 5];
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    timer = setTimeout(() => {
      schedule();
      onDue();
    }, (min + Math.random() * (max - min)) * 60_000);
  };
  schedule();
  return () => clearTimeout(timer);
}

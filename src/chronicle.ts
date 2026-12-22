export function formatChronicleContent(content: string): string {
  try {
    const value: unknown = JSON.parse(content);
    return value && typeof value === "object" ? JSON.stringify(value, null, 2) : content;
  } catch {
    return content;
  }
}

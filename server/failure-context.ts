export interface FailureContext {
  prompt?: string;
  responses: string[];
  error?: { type?: string; message?: string; status?: number };
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
const bounded = (value: unknown, limit: number) => typeof value === "string" && value.trim() ? value.slice(0, limit) : undefined;

/** Select only user and assistant text from the failed turn; omit reasoning, tool inputs and tool outputs. */
export function extractFailureContext(messages: unknown, failure: unknown, at: number): FailureContext {
  const list = (Array.isArray(messages) ? messages : []).map(record).filter((message) => {
    const created = record(message.time).created;
    return typeof created === "number" && created <= at;
  }).sort((a, b) => Number(record(a.time).created) - Number(record(b.time).created));
  let promptIndex = -1;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].type === "user") { promptIndex = index; break; }
  }
  const prompt = promptIndex >= 0 ? bounded(list[promptIndex].text, 8000) : undefined;
  const responses = (promptIndex < 0 ? [] : list.slice(promptIndex + 1)).filter((message) => message.type === "assistant")
    .flatMap((message) => Array.isArray(message.content) ? message.content.map(record).filter((part) => part.type === "text").map((part) => bounded(part.text, 4000)).filter((part): part is string => Boolean(part)) : [])
    .slice(-3);
  const err = record(failure);
  const type = bounded(err.type, 100);
  const message = bounded(err.message, 2000);
  const status = typeof err.status === "number" && Number.isFinite(err.status) ? err.status : undefined;
  return { prompt, responses, error: type || message || status !== undefined ? { type, message, status } : undefined };
}

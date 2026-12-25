import "server-only";

/** the first `max` characters of an answer as text, however long it goes on, and whether there was more */
export async function readStart(r: Response, max: number): Promise<{ text: string; more: boolean }> {
  if (!r.body) return { text: "", more: false };
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (text.length <= max) {
    const { done, value } = await reader.read();
    text += done ? decoder.decode() : decoder.decode(value, { stream: true });
    if (done) break;
  }
  if (text.length <= max) return { text, more: false };
  void reader.cancel().catch(() => {});
  return { text: text.slice(0, max), more: true };
}

/** an answer from outside as text; one longer than `max` characters is an error, and the rest of it is never read */
export async function readCapped(r: Response, max: number): Promise<string> {
  const { text, more } = await readStart(r, max);
  if (more) throw new Error(`the answer is longer than ${max} characters`);
  return text;
}

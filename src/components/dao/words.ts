// Small bits of text the votes, the cards and the browser's tab share. Nothing here reads anything,
// so the server can use it too.
import { ranked, top, type Poll } from "@/lib/poll-rules";
import { cleanText } from "@/lib/text";

/** a title as one line; somebody else wrote it, so characters nobody sees go */
export const oneLine = (s: string) => cleanText(s).replace(/\s+/g, " ").trim();

/** a vote's title for the browser's tab and for link previews, cut between two words where that works */
export function tabTitle(title: string, max = 70): string | null {
  const line = oneLine(title);
  const letters = [...line];
  if (letters.length <= max) return line || null;
  const room = letters.slice(0, max).join("");
  const space = room.lastIndexOf(" ");
  return `${(space > max / 2 ? room.slice(0, space) : letters.slice(0, max - 1).join("")).replace(/[\s.,;:]+$/, "")}…`;
}

/** 1234567.0001 as 1,234,567.0001. It works on the text, so no digit is ever rounded away. */
export const commas = (n: string) => n.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ","));

/** about how many lines a text takes on a phone */
export const phoneLines = (text: string, perLine = 36) => text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil([...l].length / perLine)), 0);

/** who is ahead in a poll that still runs: "Ahead: 2. Wednesday, 4 of 7"; null before the first vote */
export function leader(p: Poll): string | null {
  const most = top(p);
  if (!most) return null;
  const first = ranked(p).filter((a) => a.votes === most);
  if (first.length === 1) return `Ahead: ${first[0].name}, ${most} of ${p.total}`;
  const numbers = first.map((a) => a.i + 1);
  const who = numbers.length > 4 ? `${numbers.length} answers` : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
  return `Level: ${who}, ${most} vote${most === 1 ? "" : "s"} each`;
}

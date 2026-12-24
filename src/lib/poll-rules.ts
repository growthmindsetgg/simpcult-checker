// Votes with your own answers (contracts/src/SimpPolls.sol): what the pages and the form need to know
// about them, without reading anything.
import type { Address } from "viem";
import { clean, cleanText } from "./text";

/** the contract's fixed rules; the quorum, the days and the text lengths are the DAO's own (RULES in dao.ts) */
export const POLL_RULES = { quorum: 11, answers: 100, answer: 100 } as const;

/** the contract's own numbering */
export const POLL_STATE = { active: 0, decided: 1, noResult: 2, canceled: 3 } as const;

export type Poll = {
  id: number;
  proposer: Address;
  start: number;
  end: number;
  state: number;
  title: string;
  description: string;
  /** the answers by name, in the contract's order, each with its votes */
  answers: { name: string; votes: number }[];
  total: number;
  /** the number of the answer that won, once voting is over and one did */
  winner: number | null;
};

/** the contracts count bytes, so an emoji takes up more room than a letter */
export const bytes = (s: string) => new TextEncoder().encode(s.trim()).length;

/** one line of somebody's text: emoji stay whole, characters nobody sees go */
const line = (s: string) => cleanText(s.replace(/\s+/g, " ")).trim();
/** what two answers that look the same have in common; empty when there is nothing to see (blank letters exist) */
const look = (s: string) => clean(s).normalize("NFKC").replace(/[\u115f\u1160\u2800\s]/g, "").toLowerCase();

/**
 * Answers as people should read them. Someone else wrote them, so two that look the same, or one that
 * shows nothing at all, get their number, and nobody votes for the wrong one.
 */
export function answerNames(options: readonly string[]): string[] {
  const looks = options.map(look);
  return options.map((o, i) => (!looks[i] ? `Answer ${i + 1}` : looks.indexOf(looks[i]) !== looks.lastIndexOf(looks[i]) ? `${line(o)} (answer ${i + 1})` : line(o)));
}

/** the answers someone typed, ready to send, or the first thing still wrong with them; empty rows don't count */
export function readAnswers(rows: readonly string[]): { answers: string[] } | { missing: string } {
  const answers = rows.filter(look).map(line);
  if (answers.length < 2) return { missing: "Write at least two answers to choose from." };
  if (answers.length > POLL_RULES.answers) return { missing: `A vote can have ${POLL_RULES.answers} answers at most.` };
  const long = answers.find((a) => bytes(a) > POLL_RULES.answer);
  if (long) return { missing: `This answer is too long: “${long.slice(0, 40)}…”` };
  const twice = answers.find((a, i) => answers.findIndex((b) => look(a) === look(b)) !== i);
  if (twice) return { missing: `“${twice}” is there twice.` };
  return { answers };
}

/** the answers with the most votes first; equal ones stay in the order they were written */
export const ranked = (p: Poll) => p.answers.map((a, i) => ({ ...a, i })).sort((a, b) => b.votes - a.votes || a.i - b.i);

/** the most votes any answer has */
export const top = (p: Poll) => Math.max(0, ...p.answers.map((a) => a.votes));

/** why a poll that is over decided nothing */
export const whyNoResult = (p: Poll) =>
  p.total < POLL_RULES.quorum
    ? `Only ${p.total} of the ${POLL_RULES.quorum} votes it needed came in.`
    : "The most votes went to more than one answer, so nothing was decided.";

import "server-only";
/**
 * Bug reports. A signed-in wallet says what happened, where, and optionally links to it; the report
 * joins the same admin queue as alpha (submissions.ts), and approving it pays BUG_REWARD once.
 */
import { createHash, randomUUID } from "node:crypto";
import { seasonAt } from "./config";
import { BUG_OPEN_MAX, BUG_QUEUE_MAX, BUG_WHAT, BUG_WHERE } from "./bugRules";
import { walletProfile } from "./eligibility";
import { HttpError } from "./http";
import { normAddr } from "./ledger";
import { withinLimit } from "./limit";
import { store } from "./store";
import { bumpCap, mySubmissions, persistNew, BUG_QUEUE, type Submission } from "./submissions";

const DUP_TTL_SEC = 60 * 60 * 24 * 90;
const LINK = /^https:\/\/[^\s<>"'`]{3,500}$/i;
const MARKUP = /<[a-z!/?]/i;

/** the same words in another case, spacing or punctuation are the same report */
export function bugFingerprint(where: string, what: string): string {
  const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return createHash("sha256").update(`${plain(where)}\n${plain(what)}`).digest("hex");
}

const text = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim() : "");

export async function reportBug(addr: string, input: { what?: unknown; where?: unknown; link?: unknown }): Promise<Submission> {
  const a = normAddr(addr);
  const season = seasonAt();
  if (season < 1) throw new HttpError(409, "season 1 hasn't started yet", "season_closed");
  const what = text(input.what);
  const where = text(input.where).replace(/\s+/g, " ");
  const link = text(input.link);
  if (what.length < BUG_WHAT.min || what.length > BUG_WHAT.max) throw new HttpError(400, `say what happened in ${BUG_WHAT.min} to ${BUG_WHAT.max} characters`);
  if (where.length < BUG_WHERE.min || where.length > BUG_WHERE.max) throw new HttpError(400, `say where it happened in ${BUG_WHERE.min} to ${BUG_WHERE.max} characters`);
  if (link && !LINK.test(link)) throw new HttpError(400, "the link must be an https:// address");
  if (MARKUP.test(what) || MARKUP.test(where)) throw new HttpError(400, "plain words only, no html");

  if (!(await withinLimit("bug", a, 10, 600))) throw new HttpError(429, "too many tries. wait a few minutes and try again", "rate_limited");
  const mine = await mySubmissions(a, 60);
  if (mine.filter((s) => s.kind === "bug" && s.status === "pending").length >= BUG_OPEN_MAX) {
    throw new HttpError(429, `you have ${BUG_OPEN_MAX} reports waiting. send more once one has been checked`, "cap");
  }
  if ((await store().zcard(BUG_QUEUE)) >= BUG_QUEUE_MAX) throw new HttpError(429, "a lot of reports are waiting. please try again tomorrow", "cap");

  const id = randomUUID();
  const dup = `{pts}:bug:seen:${bugFingerprint(where, what)}`;
  if (!(await store().set(dup, id, { nx: true, ex: DUP_TTL_SEC }))) throw new HttpError(409, "this has already been reported", "already_used");
  try {
    const profile = await walletProfile(a);
    await bumpCap("bug", a, null);
    const report: Submission = {
      id,
      kind: "bug",
      address: a,
      status: "pending",
      createdAt: Date.now(),
      season,
      // the pools alpha pays from: holders from the holders' pot, everyone else from the card pot
      bucket: profile.category === "holder" ? "active" : "card",
      title: where,
      note: what,
      proof: link ? [link] : [],
    };
    await persistNew(report);
    return report;
  } catch (e) {
    await store().del(dup);
    throw e;
  }
}

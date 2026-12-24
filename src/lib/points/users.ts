import "server-only";
import { after } from "next/server";
import { K } from "./keys";
import { cached } from "./memo";
import { store } from "./store";
import { seasonAt, utcDay } from "./config";
import { addDays, userStats, type Mark, type UserStats } from "./usermath";

/**
 * Who was here, per UTC day: one set per month, members `<DD><a|s><address>` (a: active, s: opened
 * the points page). Each server instance writes a wallet's mark once a day, so it costs about one
 * command per person per day, and reading a month is one command.
 *
 * Days before this existed come from the check-in receipts, which never expire. On every day up to
 * 2026-12-22 the wallets that checked in were exactly the wallets that did anything (150 of 150
 * user-days, checked against the 22 December export), so that history is complete.
 */
declare global {
  var __simpMarked: { day: string; set: Set<string> } | undefined;
}
const CODE = { active: "a", seen: "s" } as const;
/** season 1's first day: nothing is older */
const FIRST_DAY = "2026-11-24";

export async function mark(address: string, kind: Mark["kind"], now = Date.now()): Promise<void> {
  const day = utcDay(now);
  if (globalThis.__simpMarked?.day !== day) globalThis.__simpMarked = { day, set: new Set() };
  const { set } = globalThis.__simpMarked!;
  const member = `${day.slice(8)}${CODE[kind]}${address.toLowerCase()}`;
  if (set.has(member)) return;
  set.add(member);
  try {
    await store().saddEach(K.userDays(day.slice(0, 7)), [member]);
  } catch (e) {
    set.delete(member); // the next request tries again
    throw e;
  }
}

/** after the answer is sent, and never in its way: a lost mark must not cost anyone a bet or a check-in */
export function markLater(address: string, kind: Mark["kind"]) {
  try {
    after(() => mark(address, kind).catch((e) => console.error("[users] mark", (e as Error).message)));
  } catch {
    /* no request around it (scripts, tests) */
  }
}

/** once: the days before marks existed, from the check-in receipts. Safe to run twice. */
async function backfill(today: string): Promise<string> {
  const s = store();
  const done = await s.get<{ since: string }>(K.userDaysSince());
  if (done) return done.since;
  const wallets = new Set<string>();
  for (let n = 1; n <= Math.max(1, seasonAt()); n++) for (const r of await s.zrevrange(K.lb(n), 0, -1)) wallets.add(r.member.toLowerCase());
  const asks: { key: string; month: string; member: string }[] = [];
  for (let d = FIRST_DAY; d <= today; d = addDays(d, 1))
    for (const w of wallets) asks.push({ key: K.ref("e", w, `checkin:${d}`), month: d.slice(0, 7), member: `${d.slice(8)}a${w}` });
  const found = new Map<string, string[]>();
  for (let i = 0; i < asks.length; i += 90) {
    const part = asks.slice(i, i + 90);
    const got = await s.mget<unknown>(part.map((a) => a.key));
    part.forEach((a, j) => got[j] !== null && found.set(a.month, [...(found.get(a.month) ?? []), a.member]));
  }
  for (const [month, members] of found) for (let i = 0; i < members.length; i += 90) await s.saddEach(K.userDays(month), members.slice(i, i + 90));
  const since = addDays(today, 1); // the first day marks cover from midnight on
  await s.set(K.userDaysSince(), { since }, { nx: true });
  return since;
}

async function load(today: string): Promise<{ marks: Mark[]; since: string }> {
  const since = await backfill(today);
  const months: string[] = [];
  for (let m = FIRST_DAY.slice(0, 7); m <= today.slice(0, 7); m = addDays(`${m}-28`, 7).slice(0, 7)) months.push(m);
  const sets = await Promise.all(months.map((m) => store().smembers(K.userDays(m))));
  const marks = sets.flatMap((members, i) =>
    members.map((x): Mark => ({ day: `${months[i]}-${x.slice(0, 2)}`, kind: x[2] === "a" ? "active" : "seen", wallet: x.slice(3) })),
  );
  return { marks, since };
}

/** the numbers for a range of days; the marks are read at most once a minute per server */
export async function usersIn(range: { from?: string; to?: string } = {}, now = Date.now()): Promise<UserStats> {
  const today = utcDay(now);
  const { marks, since } = await cached(`users:${today}`, 60_000, () => load(today));
  return userStats(marks, { from: range.from ?? addDays(today, -6), to: range.to ?? today, today, since });
}

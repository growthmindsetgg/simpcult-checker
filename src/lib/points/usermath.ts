/**
 * User numbers, from plain "this wallet was active on this day" marks. Pure (no server imports), so
 * the tests and the design fixtures use the same sums as the live dashboard.
 *
 *   active user  a wallet that checked in, played a round or sent a post that UTC day
 *   unique       different active wallets in the period, each counted once
 *   repeat       of those, the ones active on two or more days up to the end of the period
 *   first day    the rest: their only active day so far. unique = repeat + first day, always
 *   signed in    wallets that opened their points page or were active (recorded from `since` on)
 */
export type Mark = { day: string; wallet: string; kind: "active" | "seen" };
export type Row = { from: string; to: string; unique: number; repeat: number; first: number; /** null: not recorded for all of it */ signedIn: number | null };
export type UserStats = {
  from: string;
  to: string;
  today: string;
  /** first day with any record */
  start: string;
  /** first full day signed-in visits are recorded */
  since: string;
  allTime: Row;
  range: Row;
  days: Row[];
  weeks: Row[];
};

const DAY = 86_400_000;
export const DAY_RE = /^\d{4}-\d\d-\d\d$/;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const isDay = (d: unknown): d is string => typeof d === "string" && DAY_RE.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d;
/** the Monday of that day's week, like the weekly game board */
export const weekOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

export function userStats(marks: Mark[], o: { from: string; to: string; today: string; since: string }): UserStats {
  const active = new Map<string, Set<string>>();
  const seen = new Map<string, Set<string>>();
  for (const m of marks) {
    if (m.day > o.today) continue;
    const into = m.kind === "active" ? active : seen;
    into.set(m.day, (into.get(m.day) ?? new Set()).add(m.wallet));
  }
  /** a wallet's first two active days: "repeat by day X" is just "second day ≤ X" */
  const second = new Map<string, string>();
  const first = new Map<string, string>();
  for (const day of [...active.keys()].sort())
    for (const w of active.get(day)!) {
      if (!first.has(w)) first.set(w, day);
      else if (!second.has(w)) second.set(w, day);
    }
  const row = (from: string, to: string): Row => {
    const users = new Set<string>();
    const visitors = new Set<string>();
    for (let d = from; d <= to; d = addDays(d, 1)) {
      for (const w of active.get(d) ?? []) {
        users.add(w);
        visitors.add(w);
      }
      for (const w of seen.get(d) ?? []) visitors.add(w);
    }
    const repeat = [...users].filter((w) => (second.get(w) ?? "9") <= to).length;
    return { from, to, unique: users.size, repeat, first: users.size - repeat, signedIn: from >= o.since ? visitors.size : null };
  };
  const start = [...active.keys(), ...seen.keys()].sort()[0] ?? o.today;
  const to = o.to > o.today ? o.today : o.to;
  const from = o.from < start ? start : o.from > to ? to : o.from;
  const days: Row[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(row(d, d));
  const weeks: Row[] = [];
  for (let w = weekOf(from); w <= to; w = addDays(w, 7)) weeks.push(row(w < from ? from : w, addDays(w, 6) > to ? to : addDays(w, 6)));
  return { from, to, today: o.today, start, since: o.since, allTime: row(start, o.today), range: row(from, to), days, weeks };
}

/**
 * The figures in docs/outage-audit-2026-12-22.md, from an Upstash export of the points database:
 *   node scripts/outage-audit.mjs <export.rdb>
 * Reads only the file. Prints counts, never wallet addresses. Every bet, check-in and paid post left a
 * dated receipt (`{pts}:ref:<d|e>:<wallet>:<what>`), so these are counts, not samples; receipts of
 * games expire after about 30 days, so run it on an export from the time.
 */
import fs from "node:fs";
import { readRdb } from "./points-db-copy.mjs";

const day = (t) => new Date(t).toISOString().slice(0, 10);
const kind = (r) => (/slot/.test(r) ? "slot" : /chog|molandak|moncock/.test(r) ? "arena" : /^game:/.test(r) ? "table" : r === "checkin" ? "checkin" : "post");
/** billed Upstash commands per action before the fix (docs/database-limit.md, "Measured"): middle of the range */
const COST = { slot: 38, arena: 28 };

const acts = [];
for (const e of readRdb(fs.readFileSync(process.argv[2]))) {
  const m = /^\{pts\}:ref:([de]):(0x[0-9a-f]{40}):/i.exec(e.k);
  if (!m || e.type !== "string") continue;
  const j = JSON.parse(e.v);
  // what people did: bets, check-ins, posts. Not what the site paid them on its own.
  if (m[1] === "d" || /^(checkin|x_post|simp_post|alpha|season_post)$/.test(j.reason)) acts.push({ w: m[2].toLowerCase(), t: j.ts, k: kind(j.reason) });
}
acts.sort((a, b) => a.t - b.t);

const first = new Map();
for (const a of acts) if (!first.has(a.w)) first.set(a.w, day(a.t));
const count = (list) => {
  const n = { slot: 0, arena: 0, table: 0, checkin: 0, post: 0 };
  for (const a of list) n[a.k]++;
  return n;
};
const days = new Map();
for (const a of acts) days.set(day(a.t), [...(days.get(day(a.t)) ?? []), a]);
console.table([...days].map(([d, l]) => ({ day: d, users: new Set(l.map((a) => a.w)).size, new: [...first.values()].filter((x) => x === d).length, ...count(l) })));

const windows = [
  ["first database, December", "2026-12-01T00:00:00Z", "2026-12-17T08:28:00Z"],
  ["second database", "2026-12-17T17:49:00Z", "2026-12-22T00:12:00Z"],
];
for (const [name, from, to] of windows) {
  const l = acts.filter((a) => a.t >= Date.parse(from) && a.t < Date.parse(to));
  const per = new Map();
  for (const a of l) per.set(a.w, [...(per.get(a.w) ?? []), a]);
  const top = [...per.values()].sort((a, b) => b.length - a.length).slice(0, 2).flat();
  const n = count(l);
  const t = count(top);
  const cost = (c) => c.slot * COST.slot + c.arena * COST.arena;
  console.log(`\n${name}: ${l.length} actions by ${per.size} wallets`, n);
  console.log(`  the two busiest wallets: ${top.length} actions`, t);
  console.log(`  estimated commands: slot ${n.slot * COST.slot}, arena ${n.arena * COST.arena}; the two busiest wallets ${cost(t)} of ${cost(n)}`);
}

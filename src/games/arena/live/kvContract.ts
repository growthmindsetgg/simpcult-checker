/**
 * The KV contract the live arena relies on: its hash commands (hsetnx, hset, hget, hgetall, hdel,
 * expire), the plain ones (setnx with TTL, set, get, del) and the lock-fenced ones (delIf,
 * hwriteIf: a bet request's writes land only while it still holds its lock), in the sequences the
 * live core uses.
 * The in-memory store (which the sims and route tests run on) is the reference; a real store must
 * give the same answer at every step. Run by the sim (`run.mjs --kv`) and, once per deployment,
 * by /api/games/arena/live/selfcheck against production's store.
 *
 * Every key lives under the given prefix and is deleted at the end (and expires in 120 s anyway).
 */
import type { KV } from "../../../lib/server/store";

type Step = { name: string; run: (kv: KV, p: string) => Promise<unknown> };

/** a bet lock in the bets hash's cluster slot (its hash tag is the hash's own key), as the live core names it */
const lockOf = (p: string) => `{${p}bets}:lock`;
const bet = (status: string, stake = 50) => ({ slot: 999999, game: "chog-fight", hash: "ab".repeat(32), pick: 1, stake, at: 1766000000000, status, win: 0 });

export const KV_STEPS: Step[] = [
  { name: "hgetall on a missing hash is null", run: (kv, p) => kv.hgetall(`${p}bets`) },
  { name: "hget on a missing hash is null", run: (kv, p) => kv.hget(`${p}bets`, "0xaaa") },
  { name: "hsetnx: the first write wins", run: (kv, p) => kv.hsetnx(`${p}bets`, "0xaaa", bet("placing")) },
  { name: "hsetnx: a second write loses", run: (kv, p) => kv.hsetnx(`${p}bets`, "0xaaa", bet("placing", 999)) },
  { name: "hget returns the first record intact", run: (kv, p) => kv.hget(`${p}bets`, "0xaaa") },
  { name: "hset overwrites (placing → placed)", run: async (kv, p) => (await kv.hset(`${p}bets`, "0xaaa", bet("placed")), kv.hget(`${p}bets`, "0xaaa")) },
  { name: "expire on a hash", run: async (kv, p) => (await kv.expire(`${p}bets`, 120), null) },
  { name: "a second bettor", run: (kv, p) => kv.hsetnx(`${p}bets`, "0xbbb", bet("placing", 100)) },
  { name: "hgetall returns both records parsed", run: (kv, p) => kv.hgetall(`${p}bets`) },
  { name: "hdel (a short-balance bet backed out)", run: async (kv, p) => (await kv.hdel(`${p}bets`, "0xbbb"), kv.hgetall(`${p}bets`)) },
  { name: "hdel of the last field empties the hash", run: async (kv, p) => (await kv.hdel(`${p}bets`, "0xaaa"), kv.hgetall(`${p}bets`)) },
  { name: "hsetnx after a delete works again", run: (kv, p) => kv.hsetnx(`${p}bets`, "0xaaa", bet("placing")) },
  { name: "number and string field values", run: async (kv, p) => (await kv.hset(`${p}misc`, "n", 42), await kv.hset(`${p}misc`, "s", "0x00ff"), await kv.expire(`${p}misc`, 120), kv.hgetall(`${p}misc`)) },
  { name: "settlement lock: setnx with a TTL", run: (kv, p) => kv.setnx(`${p}settling`, { by: "test" }, 30) },
  { name: "settlement lock: a second taker is refused", run: (kv, p) => kv.setnx(`${p}settling`, { by: "other" }, 30) },
  { name: "done record round-trip", run: async (kv, p) => (await kv.set(`${p}done`, { slot: 999999, winner: 1, payouts: [{ who: "0xaaa", win: 117 }] }, 120), kv.get(`${p}done`)) },
  { name: "the lock released is takeable again", run: async (kv, p) => (await kv.del(`${p}settling`), kv.setnx(`${p}settling`, { by: "again" }, 30)) },
  // a bet lock named with the hash as its hash tag (same cluster slot), and writes fenced by it
  { name: "bet lock: setnx with a token", run: (kv, p) => kv.setnx(lockOf(p), "tok-a", 30) },
  { name: "fenced hsetnx holding the lock: written", run: (kv, p) => kv.hwriteIf(lockOf(p), "tok-a", `${p}bets`, "0xccc", bet("placing"), { nx: true }) },
  { name: "fenced hsetnx on a field that exists", run: (kv, p) => kv.hwriteIf(lockOf(p), "tok-a", `${p}bets`, "0xccc", bet("placing", 999), { nx: true }) },
  { name: "fenced hset holding the lock (placing → placed)", run: async (kv, p) => [await kv.hwriteIf(lockOf(p), "tok-a", `${p}bets`, "0xccc", bet("placed")), await kv.hget(`${p}bets`, "0xccc")] },
  { name: "a fenced write with another token is refused", run: async (kv, p) => [await kv.hwriteIf(lockOf(p), "tok-b", `${p}bets`, "0xccc", bet("cancelled")), await kv.hget(`${p}bets`, "0xccc")] },
  { name: "delIf with another token keeps the lock", run: async (kv, p) => [await kv.delIf(lockOf(p), "tok-b"), await kv.get(lockOf(p))] },
  { name: "fenced string and number values read back like hset's", run: async (kv, p) => [await kv.hwriteIf(lockOf(p), "tok-a", `${p}misc`, "s2", "0x00ff"), await kv.hwriteIf(lockOf(p), "tok-a", `${p}misc`, "n2", 7), await kv.hgetall(`${p}misc`)] },
  { name: "fenced delete holding the lock", run: async (kv, p) => [await kv.hwriteIf(lockOf(p), "tok-a", `${p}bets`, "0xccc", null), await kv.hget(`${p}bets`, "0xccc")] },
  { name: "delIf with the holder's token releases it", run: (kv, p) => kv.delIf(lockOf(p), "tok-a") },
  { name: "a fenced write after the release is refused", run: async (kv, p) => [await kv.hwriteIf(lockOf(p), "tok-a", `${p}bets`, "0xddd", bet("placing"), { nx: true }), await kv.hget(`${p}bets`, "0xddd")] },
  { name: "delIf on a missing key", run: (kv, p) => kv.delIf(lockOf(p), "tok-a") },
];

/** what the live core expects at given steps (checked on the reference store) */
export const KV_EXPECT: [number, unknown][] = [
  [0, null],
  [1, null],
  [2, true],
  [3, false],
  [4, bet("placing")],
  [5, bet("placed")],
  [8, { "0xaaa": bet("placed"), "0xbbb": bet("placing", 100) }],
  [9, { "0xaaa": bet("placed") }],
  [10, null],
  [11, true],
  [12, { n: 42, s: "0x00ff" }],
  [13, true],
  [14, false],
  [16, true],
  [17, true],
  [18, "ok"],
  [19, "exists"],
  [20, ["ok", bet("placed")]],
  [21, ["lost", bet("placed")]],
  [22, [false, "tok-a"]],
  [23, ["ok", "ok", { n: 42, s: "0x00ff", s2: "0x00ff", n2: 7 }]],
  [24, ["ok", null]],
  [25, true],
  [26, ["lost", null]],
  [27, false],
];

const KEYS = ["bets", "misc", "settling", "done"];

export const canon = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export async function runKvSteps(kv: KV, prefix: string): Promise<unknown[]> {
  const out: unknown[] = [];
  try {
    for (const s of KV_STEPS) out.push(await s.run(kv, prefix));
  } finally {
    for (const k of [...KEYS.map((k) => `${prefix}${k}`), lockOf(prefix)]) await kv.del(k).catch(() => {});
  }
  return out;
}

export type KvReport = { ok: boolean; steps: { name: string; ok: boolean; got?: string; want?: string }[] };

/** run `real` and the reference side by side; every answer must match, and match what the core expects */
export async function kvContract(real: KV, reference: KV, prefix: string): Promise<KvReport> {
  const ref = await runKvSteps(reference, `${prefix}ref:`);
  const got = await runKvSteps(real, prefix);
  const want = new Map(KV_EXPECT);
  const steps = KV_STEPS.map((s, i) => {
    const w = want.has(i) ? canon(want.get(i)) : canon(ref[i]);
    const ok = canon(got[i]) === canon(ref[i]) && canon(ref[i]) === w;
    return ok ? { name: s.name, ok } : { name: s.name, ok, got: canon(got[i]), want: w };
  });
  return { ok: steps.every((s) => s.ok), steps };
}

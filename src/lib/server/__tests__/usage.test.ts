import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { areaOf, billed, due, flush, gamesResting, noteFailure, record, saveUsageConfig, usage, usageKey } from "../usage";
import { restingMessage } from "../budget";
import "../store";
import "../../points/store";

/** just enough of the client: hashes and pipelines */
function fake() {
  const h = new Map<string, Record<string, unknown>>();
  let sent = 0;
  let down = false;
  const get = (k: string) => h.get(k) ?? null;
  return {
    h,
    sent: () => sent,
    fail: (v: boolean) => (down = v),
    async hset(k: string, v: Record<string, unknown>) {
      h.set(k, { ...get(k), ...v });
    },
    pipeline() {
      const ops: (() => unknown)[] = [];
      return {
        hincrby: (k: string, f: string, by: number) => ops.push(() => h.set(k, { ...get(k), [f]: Number(get(k)?.[f] ?? 0) + by })),
        hgetall: (k: string) => ops.push(() => get(k)),
        async exec() {
          if (down) throw new Error("ERR max requests limit exceeded");
          sent += ops.length;
          return ops.map((o) => o());
        },
      };
    },
  };
}
const NOW = Date.parse("2027-01-10T12:00:00Z");
beforeEach(() => void (globalThis.__simpUsage = undefined));

test("meter: commands are counted the way Upstash bills them", () => {
  assert.equal(billed(["get", "x"]), 1);
  assert.equal(billed(["mget", "a", "b", "c"]), 1);
  assert.equal(billed(["PING"]), 0);
  // a script nobody registered: itself plus every call in its text
  assert.equal(billed(["eval", "redis.call('GET',KEYS[1]) redis.call('SET',KEYS[1],1)", 1, "k"]), 3);
});

test("meter: commands are filed under the part of the site they serve", () => {
  assert.equal(areaOf(["get", "slot:run:0x1"]), "games");
  assert.equal(areaOf(["hgetall", "live:chog-fight:bets:9"]), "games");
  assert.equal(areaOf(["set", "{live:chog-fight:bets:9}:betlock:0x1", "t"]), "games");
  assert.equal(areaOf(["get", "bj:live:0x1"]), "games");
  assert.equal(areaOf(["get", "{pts}:bal:0x1"]), "points");
  assert.equal(areaOf(["eval", "lua", 1, "{pts}:bal:0x1", "-10", '{"reason":"game:slot:bet"}']), "games");
  assert.equal(areaOf(["incr", "rl:nonce:1"]), "other");
});

test("meter: counts wait in memory, go out in one small pipeline, and survive a failed write", async () => {
  const c = fake();
  for (let i = 0; i < 30; i++) record(["get", "slot:x"], null, NOW);
  assert.equal(due(NOW), false);
  for (let i = 0; i < 40; i++) record(["get", "{pts}:x"], null, NOW);
  assert.equal(due(NOW), true);
  c.fail(true);
  await assert.rejects(flush(c as never));
  assert.equal(due(NOW), true, "kept for the next try");
  c.fail(false);
  await flush(c as never);
  assert.equal(c.sent(), 2, "one HINCRBY per area");
  assert.deepEqual(c.h.get(usageKey("2027-01")), { "2027-01-10:games": 30, "2027-01-10:points": 40 });
  assert.equal(due(NOW), false);
  record(["get", "slot:x"], null, NOW);
  assert.equal(due(NOW + 6 * 60_000), true, "a quiet instance still writes in time");
});

test("meter: totals include what this instance hasn't written, and settings round-trip", async () => {
  const c = fake();
  c.h.set(usageKey("2027-01"), { "2027-01-09:games": "10000", junk: 5 });
  record(["get", "slot:x"], null, NOW);
  let u = await usage({ now: NOW, client: c as never });
  assert.equal(u.budget.used, 10_001);
  assert.equal(u.budget.usedToday, 1);
  const read = c.sent();
  await usage({ now: NOW + 1000, client: c as never });
  assert.equal(c.sent(), read, "read once, then remembered");
  await saveUsageConfig({ limit: null, games: "closed" }, c as never);
  u = await usage({ now: NOW, client: c as never });
  assert.equal(u.cfg.limit, null);
  assert.equal(u.budget.why, "owner");
});

test("games pause while the database refuses for its limit, and open again once it answers", async () => {
  const c = fake();
  const refused = new Error("ERR max requests limit exceeded. Limit: 500000, Usage: 500000.");
  const down = { pipeline: () => ({ hincrby() {}, hgetall() {}, exec: async () => Promise.reject(refused) }), hset: async () => 0 };
  assert.equal(await gamesResting(NOW, c as never), null, "open to begin with");
  // a route's command is refused while the remembered totals still look healthy
  noteFailure(refused, NOW);
  assert.equal((await gamesResting(NOW + 1000, c as never))?.why, "paused");
  assert.equal(restingMessage({ why: "paused", resetsAt: NOW }), "Games are paused for now. Your points are safe.");
  // asked again after a moment: still refused, then answering
  assert.equal((await gamesResting(NOW + 20_000, down as never))?.why, "paused");
  assert.equal(await gamesResting(NOW + 40_000, c as never), null);
  // another kind of failure never pauses the games
  noteFailure(new Error("fetch failed"), NOW + 50_000);
  assert.equal(await gamesResting(NOW + 50_001, c as never), null);
});

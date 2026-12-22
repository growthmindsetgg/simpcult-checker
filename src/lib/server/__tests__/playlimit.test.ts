import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import "./harness";

const { startRound, busiest, playKey } = await import("../playlimit");
const { PLAY, gapFor, dayRefusal, playMessage } = await import("../playrules");
const { MemoryKV } = await import("../store");
const { encodeSession, SESSION_COOKIE } = await import("../session");
const { proxy } = await import("@/proxy");
const { NextRequest } = await import("next/server");

const A = `0x${"a".repeat(40)}` as const;
const B = `0x${"b".repeat(40)}` as const;
const T0 = Date.parse("2027-01-10T10:00:00Z");
/** today's use of the games' share, as the meter would tell it */
const meter = (used: number, rounds = PLAY.daily as number) => {
  globalThis.__simpUsage = undefined;
  const day = { day: "2027-01-10", games: used, points: 0, other: 0, total: used };
  globalThis.__simpUsage = { pending: new Map(), n: 0, since: T0, hooked: true, read: { at: Number.MAX_SAFE_INTEGER, value: Promise.resolve({ days: [day], cfg: { per: "day" as const, limit: 100_000, games: "auto" as const, rounds, calib: null } }) } };
};
beforeEach(() => {
  globalThis.__simpPlay = undefined;
  globalThis.__simpKV = new MemoryKV();
  meter(0);
});

test("pace: nothing changes for the first 150 rounds of a session, then it slows in two steps", () => {
  assert.deepEqual([0, 149, 150, 299, 300, 5_000].map(gapFor), [0, 0, 4_000, 4_000, 6_000, 6_000]);
});

test("day: the rule itself", () => {
  assert.equal(dayRefusal(500, 500, 0), null);
  assert.equal(dayRefusal(501, 500, 0), "daily");
  assert.equal(dayRefusal(100, 500, 0.99), null, "a light player keeps playing on the busiest day");
  assert.equal(dayRefusal(101, 500, 0.7), "busy");
  for (const m of [playMessage("daily", 500), playMessage("busy", 500)]) assert.doesNotMatch(m, /bot|script|suspicious|cheat/i);
});

test("an auto-clicker gets the day's rounds and no more, and a refusal costs no command", async () => {
  let now = T0;
  let played = 0;
  let writes = 0;
  const kv = globalThis.__simpKV!;
  const real = kv.hincr.bind(kv);
  kv.hincr = (...a) => (writes++, real(...a));
  // presses again the moment it may, for eight hours
  while (now < T0 + 8 * 3_600_000) {
    const r = await startRound(A, { paced: true, now });
    if (r.ok) played++;
    now += r.ok ? 2_440 : r.status === 429 ? r.body.retryAfterMs : 2_440;
  }
  assert.equal(played, 500);
  assert.ok(writes <= 500 + 100, `${writes} writes for thousands of refused presses`);
  assert.ok((await startRound(B, { paced: true, now })).ok, "another player is untouched");
});

test("requests sent side by side can't slip past the day's limit, on one server or several", async () => {
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 495);
  const out = [];
  for (let server = 0; server < 4; server++) {
    globalThis.__simpPlay = undefined; // another instance: no memory of this wallet
    out.push(...(await Promise.all(Array.from({ length: 10 }, () => startRound(A, { paced: false, now: T0 })))));
  }
  assert.equal(out.filter((r) => r.ok).length, 5);
});

test("a break starts a fresh session; a new day starts a fresh count", async () => {
  let now = T0;
  for (let i = 0; i < 150; i++) assert.ok((await startRound(A, { paced: true, now: (now += 2_000) })).ok);
  const slow = await startRound(A, { paced: true, now: now + 2_000 });
  assert.ok(!slow.ok && slow.status === 429 && slow.body.retryAfterMs === 2_000);
  assert.ok((await startRound(A, { paced: true, now: now + PLAY.restMs })).ok, "after two quiet minutes the pace is normal");
  assert.ok((await startRound(A, { paced: true, now: now + PLAY.restMs + 1_000 })).ok);
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), B, 500);
  assert.ok(!(await startRound(B, { paced: true, now: T0 })).ok);
  assert.ok((await startRound(B, { paced: true, now: Date.parse("2027-01-11T00:00:01Z") })).ok);
});

test("live rounds are counted but never slowed: their own clock sets the pace", async () => {
  for (let i = 0; i < 320; i++) assert.ok((await startRound(A, { paced: false, now: T0 + i })).ok);
  assert.deepEqual(await busiest(3, T0), [{ address: A, rounds: 320 }]);
});

test("a busy day: heavy wallets rest first, everyone else plays on", async () => {
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 120);
  meter(0.7 * 75_000);
  const heavy = await startRound(A, { paced: true, now: T0 });
  assert.ok(!heavy.ok && heavy.status === 409 && /busy day/.test(heavy.body.error));
  assert.ok((await startRound(B, { paced: true, now: T0 })).ok);
});

test("the owner's own number is used", async () => {
  meter(0, 60);
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 59);
  assert.ok((await startRound(A, { paced: true, now: T0 })).ok);
  assert.ok(!(await startRound(A, { paced: true, now: T0 + 5_000 })).ok);
});

test("a database that doesn't answer: this server's own count stands in", async () => {
  globalThis.__simpKV!.hincr = async () => {
    throw new Error("down");
  };
  let ok = 0;
  for (let i = 0; i < 600; i++) if ((await startRound(A, { paced: false, now: T0 + i })).ok) ok++;
  assert.equal(ok, 500);
});

test("proxy: covers every game's new round, not boosts, tables or signed-out visitors", async () => {
  const day = new Date().toISOString().slice(0, 10);
  meter(0);
  await globalThis.__simpKV!.hset(playKey(day), A, 500);
  const cookie = `${SESSION_COOKIE}=${encodeSession({ address: A, method: "siwe", balance: 0 })}`;
  const go = async (path: string, c?: string) => {
    globalThis.__simpPlay = undefined;
    const r = await proxy(new NextRequest(`https://simpcult.com${path}`, { method: "POST", headers: { host: "simpcult.com", origin: "https://simpcult.com", "content-length": "2", ...(c ? { cookie: c } : {}) }, body: "{}" }));
    return r.headers.get("x-middleware-next") ? 200 : r.status;
  };
  for (const p of ["slot/spin", "roulette/spin", "blackjack/deal", "arena/chog-fight/play", "arena/live/bet"]) assert.equal(await go(`/api/games/${p}`, cookie), 409, p);
  assert.equal(await go("/api/games/arena/live/boost", cookie), 200);
  assert.equal(await go("/api/games/blackjack/action", cookie), 200, "an open hand always finishes");
  assert.equal(await go("/api/points/checkin", cookie), 200);
  assert.equal(await go("/api/games/slot/spin"), 200, "signed out: the route answers 401");
  assert.equal(await go("/api/games/slot/spin", cookie.slice(0, -2) + "xx"), 200, "a forged session: the route answers 401");
});

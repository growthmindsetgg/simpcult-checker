import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import "./harness";

const { startRound, startSpin, busiest, playKey, spinKey } = await import("../playlimit");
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
  globalThis.__simpSpins = undefined;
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
    const r = await startRound(A, { now });
    if (r.ok) played++;
    now += r.ok ? 2_440 : r.status === 429 ? r.body.retryAfterMs : 2_440;
  }
  assert.equal(played, 500);
  assert.ok(writes <= 500 + 100, `${writes} writes for thousands of refused presses`);
  assert.ok((await startRound(B, { now })).ok, "another player is untouched");
});

test("requests sent side by side can't slip past the day's limit, on one server or several", async () => {
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 495);
  const out = [];
  for (let server = 0; server < 4; server++) {
    globalThis.__simpPlay = undefined; // another instance: no memory of this wallet
    out.push(...(await Promise.all(Array.from({ length: 10 }, () => startRound(A, { now: T0 })))));
  }
  assert.equal(out.filter((r) => r.ok).length, 5);
});

test("a break starts a fresh session; a new day starts a fresh count", async () => {
  let now = T0;
  for (let i = 0; i < 150; i++) assert.ok((await startRound(A, { now: (now += 2_000) })).ok);
  const slow = await startRound(A, { now: now + 2_000 });
  assert.ok(!slow.ok && slow.status === 429 && slow.body.retryAfterMs === 2_000);
  assert.ok((await startRound(A, { now: now + PLAY.restMs })).ok, "after two quiet minutes the pace is normal");
  assert.ok((await startRound(A, { now: now + PLAY.restMs + 1_000 })).ok);
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), B, 500);
  assert.ok(!(await startRound(B, { now: T0 })).ok);
  assert.ok((await startRound(B, { now: Date.parse("2027-01-11T00:00:01Z") })).ok);
});

const HOUR = 3_600_000;
test("slot: 10 spins an hour and 50 a day, and a refusal says when to come back", async () => {
  const perHour: number[] = [];
  for (let h = 0; h < 8; h++) {
    let ok = 0;
    for (let i = 0; i < 100; i++) if ((await startSpin(A, T0 + h * HOUR + i * 3_000)).ok) ok++;
    perHour.push(ok);
  }
  assert.deepEqual(perHour, [10, 10, 10, 10, 10, 0, 0, 0]);
  const day = await startSpin(A, T0 + 8 * HOUR);
  assert.ok(!day.ok && /today’s 50 spins/.test(day.body.error) && day.body.retryAfterMs === 6 * HOUR);
  assert.ok((await startSpin(B, T0)).ok, "another player is untouched");
  assert.ok((await startSpin(A, Date.parse("2027-01-11T00:00:01Z"))).ok, "a new day starts fresh");
});

test("slot: what's left, and spins the hour refused don't use up the day", async () => {
  assert.deepEqual(await startSpin(A, T0), { ok: true, left: { hour: 9, day: 49 } });
  for (let i = 0; i < 40; i++) {
    globalThis.__simpSpins = undefined; // another instance each time: the database alone decides
    await startSpin(A, T0 + i);
  }
  const no = await startSpin(A, T0 + 50 * 60_000);
  assert.ok(!no.ok && /in 10 minutes/.test(no.body.error) && /no limit/.test(no.body.error));
  assert.deepEqual(await startSpin(A, T0 + HOUR), { ok: true, left: { hour: 9, day: 39 } });
});

test("slot: spins sent side by side can't slip past, and refusals from memory cost no command", async () => {
  const kv = globalThis.__simpKV!;
  const real = kv.hincr.bind(kv);
  let writes = 0;
  kv.hincr = (...a) => (writes++, real(...a));
  const out = await Promise.all(Array.from({ length: 60 }, () => startSpin(A, T0)));
  assert.equal(out.filter((r) => r.ok).length, 10);
  const before = writes;
  for (let i = 0; i < 500; i++) await startSpin(A, T0 + i);
  assert.equal(writes, before);
});

test("slot: a database that doesn't answer: this server's own count stands in", async () => {
  globalThis.__simpKV!.hincr = async () => {
    throw new Error("down");
  };
  let ok = 0;
  for (let i = 0; i < 100; i++) if ((await startSpin(A, T0 + i)).ok) ok++;
  assert.equal(ok, 10);
});

test("admin list: spins and table rounds per wallet", async () => {
  for (let i = 0; i < 3; i++) await startSpin(A, T0 + i);
  await startRound(A, { now: T0 });
  await startRound(B, { now: T0 });
  assert.deepEqual(await busiest(5, T0), [
    { address: A, rounds: 1, spins: 3 },
    { address: B, rounds: 1, spins: 0 },
  ]);
});

test("a busy day: heavy wallets rest first, everyone else plays on", async () => {
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 120);
  meter(0.7 * 75_000);
  const heavy = await startRound(A, { now: T0 });
  assert.ok(!heavy.ok && heavy.status === 409 && /busy day/.test(heavy.body.error));
  assert.ok((await startRound(B, { now: T0 })).ok);
});

test("the owner's own number is used", async () => {
  meter(0, 60);
  await globalThis.__simpKV!.hset(playKey("2027-01-10"), A, 59);
  assert.ok((await startRound(A, { now: T0 })).ok);
  assert.ok(!(await startRound(A, { now: T0 + 5_000 })).ok);
});

test("a database that doesn't answer: this server's own count stands in", async () => {
  globalThis.__simpKV!.hincr = async () => {
    throw new Error("down");
  };
  let ok = 0;
  for (let i = 0; i < 600; i++) if ((await startRound(A, { now: T0 + i * 6_000 })).ok) ok++;
  assert.equal(ok, 500);
});

test("proxy: the slot and the tables have their limits; live rounds, open hands and signed-out visitors don't", async () => {
  const day = new Date().toISOString().slice(0, 10);
  meter(0);
  await globalThis.__simpKV!.hset(playKey(day), A, 500);
  await globalThis.__simpKV!.hset(spinKey(day), A, 50);
  const cookie = `${SESSION_COOKIE}=${encodeSession({ address: A, method: "siwe", balance: 0 })}`;
  const go = async (path: string, c?: string) => {
    globalThis.__simpPlay = undefined;
    globalThis.__simpSpins = undefined;
    const r = await proxy(new NextRequest(`https://simpcult.com${path}`, { method: "POST", headers: { host: "simpcult.com", origin: "https://simpcult.com", "content-length": "2", ...(c ? { cookie: c } : {}) }, body: "{}" }));
    return r.headers.get("x-middleware-next") ? 200 : r.status;
  };
  for (const p of ["slot/spin", "roulette/spin", "blackjack/deal", "arena/chog-fight/play"]) assert.equal(await go(`/api/games/${p}`, cookie), 409, p);
  assert.equal(await go("/api/games/arena/live/bet", cookie), 200, "live has no limit");
  assert.equal(await go("/api/games/arena/live/boost", cookie), 200);
  assert.equal(await go("/api/games/blackjack/action", cookie), 200, "an open hand always finishes");
  assert.equal(await go("/api/points/checkin", cookie), 200);
  assert.equal(await go("/api/games/slot/spin"), 200, "signed out: the route answers 401");
  assert.equal(await go("/api/games/slot/spin", cookie.slice(0, -2) + "xx"), 200, "a forged session: the route answers 401");
});

const { addSpins, spinsLeft } = await import("../spinbank");

test("bought spins: used after the free ones, past the hour's limit, 40 a day at most", async () => {
  await addSpins(A, 40, "p1");
  await addSpins(A, 40, "p1"); // the same payment
  await addSpins(A, 40, "p2");
  for (let i = 0; i < 10; i++) assert.ok((await startSpin(A, T0 + i)).ok);
  assert.equal(await spinsLeft(A), 80, "the free ones go first");
  const first = await startSpin(A, T0 + 20);
  assert.deepEqual(first, { ok: true, left: { hour: 0, day: 0, extra: 79 } });
  let ok = 1;
  for (let i = 0; i < 60; i++) if ((await startSpin(A, T0 + 30_000 * (i + 1))).ok) ok++;
  assert.equal(ok, 40);
  assert.equal(await spinsLeft(A), 40, "the rest wait for another day");
  const none = await startSpin(B, T0);
  assert.deepEqual(none.ok && none.left, { hour: 9, day: 49 }, "another wallet is untouched");
});

test("bought spins: side by side, the last one goes to one request", async () => {
  await addSpins(A, 1, "p1");
  for (let i = 0; i < 10; i++) await startSpin(A, T0);
  const all = await Promise.all(Array.from({ length: 6 }, () => startSpin(A, T0 + 5)));
  assert.equal(all.filter((r) => r.ok).length, 1);
  assert.equal(await spinsLeft(A), 0);
});

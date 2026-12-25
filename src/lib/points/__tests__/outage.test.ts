/** What the site does around the database's monthly limit: the daily copy, the fallback, streaks, the games guard. */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { MemoryStore } from "../store";
import { K } from "../keys";
import { previousCheckinDay, seasonAt, streakStands } from "../config";
import { credit } from "../ledger";

const { fullCopy } = await import("../mirror");
const { proxy } = await import("@/proxy");
const { dayOf } = await import("@/lib/server/budget");

const A = `0x${"a1".repeat(20)}`;
beforeEach(() => {
  globalThis.__simpPointsStore = new MemoryStore();
  globalThis.__simpUsage = undefined;
});

describe("streaks and days the site was down", () => {
  const closed = ["2026-12-22", "2026-12-23"];
  it("a streak passes over them", () => {
    assert.equal(previousCheckinDay("2026-12-24", closed), "2026-12-21");
    assert.equal(streakStands("2026-12-21", "2026-12-24", closed), true);
    assert.equal(streakStands("2026-12-21", "2026-12-23", closed), true);
  });
  it("a check-in made on one of them (before or after the outage) still counts on", () => {
    assert.equal(streakStands("2026-12-22", "2026-12-23", closed), true);
    assert.equal(streakStands("2026-12-22", "2026-12-24", closed), true);
  });
  it("a day missed while the site was up still breaks it, and so does today's own date", () => {
    assert.equal(streakStands("2026-12-20", "2026-12-24", closed), false);
    assert.equal(streakStands("2026-12-24", "2026-12-24", closed), false);
    assert.equal(streakStands("2026-12-24", "2026-12-26", closed), false);
    assert.equal(streakStands("2026-12-25", "2026-12-26", closed), true);
  });
  it("22 December 2026 is on the list", () => {
    assert.equal(streakStands("2026-12-21", "2026-12-23"), true);
  });
});

describe("the daily copy", { skip: seasonAt() < 1 }, () => {
  it("holds every wallet with points: balance, streak, season points and game result", async () => {
    await credit(A, 500, "game:slot:win", "w1");
    await globalThis.__simpPointsStore!.set(K.streak(A), { last: "2026-12-21", count: 9 });
    await globalThis.__simpPointsStore!.zadd(K.lb(seasonAt()), 1200, `0x${"b2".repeat(20)}`);
    const c = await fullCopy();
    assert.equal(c.wallets.length, 2);
    assert.deepEqual(c.wallets.find((w) => w.address === A), {
      address: A, balance: 500, sPoints: 0, streak: { last: "2026-12-21", count: 9 }, seasonPoints: 0, gameNet: 500,
    });
  });
});

describe("the games guard (proxy)", () => {
  const post = (path: string) => proxy(new NextRequest(`https://simpcult.com${path}`, { method: "POST", headers: { origin: "https://simpcult.com", host: "simpcult.com", "content-length": "2" }, body: "{}" }));
  const used = (n: number) => {
    const now = Date.now();
    const day = { day: dayOf(now), games: n, points: 0, other: 0, total: n };
    globalThis.__simpUsage = { pending: new Map(), n: 0, since: now, hooked: true, read: { at: now, value: Promise.resolve({ days: [day], cfg: { limit: 500_000, games: "auto", rounds: 500, calib: null } }) } };
  };
  const NEW = ["slot/spin", "roulette/spin", "blackjack/deal", "arena/live/bet", "arena/live/boost", "arena/chog-fight/play"].map((p) => `/api/games/${p}`);

  it("under the day's share: every game starts rounds", async () => {
    used(100);
    for (const p of NEW) assert.equal((await post(p)).status, 200, p);
  });
  it("share used: no new round, with a message a player can read, and never a status the games retry", async () => {
    used(480_000);
    for (const p of NEW) {
      const r = await post(p);
      assert.equal(r.status, 409, p);
      const b = (await r.json()) as { code: string; error: string };
      assert.equal(b.code, "resting");
      assert.match(b.error, /points are safe/);
    }
  });
  it("what's already open always finishes, and points never stop", async () => {
    used(480_000);
    for (const p of ["/api/games/blackjack/action", "/api/games/arena/live/cancel", "/api/points/checkin", "/api/points/submit", "/api/auth/verify", "/api/admin/usage"])
      assert.equal((await post(p)).status, 200, p);
  });
});

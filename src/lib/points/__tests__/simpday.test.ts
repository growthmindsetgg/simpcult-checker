/**
 * Simp day (POINTS_CONFIG.simpDaily): a wallet's verified X post saying "simp", posted that UTC
 * day, doubles everything it earns from activities (check-ins, posts, alpha) for the rest of the
 * day, the post itself included; 00:00 UTC ends it. It stacks with the Telegram multiplier and
 * never touches game payouts, welcome bonuses or direct emissions. Assertions are on weight units
 * (ledger meta), not on the instant amount, which pacing decides. X's oEmbed is stubbed, chain
 * reads come from the store.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { publicClient } = await import("@/lib/server/chain");
const { getAddress } = await import("viem");
const { store } = await import("../store");
const { K } = await import("../keys");
const { POINTS_CONFIG, checkinReward, nextUtcMidnight, scaledReward, seasonAt } = await import("../config");
const { eligibleNfts } = await import("@/lib/eligible");
const { submit } = await import("../submissions");
const { checkin } = await import("../checkin");
const { credit, emit, emitSeasonEnd, ledger } = await import("../ledger");
const { walletProfile } = await import("../eligibility");
const { welcomeStatus } = await import("../welcome");
const { simpDayFactor, simpDayStatus, simpDayTrigger } = await import("../simpday");
const { declareHandle } = await import("@/lib/server/telegram");

const T0 = Date.parse("2026-12-20T10:00:00.000Z");
const HOUR = 3_600_000;
const SIMP = () => scaledReward(POINTS_CONFIG.rewards.simpPost.reward, seasonAt());
const XPOST = () => scaledReward(POINTS_CONFIG.rewards.xPost.reward, seasonAt());
const CHECKIN = (streak = 1) => checkinReward(seasonAt(), streak);

let n = 0;
let seq = 0;
/** what X's oEmbed says each post (by status id) reads */
let texts = new Map<string, string>();
const realFetch = globalThis.fetch;

beforeEach(async () => {
  freshStores();
  mock.timers.enable({ apis: ["Date"], now: T0 });
  texts = new Map();
  await store().set(K.owners(), {});
  for (const m of ["readContract", "getTransactionCount", "multicall"] as const) {
    mock.method(publicClient, m, async () => {
      throw new Error("no rpc in tests");
    });
  }
  globalThis.fetch = (async (input: string | URL) => {
    const post = new URL(String(input)).searchParams.get("url") ?? "";
    const [, handle, , id] = new URL(post).pathname.split("/");
    const text = texts.get(id) ?? "gm simps";
    return new Response(
      JSON.stringify({
        author_url: `https://twitter.com/${handle}`,
        author_name: handle,
        html: `<blockquote class="twitter-tweet"><p lang="en" dir="ltr">${text}</p>&mdash; ${handle} (@${handle})</blockquote>`,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
  mock.timers.reset();
});

/** an active Monad user (community: simp posts), with a verified X handle unless told otherwise */
async function community(opts: { verified?: boolean } = {}) {
  const a = wallet(0x5d00 + n++);
  await store().set(K.txCount(a), "120");
  return { a, handle: await verify(a, opts.verified ?? true) };
}

/** a Simp Cult holder (X posts) with a verified handle */
async function holder() {
  const a = wallet(0x5e00 + n++);
  await store().set(K.owners(), { ...((await store().get<Record<string, number[]>>(K.owners())) ?? {}), [a]: [100 + n] });
  await store().set(K.txCount(a), "3");
  return { a, handle: await verify(a, true) };
}

async function verify(a: string, verified: boolean) {
  const handle = `simp_t${n}`;
  await store().set(K.xHandle(a), { handle, verified, code: "SIMP-TEST", at: Date.now(), ...(verified ? { verifiedAt: Date.now() } : {}) });
  if (verified) await store().set(K.xOwner(handle), a);
  return handle;
}

/** a status link for a post made at `ts` (the id is X's snowflake for that time) */
function post(handle: string, ts = Date.now(), text?: string) {
  const id = ((BigInt(ts) - BigInt(1288834974657)) << BigInt(22)) + BigInt(seq++);
  if (text) texts.set(id.toString(), text);
  return `https://x.com/${handle}/status/${id}`;
}

const latest = async (a: string, reason: string) => (await ledger(a)).find((e) => e.reason === reason)!;

describe("simp day: switching it on", () => {
  it("a verified simp post from today switches it on and is paid 2× itself", async () => {
    const { a, handle } = await community();
    assert.equal((await simpDayStatus(a)).active, false);
    const s = await submit(a, { kind: "simp_post", url: post(handle) });
    assert.equal(s.status, "approved");
    assert.equal(s.simpDayStarted, true);
    assert.equal(s.simpDay, 2);
    const e = await latest(a, "simp_post");
    assert.equal(e.meta?.base, SIMP());
    assert.equal(e.meta?.units, SIMP() * 2);
    assert.equal(e.meta?.simpDay, 2);
    const st = await simpDayStatus(a);
    assert.equal(st.active, true);
    assert.equal(st.multiplier, 2);
    assert.equal(st.endsAt, nextUtcMidnight(T0));
    assert.equal(st.since, T0);
  });

  it("a holder's verified X post switches it on too", async () => {
    const { a, handle } = await holder();
    const s = await submit(a, { kind: "x_post", url: post(handle, Date.now(), "gm simp cult") });
    assert.equal(s.simpDayStarted, true);
    const e = await latest(a, "x_post");
    assert.equal(e.bucket, "active");
    assert.equal(e.meta?.units, XPOST() * 2);
    assert.equal((await simpDayStatus(a)).active, true);
  });

  it("a partner's simp post switches it on (community holders post simp posts)", async () => {
    const a = wallet(0x5f00 + n++);
    await store().set(K.txCount(a), "2");
    const handle = await verify(a, true);
    const skrumpeys = eligibleNfts().find((x) => x.name === "Skrumpeys")!.address!.toLowerCase();
    mock.method(publicClient, "multicall", (async (p: { contracts: { address: string }[] }) =>
      p.contracts.map((c) => ({ status: "success", result: c.address.toLowerCase() === skrumpeys ? BigInt(1) : BigInt(0) }))) as never);
    assert.equal((await walletProfile(a)).category, "partner");
    const s = await submit(a, { kind: "simp_post", url: post(handle) });
    assert.equal(s.bucket, "amu");
    assert.equal(s.simpDayStarted, true);
    assert.equal((await simpDayStatus(a)).active, true);
  });

  it("an unverified handle can't post, so nothing switches on", async () => {
    const { a, handle } = await community({ verified: false });
    await assert.rejects(submit(a, { kind: "simp_post", url: post(handle) }), (e) => (e as { code?: string }).code === "profile_required");
    assert.equal((await simpDayStatus(a)).active, false);
    assert.equal(await simpDayFactor(a), 1);
  });

  it("an older post (yesterday's) still pays, at 1×, and doesn't switch it on", async () => {
    const { a, handle } = await community();
    const s = await submit(a, { kind: "simp_post", url: post(handle, T0 - 20 * HOUR) });
    assert.equal(s.status, "approved");
    assert.equal(s.simpDayStarted, undefined);
    assert.equal(s.simpDay, undefined);
    const e = await latest(a, "simp_post");
    assert.equal(e.meta?.units, SIMP());
    assert.equal(e.meta?.simpDay, undefined);
    assert.equal((await simpDayStatus(a)).active, false);
    assert.equal(simpDayTrigger("simp_post", T0 - 20 * HOUR), false);
    assert.equal(simpDayTrigger("simp_post", T0 - HOUR), true);
    assert.equal(simpDayTrigger("alpha", T0), false, "only X posts switch it on");
  });

  it("the second post of the day is doubled but doesn't switch it on again", async () => {
    const { a, handle } = await community();
    await submit(a, { kind: "simp_post", url: post(handle) });
    mock.timers.tick(HOUR);
    const s2 = await submit(a, { kind: "simp_post", url: post(handle) });
    assert.equal(s2.simpDayStarted, undefined);
    assert.equal(s2.simpDay, 2);
    assert.equal((await simpDayStatus(a)).since, T0, "still the first post's switch-on");
  });

  it("a payout the store refuses undoes the switch-on, and the retry switches it on", async () => {
    const { pts } = freshStores();
    await store().set(K.owners(), {});
    const { a, handle } = await community();
    const url = post(handle);
    pts.failWith = "refused";
    pts.failCredits = 1;
    await assert.rejects(submit(a, { kind: "simp_post", url }));
    assert.equal((await simpDayStatus(a)).active, false);
    const s = await submit(a, { kind: "simp_post", url });
    assert.equal(s.simpDayStarted, true);
    assert.equal((await simpDayStatus(a)).active, true);
  });

  it("off in the config: nothing switches on, nothing doubles", async () => {
    const cfg = POINTS_CONFIG.simpDaily as { enabled: boolean };
    cfg.enabled = false;
    try {
      const { a, handle } = await community();
      const s = await submit(a, { kind: "simp_post", url: post(handle) });
      assert.equal(s.simpDayStarted, undefined);
      assert.equal((await latest(a, "simp_post")).meta?.units, SIMP());
      assert.equal((await simpDayStatus(a)).enabled, false);
    } finally {
      cfg.enabled = true;
    }
  });
});

describe("simp day: what it doubles", () => {
  it("a check-in after the post counts 2×, one before it doesn't", async () => {
    const before = await community();
    const c1 = await checkin(before.a);
    assert.equal(c1.units, CHECKIN());
    assert.equal(c1.simpDay, 1);
    assert.equal((await latest(before.a, "checkin")).meta?.simpDay, undefined);
    await submit(before.a, { kind: "simp_post", url: post(before.handle) });
    assert.equal((await latest(before.a, "checkin")).meta?.units, CHECKIN(), "the earlier check-in stays as it was");

    const after = await community();
    await submit(after.a, { kind: "simp_post", url: post(after.handle) });
    const c2 = await checkin(after.a);
    assert.equal(c2.units, CHECKIN() * 2);
    assert.equal(c2.simpDay, 2);
    const e = await latest(after.a, "checkin");
    assert.equal(e.meta?.simpDay, 2);
    assert.equal(e.meta?.multiplier, 1, "meta.multiplier stays the Telegram factor");
  });

  it("00:00 UTC ends it: the next day is back to 1×", async () => {
    const { a, handle } = await community();
    await submit(a, { kind: "simp_post", url: post(handle) });
    assert.equal((await checkin(a)).units, CHECKIN(1) * 2);
    mock.timers.tick(nextUtcMidnight(T0) - T0 + 5_000);
    const st = await simpDayStatus(a);
    assert.equal(st.active, false);
    assert.equal(st.endsAt, null);
    const c = await checkin(a);
    assert.equal(c.streak, 2);
    assert.equal(c.units, CHECKIN(2));
    assert.equal(c.simpDay, 1);
  });

  it("stacks with Telegram: 3× × 2×", async () => {
    const { a, handle } = await community();
    const tg = await declareHandle(getAddress(a), `tg_simp_${n}`);
    assert.equal(tg.ok, true);
    await submit(a, { kind: "simp_post", url: post(handle) });
    const e = await latest(a, "simp_post");
    const m = POINTS_CONFIG.telegramMultiplier;
    assert.equal(e.meta?.multiplier, m);
    assert.equal(e.meta?.units, SIMP() * m * 2);
    const c = await checkin(a);
    assert.equal(c.multiplier, m);
    assert.equal(c.units, CHECKIN() * m * 2);
  });

  it("never touches game payouts, welcome bonuses, direct emissions (weekly board, admin grants) or the holding drop", async () => {
    const { a, handle } = await community();
    await submit(a, { kind: "simp_post", url: post(handle) });
    assert.equal((await simpDayStatus(a)).active, true);

    const win = await credit(a, 500, "game:slot:win", "spin-simpday");
    assert.equal(win.entry.amount, 500);
    assert.equal(win.entry.meta?.simpDay, undefined);

    const w = await welcomeStatus(await walletProfile(a));
    assert.equal(w.status, "granted");
    assert.equal(w.status === "granted" ? w.amount : 0, POINTS_CONFIG.welcome.community);
    assert.equal((await latest(a, "welcome")).meta?.simpDay, undefined);

    const prize = await emit("active", a, 10_000, "game_week", "gweek:test", { place: 1 });
    assert.equal(prize.entry.amount, 10_000);
    assert.equal(prize.entry.meta?.simpDay, undefined);

    // the holding drop is paid with emitSeasonEnd, flat
    const drop = await emitSeasonEnd("holding", a, 7_000, seasonAt(), 1_000_000, "holding_drop", "hold:test");
    assert.equal(drop.entry.amount, 7_000);
    assert.equal(drop.entry.meta?.simpDay, undefined);
  });
});

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { verifyHand } from "../fair";
import type { HandResponse } from "../types";
import { guestBlackjack } from "../ui/guestBlackjack";
import { createGuestStore, finishGuestRound, guestPhase, guestStaked, startGuest, type StorageLike } from "../../shared/guest";

/**
 * 21 for a guest (ui/guestBlackjack.ts): the server's engine on a local seed; one hand, doubles
 * and splits included, never past the 1,000 pretend points; a reload mid-hand replays the hand
 * where it stood and can't deal another; the hand verifies like a real one; no request made.
 */
const T0 = 1_750_000_000_000;
const SEED = "guest-seed-0021";

function table() {
  const map = new Map<string, string>();
  const st: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  const store = createGuestStore(() => st);
  assert.ok(store.update((s) => startGuest(s, "Card Simp", T0)).ok);
  return { st, store, api: guestBlackjack(store, () => T0 + 1) };
}

/** a fresh table dealt `bet`, retried until the first hand satisfies `want` */
async function dealUntil(bet: number, want: (h: HandResponse) => boolean, tries = 400) {
  for (let i = 0; i < tries; i++) {
    const t = table();
    const s = await t.api.state();
    assert.ok(s.ok && s.data.serverSeedHash && s.data.nonce !== null);
    const r = await t.api.deal(bet, SEED, s.data.serverSeedHash!, s.data.nonce!);
    assert.ok(r.ok, r.ok ? "" : r.err.error);
    if (want(r.data)) return { ...t, hand: r.data };
  }
  assert.fail("no such hand dealt");
}

/** stand on every hand until the round is over */
async function standOut(api: ReturnType<typeof guestBlackjack>, h: HandResponse) {
  while (h.table.phase === "player") {
    const r = await api.action(h.handId, h.table.seq, "stand");
    assert.ok(r.ok, r.ok ? "" : r.err.error);
    h = r.data;
  }
  return h;
}

const verifies = async (h: HandResponse) => {
  assert.ok(h.serverSeed && h.actions);
  const v = await verifyHand({
    serverSeed: h.serverSeed,
    serverSeedHash: h.serverSeedHash,
    clientSeed: h.clientSeed,
    nonce: h.nonce,
    bet: h.bet,
    actions: h.actions,
    hands: h.table.hands.map((x) => x.cards),
    dealer: h.table.dealer.cards as string[],
    totalReturn: h.table.returned ?? -1,
  });
  return v.hashOk && v.outcomeOk;
};

const calls: unknown[][] = [];
let realFetch: typeof fetch;
beforeEach(() => {
  calls.length = 0;
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (...a: unknown[]) => {
    calls.push(a);
    throw new Error("no network in guest mode");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  assert.deepEqual(calls, [], "the guest table made a request");
});

describe("guest 21", () => {
  it("one hand: recorded at the deal, settled at its end, verifiable, nothing credited", async () => {
    const { store, api, hand } = await dealUntil(100, (h) => h.table.phase === "player");
    assert.equal(guestPhase(store.get()), "playing", "the deal records the round");
    assert.equal(hand.balance, 900);
    const done = await standOut(api, hand);
    assert.ok(await verifies(done));
    const g = store.get();
    assert.equal(guestPhase(g), "settled");
    assert.equal(g?.round?.returned, done.table.returned);
    assert.equal(g?.balance, 900, "the stored points never get what it paid");
    assert.equal(done.balance, 900 + done.table.returned!, "the readout adds it up");
    assert.ok(store.update((x) => finishGuestRound(x, T0 + 9)).ok);
    const s = await api.state();
    assert.ok(s.ok);
    // tries two and three: a new hand on a new seed each time, on the full pretend points; then locked
    assert.notEqual(s.data.serverSeedHash, done.serverSeedHash);
    assert.equal(s.data.balance, 1_000);
    const seeds = new Set([done.serverSeedHash]);
    for (let k = 2; k <= 3; k++) {
      const st = await api.state();
      assert.ok(st.ok);
      seeds.add(st.data.serverSeedHash!);
      const d = await api.deal(100, SEED, st.data.serverSeedHash!, st.data.nonce!);
      assert.ok(d.ok, `try ${k}`);
      if (d.data.table.phase !== "done") assert.ok((await api.action(d.data.handId, 0, "stand")).ok);
      assert.ok(store.update((x) => finishGuestRound(x, T0 + 9 + k)).ok);
    }
    assert.equal(seeds.size, 3);
    const s4 = await api.state();
    assert.ok(s4.ok);
    const again = await api.deal(100, SEED, s4.data.serverSeedHash!, s4.data.nonce!);
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.err.error, /guest tries here are used/);
  });

  it("a natural settles at the deal", async () => {
    const { store, hand } = await dealUntil(10, (h) => h.table.phase === "done", 2_000);
    assert.equal(guestPhase(store.get()), "settled");
    assert.ok(await verifies(hand));
  });

  it("a double takes its stake from the pretend points, never past 1,000 in all", async () => {
    const half = await dealUntil(500, (h) => h.table.phase === "player" && h.table.legal.double);
    const d = await half.api.action(half.hand.handId, half.hand.table.seq, "double");
    assert.ok(d.ok);
    assert.equal(half.store.get()?.balance, 0);
    assert.equal(guestStaked(half.store.get()?.round), 1_000);

    const all = await dealUntil(1_000, (h) => h.table.phase === "player" && h.table.legal.double);
    const refused = await all.api.action(all.hand.handId, all.hand.table.seq, "double");
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.equal(refused.err.code, "insufficient");
    assert.equal(all.store.get()?.round?.hand?.actions.length, 0, "the refused double left the hand as it was");
    assert.equal(guestStaked(all.store.get()?.round), 1_000);
    const done = await standOut(all.api, all.hand);
    assert.equal(done.table.phase, "done");
  });

  it("a split is part of the same hand, and its stake counts toward the 1,000", async () => {
    const t = await dealUntil(500, (h) => h.table.phase === "player" && h.table.legal.split, 3_000);
    const sp = await t.api.action(t.hand.handId, t.hand.table.seq, "split");
    assert.ok(sp.ok);
    assert.equal(t.store.get()?.balance, 0);
    assert.equal(t.store.get()?.round?.id, t.hand.handId, "still the one round");
    if (sp.data.table.phase === "player" && sp.data.table.legal.double) {
      const d = await t.api.action(sp.data.handId, sp.data.table.seq, "double");
      assert.equal(d.ok, false, "no pretend points left to double a split hand");
    }
    const done = await standOut(t.api, sp.data);
    assert.ok(await verifies(done));
    assert.equal(guestPhase(t.store.get()), "settled");
    assert.equal(guestStaked(t.store.get()?.round), 1_000);
  });

  it("a reload mid-hand brings the hand back as it stood, and can't deal another", async () => {
    // a hand that is still on after the hit (a hit can bust, which ends the round: no hand to bring back)
    let t: Awaited<ReturnType<typeof dealUntil>> | null = null;
    let hit: Awaited<ReturnType<ReturnType<typeof guestBlackjack>["action"]>> | null = null;
    for (let i = 0; i < 200 && !(hit?.ok && hit.data.table.phase === "player"); i++) {
      t = await dealUntil(100, (h) => h.table.phase === "player" && h.table.legal.hit);
      hit = await t.api.action(t.hand.handId, t.hand.table.seq, "hit");
    }
    assert.ok(t && hit?.ok && hit.data.table.phase === "player", "a hand still on after a hit");
    const reloaded = guestBlackjack(createGuestStore(() => t.st));
    const s = await reloaded.state();
    assert.ok(s.ok);
    assert.ok(s.data.hand, "back mid-hand");
    assert.equal(s.data.hand.handId, t.hand.handId);
    assert.deepEqual(s.data.hand.table, hit.data.table);
    assert.equal(s.data.serverSeedHash, null, "no new commitment while the hand is on");
    const deal = await reloaded.deal(100, SEED, "22".repeat(32), 1);
    assert.equal(deal.ok, false);
    if (!deal.ok) assert.equal(deal.err.code, "hand-live");
    if (s.data.hand.table.phase === "player") {
      const stale = await reloaded.action(s.data.hand.handId, s.data.hand.table.seq - 1, "stand");
      assert.equal(stale.ok, false);
      const done = await standOut(reloaded, s.data.hand);
      assert.ok(await verifies(done));
    }
    assert.equal(guestPhase(t.store.get()), "settled");
  });

  it("an illegal move or a stale commitment writes nothing", async () => {
    const t = table();
    const s = await t.api.state();
    assert.ok(s.ok);
    const stale = await t.api.deal(100, SEED, "33".repeat(32), 1);
    assert.equal(stale.ok, false);
    assert.equal((await t.api.deal(100, SEED, s.data.serverSeedHash!, 2)).ok, false, "wrong hand number");
    assert.equal((await t.api.deal(30, SEED, s.data.serverSeedHash!, 1)).ok, false, "not a bet step");
    assert.equal((await t.api.action("bj-guest-nope", 0, "stand")).ok, false);
    assert.equal(guestPhase(t.store.get()), "ready");
  });
});

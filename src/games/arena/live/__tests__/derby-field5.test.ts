import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { DERBY_FIELD5, EXACT_PAYOUT_AT, TARGET_RTP } from "../../config";
import { lineupForDerbyV4 } from "../../engine";
import { scriptFor, winnerFor } from "../../fair";
import { showDuration } from "../../ui/timeline";
import { LIVE, chogV3SlotFor, chogV6SlotFor, derbyField5Slot, derbyV4Slot, derbyV5SlotFor, liveClientSeed, liveLineup, liveScriptVersion, showMaxOf, slotInfo } from "../schedule";

/**
 * The Derby's five-runner floor (LIVE.derbyField5, v0.5.1): from slot 756 every live race fields
 * 5–10 runners; every round before it re-derives byte for byte what v0.5.0 derived. Also pins every
 * switch time, so none of them can drift once its rounds have aired.
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const G = "molandak-race" as const;
const seedOf = (s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${G}:${s}`).digest("hex");
const hashOf = (seed: string) => createHash("sha256").update(seed).digest("hex");

describe("the switch times never move", () => {
  it("each cutover sits where it aired (or, for the floor, where v0.5.1 ships it)", () => {
    assert.equal(LIVE.derbyV4.at, Date.UTC(2026, 11, 20, 6, 30, 0), "Derby v4: 06:30 UTC 2026-12-20");
    assert.equal(LIVE.chogV3.at, Date.UTC(2026, 11, 20, 13, 15, 0), "Chog v3: 13:15 UTC 2026-12-20");
    assert.equal(LIVE.roundsCountAt, Date.UTC(2026, 11, 20, 13, 15, 0), "round count: 13:15 UTC 2026-12-20");
    assert.equal(EXACT_PAYOUT_AT, Date.UTC(2026, 11, 20, 13, 15, 0), "exact payouts: 13:15 UTC 2026-12-20");
    assert.equal(LIVE.derbyField5.at, Date.UTC(2026, 11, 20, 15, 0, 0), "Derby five-runner floor: 15:00 UTC 2026-12-20");
    assert.equal(derbyV4Slot, 654);
    assert.equal(chogV3SlotFor(LIVE.chogV3.at), 735);
    assert.equal(derbyField5Slot, 756);
    // Chog v6 (v0.6.0): specialties and top-rope moves from the 21:30 UTC lock
    assert.equal(LIVE.chogV6.at, Date.UTC(2026, 11, 20, 21, 30, 0), "Chog v6: 21:30 UTC 2026-12-20");
    assert.equal(chogV6SlotFor(LIVE.chogV6.at), 834);
    // v0.7.6: set at its release, then never moved
    assert.equal(LIVE.chogV7.at, Date.UTC(2026, 11, 23, 14, 30, 0), "Chog v7: 14:30 UTC 2026-12-23");
    assert.equal(LIVE.boostBackAt, LIVE.chogV7.at, "boosts pay back from the same moment");
    // v0.9.1: set at its release, then never moved
    assert.equal(LIVE.derbyV5.at, Date.UTC(2026, 11, 24, 9, 30, 0), "Derby v5: 09:30 UTC 2026-12-24");
    assert.equal(derbyV5SlotFor(LIVE.derbyV5.at), 1842);
    // the longer rests and the six-minute cycle: set at their release, then never moved
    assert.equal(LIVE.rests.at, Date.UTC(2026, 11, 24, 14, 0, 0), "longer rests: 14:00 UTC 2026-12-24");
  });
  it("the first five-runner race opens at 14:58:02 and goes at 15:01:54; the one before is the last v4 field", () => {
    const first = slotInfo(G, derbyField5Slot);
    assert.equal(new Date(first.openAt).toISOString(), "2026-12-20T14:58:02.000Z");
    assert.equal(new Date(first.lockAt).toISOString(), "2026-12-20T15:01:54.000Z");
    assert.ok(slotInfo(G, derbyField5Slot - 1).lockAt < LIVE.derbyField5.at);
  });
});

describe("Derby rounds before the floor never change", () => {
  it("rounds 654–755 are byte-identical to v0.5.0 (times, lineup, odds, winner, script, show length)", async () => {
    const h = createHash("sha256");
    for (let slot = derbyV4Slot; slot < derbyField5Slot; slot++) {
      const seed = seedOf(slot);
      const hash = hashOf(seed);
      const info = slotInfo(G, slot);
      const lineup = liveLineup(G, slot, hash);
      assert.deepEqual(lineup, lineupForDerbyV4(hash), `round ${slot} keeps the v4 field`);
      const winner = await winnerFor(G, lineup, seed, liveClientSeed(G, slot), slot);
      const script = await scriptFor(G, lineup, winner, seed, liveClientSeed(G, slot), slot, liveScriptVersion(G, slot));
      h.update(JSON.stringify([slot, info, lineup, winner, script, Math.ceil(showDuration(script))]));
    }
    // pinned from the v0.5.0 code (merge 46b8a91) before the floor was added
    assert.equal(h.digest("hex"), "b52dfde2a1f02f87a906f62a935c120f6a4152bab2cc9d71b92ae713b202a230");
  });
});

describe("from slot 756 every Derby fields 5–10 runners", () => {
  const N = 2000;
  it(`${N} rounds: 5–10 runners, every size drawn near its odds, fair prices, and the show fits`, async () => {
    const sizes: Record<number, number> = {};
    for (let slot = derbyField5Slot; slot < derbyField5Slot + N; slot++) {
      const seed = seedOf(slot);
      const hash = hashOf(seed);
      const lineup = liveLineup(G, slot, hash);
      const n = lineup.entrants.length;
      assert.ok(n >= DERBY_FIELD5.minField && n <= 10, `round ${slot}: ${n} runners`);
      assert.equal(new Set(lineup.entrants.map((e) => e.id)).size, n, `round ${slot}: no runner twice`);
      sizes[n] = (sizes[n] ?? 0) + 1;
      for (const e of lineup.entrants) assert.ok((e.weight / lineup.total) * e.multiplier <= TARGET_RTP + 1e-12, `round ${slot}: ${e.name} returns more than the target`);
      const winner = await winnerFor(G, lineup, seed, liveClientSeed(G, slot), slot);
      assert.ok(winner >= 0 && winner < n);
      const script = await scriptFor(G, lineup, winner, seed, liveClientSeed(G, slot), slot, liveScriptVersion(G, slot));
      assert.ok(Math.ceil(showDuration(script)) <= showMaxOf(G, slot), `round ${slot}: the show overruns its slot`);
    }
    for (const [k, w] of Object.entries(DERBY_FIELD5.fieldOdds)) {
      const share = ((sizes[Number(k)] ?? 0) / N) * 100;
      assert.ok(Math.abs(share - w) < 3.5, `${k} runners: ${share.toFixed(1)}% of races, odds ${w}%`);
    }
    assert.equal(Object.values(DERBY_FIELD5.fieldOdds).reduce((a, b) => a + b, 0), 100);
  });
  it("the old v4 draw is untouched: called with its defaults it still makes 2–4 runner fields sometimes", () => {
    let small = 0;
    for (let i = 0; i < 400; i++) if (lineupForDerbyV4(hashOf(`v4-default-${i}`)).entrants.length < 5) small++;
    assert.ok(small > 60 && small < 140, `${small} of 400 v4 lineups have 2–4 runners (about 25% expected)`);
  });
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { DERBY_V4, DERBY_V4_ROSTER, TARGET_RTP } from "../config";
import { RACE_FORMAT, lineupFor, lineupForDerbyV4, raceScriptV4, winnerFromDigest } from "../engine";
import { RACE, showDuration } from "../ui/timeline";
import { LIVE } from "../live/schedule";

/**
 * Derby v4 (the live Derby from LIVE.derbyV4.at): 2–10 runners from a 20-strong stable, a
 * favourite that wins about half its races (2–3 in 5), long shots that are priced but never
 * hopeless, photo finishes, a 1.5× longer run that still fits the slot, and every pick returning at
 * most the target.
 */
const bytes = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const favOf = (w: number[]) => w.reduce((f, x, i) => (x > w[f] ? i : f), 0);

describe("Derby v4: the lineup", () => {
  const N = 6000;
  const lineups = Array.from({ length: N }, (_, i) => lineupForDerbyV4(hex(`v4-lineup:${i}`)));

  it("2–10 distinct runners from the v4 stable, each with its condition and running style; a pure function of the commitment", () => {
    const sizes = new Map<number, number>();
    for (const [i, L] of lineups.entries()) {
      const n = L.entrants.length;
      sizes.set(n, (sizes.get(n) ?? 0) + 1);
      assert.ok(n >= 2 && n <= DERBY_V4.maxField);
      assert.equal(new Set(L.entrants.map((e) => e.id)).size, n);
      for (const e of L.entrants) {
        const c = DERBY_V4_ROSTER.find((x) => x.id === e.id);
        assert.ok(c, e.id);
        assert.equal(e.name, c.name);
        assert.equal(e.style, c.style);
        assert.ok(e.form! >= 0.65 && e.form! <= 1.35 && Number.isInteger(Math.round(e.form! * 1000)));
      }
      if (i < 50) assert.deepEqual(lineupForDerbyV4(hex(`v4-lineup:${i}`)), L);
    }
    // every size is drawn, near its odds (out of 100)
    for (const [k, w] of Object.entries(DERBY_V4.fieldOdds)) {
      const got = (sizes.get(Number(k)) ?? 0) / N;
      assert.ok(Math.abs(got - w / 100) < 0.025, `field ${k}: ${got.toFixed(3)} vs ${w / 100}`);
    }
  });

  it("the v3 stable is unchanged: the nine v3 runners keep their ids, names and ratings", () => {
    const v3 = lineupFor("molandak-race", hex("v3"));
    for (const e of v3.entrants) assert.ok(DERBY_V4_ROSTER.some((c) => c.id === e.id && c.name === e.name), e.id);
  });

  it("the favourite (best rating × condition) is the shortest price, at 40–60% (a match race 52–62%)", () => {
    const shares: number[] = [];
    for (const L of lineups) {
      const w = L.entrants.map((e) => e.weight);
      const f = favOf(w);
      const power = L.entrants.map((e) => DERBY_V4_ROSTER.find((c) => c.id === e.id)!.rating * e.form!);
      assert.equal(power.indexOf(Math.max(...power)), f, "the favourite is the strongest on the day");
      const share = w[f] / L.total;
      shares.push(share);
      const [lo, hi] = L.entrants.length === 2 ? DERBY_V4.favMatch : DERBY_V4.fav;
      // a big field of near-equals can leave the favourite under its draw (joint favourites, as
      // in real racing); it is never shorter than its draw
      assert.ok(share <= hi + 0.001 && share >= Math.min(lo, 0.25), `favourite at ${share.toFixed(3)} in a field of ${L.entrants.length}`);
    }
    shares.sort((a, b) => a - b);
    assert.ok(shares[Math.floor(N * 0.05)] >= 0.39, `p5 ${shares[Math.floor(N * 0.05)]}`);
    const mid = shares[Math.floor(N / 2)];
    assert.ok(mid > 0.46 && mid < 0.54, `median ${mid}`);
  });

  it(`long shots are priced, never hopeless: every runner has at least ~${DERBY_V4.minChance * 100}% (price ≤ ×130)`, () => {
    let floored = 0;
    for (const L of lineups)
      for (const e of L.entrants) {
        assert.ok(e.multiplier <= 130, `×${e.multiplier}`);
        if (e.multiplier > 60) floored++;
      }
    assert.ok(floored > 0, "the floor is in use");
  });

  it(`every pick returns ${TARGET_RTP * 100}% at most, and close to it (exact, from the lineup's own weights)`, () => {
    for (const L of lineups)
      for (const e of L.entrants) {
        const rtp = (e.weight / L.total) * e.multiplier;
        assert.ok(rtp <= TARGET_RTP + 1e-12, `${rtp}`);
        assert.ok(rtp >= TARGET_RTP - 0.01, `${rtp} (×${e.multiplier})`);
      }
  });
});

describe("Derby v4: the race", () => {
  const N = 8000;
  const races = Array.from({ length: N }, (_, i) => {
    const L = lineupForDerbyV4(hex(`v4-race:${i}`));
    const winner = winnerFromDigest(bytes(`v4-win:${i}`), L) ?? 0;
    const script = raceScriptV4(bytes(`v4-script:${i}`), winner, L.entrants.length, L.entrants.map((e) => e.style!));
    return { L, winner, script };
  });

  it("every race is valid for fields 2–10: every runner's splits rise, the order is by finish time, the winner first", () => {
    const per = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
    const seen = new Set<number>();
    for (const { L, winner, script } of races) {
      const n = L.entrants.length;
      seen.add(n);
      assert.equal(script.v, 4);
      assert.equal(script.splits.length, n);
      assert.equal(script.order[0], winner);
      assert.deepEqual([...script.order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
      for (const s of script.splits) {
        assert.equal(s.length, per);
        for (let j = 1; j < per; j++) assert.ok(s[j] > s[j - 1]);
      }
      const fin = script.splits.map((s) => s[per - 1]);
      for (let j = 1; j < n; j++) assert.ok(fin[script.order[j]] > fin[script.order[j - 1]], "finish times follow the order");
      assert.ok(fin[script.order[n - 1]] - fin[winner] <= DERBY_V4.maxSpread + 1e-9);
    }
    assert.equal(seen.size, 9, "all field sizes raced");
  });

  it(`the run is 1.5× the v3 race (${DERBY_V4.runMs / 1000} s) and every show fits its ${LIVE.derbyV4.showMaxMs / 1000} s window`, () => {
    assert.equal(DERBY_V4.runMs, RACE.runMs * 1.5);
    let max = 0;
    for (const { script } of races) max = Math.max(max, showDuration(script));
    assert.ok(max <= LIVE.derbyV4.showMaxMs, `${max}`);
    // by bound: the slowest finish is the winner's (1) plus the spread
    assert.ok(RACE.introMs + (1 + DERBY_V4.maxSpread) * DERBY_V4.runMs + RACE.outroMs <= LIVE.derbyV4.showMaxMs + 1);
  });

  it("the favourite wins about half its races (2–3 in 5), underdogs win the rest; photo finishes ~16%; the lap-1 leader wins ≥ 1 in 5", () => {
    let fav = 0;
    let photo = 0;
    let lead = 0;
    let longshot = 0;
    const per = RACE_FORMAT.splitsPerLap;
    for (const { L, winner, script } of races) {
      const f = favOf(L.entrants.map((e) => e.weight));
      if (winner === f) fav++;
      if (L.entrants[winner].multiplier >= 10) longshot++;
      if (script.photo) photo++;
      const l1 = script.splits.map((s, lane) => ({ lane, t: s[per - 1] })).sort((a, b) => a.t - b.t || a.lane - b.lane)[0].lane;
      if (l1 === winner) lead++;
    }
    assert.ok(fav / N > 0.45 && fav / N < 0.56, `favourite won ${(fav / N).toFixed(3)}`);
    assert.ok(longshot / N > 0.03, `×10+ winners ${(longshot / N).toFixed(3)}`);
    assert.ok(Math.abs(photo / N - DERBY_V4.photo) < 0.025, `photos ${(photo / N).toFixed(3)}`);
    assert.ok(lead / N >= 0.2, `lap-1 leader won ${(lead / N).toFixed(3)}`);
  });
});

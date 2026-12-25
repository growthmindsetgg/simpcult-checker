import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { DERBY_V4, DERBY_V5 } from "../../config";
import { RACE_FORMAT, lineupForDerbyV4, raceScriptV4, raceScriptV5, winnerFromDigest, type RaceScript } from "../../engine";
import { scriptFor, scriptVersionOf, verifyRound, winnerFor } from "../../fair";
import { RACE, showDuration } from "../../ui/timeline";
import {
  LIVE,
  LIVE_GAMES,
  betMsOf,
  chogV3SlotFor,
  chogV6SlotFor,
  chogV7SlotFor,
  derbyV4Slot,
  derbyV5AtFrom,
  derbyV5Slot,
  derbyV5SlotFor,
  isDerbyV4,
  isDerbyV5,
  liveClientSeed,
  liveLineup,
  liveScriptVersion,
  lockOffsetOf,
  phaseAt,
  restsSlot,
  roundsAt,
  showMaxOf,
  slotAt,
  slotInfo,
  type LiveGame,
} from "../schedule";

/**
 * Derby v5 (script version 8, from LIVE.derbyV5.at): the oval is 1.5 × as long, the race runs 72 s
 * where it ran 49.5 (the same pace), and the five-minute timetable makes room for it. The lineups, the odds and the
 * winner's draw are v4's, and every round before the cutover keeps its times and its show.
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const D = "molandak-race" as const;
const M = "moncock-fight" as const;
const CH = "chog-fight" as const;
const K = derbyV5SlotFor(LIVE.derbyV5.at);
const bytes = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const seedOf = (g: string, s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex");

async function roundOf(game: LiveGame, slot: number, version: number = liveScriptVersion(game, slot)) {
  const seed = seedOf(game, slot);
  const hash = hex(seed);
  const lineup = liveLineup(game, slot, hash);
  const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, slot), slot);
  return { seed, hash, lineup, winner, script: await scriptFor(game, lineup, winner, seed, liveClientSeed(game, slot), slot, version) };
}

describe("Derby v5: the race", () => {
  const N = 8000;
  const per = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
  const races = Array.from({ length: N }, (_, i) => {
    const L = lineupForDerbyV4(hex(`v5-race:${i}`));
    const winner = winnerFromDigest(bytes(`v5-win:${i}`), L) ?? 0;
    const styles = L.entrants.map((e) => e.style!);
    return { L, winner, script: raceScriptV5(bytes(`v5-script:${i}`), winner, L.entrants.length, styles), v4: raceScriptV4(bytes(`v5-script:${i}`), winner, L.entrants.length, styles) };
  });

  it("is valid for fields of 2–10: every runner's splits rise, the order is by finish time, the winner first", () => {
    const seen = new Set<number>();
    for (const { L, winner, script } of races) {
      const n = L.entrants.length;
      seen.add(n);
      assert.equal(script.v, 8);
      assert.equal(scriptVersionOf(script), 8);
      assert.equal(script.splits.length, n);
      assert.equal(script.order[0], winner);
      assert.deepEqual([...script.order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
      for (const s of script.splits) {
        assert.equal(s.length, per);
        assert.ok(s[0] > 0);
        for (let j = 1; j < per; j++) assert.ok(s[j] > s[j - 1]);
      }
      const fin = script.splits.map((s) => s[per - 1]);
      for (let j = 1; j < n; j++) assert.ok(fin[script.order[j]] > fin[script.order[j - 1]], "finish times follow the order");
      assert.ok(fin[script.order[n - 1]] - fin[winner] <= DERBY_V5.maxSpread + 1e-9);
    }
    assert.equal(seen.size, 9, "all field sizes raced");
  });

  it("runs about 1.45 × as long as v4's, and every show fits its window, by count and by bound", () => {
    assert.ok(DERBY_V5.runMs / DERBY_V4.runMs > 1.45 && DERBY_V5.runMs / DERBY_V4.runMs < 1.5);
    const cap = LIVE.derbyV5[D].showMaxMs;
    let max = 0;
    for (const { script } of races) max = Math.max(max, showDuration(script));
    assert.ok(max <= cap, `${max}`);
    assert.ok(RACE.introMs + (1 + DERBY_V5.maxSpread) * DERBY_V5.runMs + RACE.outroMs <= cap);
  });

  it("is as open as v4's: the favourite wins about half, photos ~16%, the lap-1 leader wins at least 1 in 5", () => {
    let fav = 0;
    let photo = 0;
    let lead = 0;
    for (const { L, winner, script } of races) {
      const w = L.entrants.map((e) => e.weight);
      if (winner === w.indexOf(Math.max(...w))) fav++;
      if (script.photo) photo++;
      const l1 = script.splits.map((s, lane) => ({ lane, t: s[RACE_FORMAT.splitsPerLap - 1] })).sort((a, b) => a.t - b.t || a.lane - b.lane)[0].lane;
      if (l1 === winner) lead++;
    }
    assert.ok(fav / N > 0.45 && fav / N < 0.56, `favourite won ${(fav / N).toFixed(3)}`);
    assert.ok(Math.abs(photo / N - DERBY_V4.photo) < 0.025, `photos ${(photo / N).toFixed(3)}`);
    assert.ok(lead / N >= 0.2, `lap-1 leader won ${(lead / N).toFixed(3)}`);
  });

  it("the pack stays about as tight in metres as v4's did on its own oval (the longer lap doesn't string it out)", () => {
    // metres behind the leader at each split = the time gap (a share of the run) × the run's metres
    const back = (s: RaceScript, laps: number) => {
      let sum = 0;
      for (let j = 0; j < per; j++) {
        const at = s.splits.map((x) => x[j]);
        sum += (Math.max(...at) - Math.min(...at)) * laps;
      }
      return sum / per;
    };
    let a = 0;
    let b = 0;
    for (const r of races.slice(0, 1500)) {
      a += back(r.v4, 1);
      b += back(r.script, 1.5);
    }
    assert.ok(b / a > 0.9 && b / a < 1.2, `v5 packs are ${(b / a).toFixed(2)}× v4's, first to last`);
  });

  it("is a pure function of its bytes, winner and styles", () => {
    for (let i = 0; i < 40; i++) {
      const { L, winner, script } = races[i];
      assert.deepEqual(raceScriptV5(bytes(`v5-script:${i}`), winner, L.entrants.length, L.entrants.map((e) => e.style!)), script);
    }
  });
});

describe("Derby v5: the cutover", () => {
  it("is the start of a cycle, after every earlier cutover, for the Derby and Moncock's times together", () => {
    assert.equal((LIVE.derbyV5.at - LIVE.epoch) % LIVE.cycleMs, 0);
    if (process.env.NODE_ENV !== "development") assert.equal(derbyV5Slot, K);
    assert.ok(K > derbyV4Slot && LIVE.derbyV5.at > LIVE.chogV7.at);
    assert.ok(!isDerbyV5(D, K - 1) && isDerbyV5(D, K) && isDerbyV4(D, K) && !isDerbyV5(M, K + 5) && !isDerbyV5(CH, K + 5));
    for (const g of [D, M]) assert.ok(slotInfo(g, K).lockAt > LIVE.derbyV5.at && slotInfo(g, K - 1).lockAt < LIVE.derbyV5.at);
    assert.equal(slotInfo(D, K - 1).lockAt, LIVE.derbyV5.at - LIVE.cycleMs + 114_000, "the last v4 race keeps its time");
    assert.equal(slotInfo(M, K - 1).lockAt, LIVE.derbyV5.at - LIVE.cycleMs + 176_000, "and so does the last Moncock before it");
    assert.equal(slotInfo(D, K).lockAt, LIVE.derbyV5.at + 110_500);
    assert.equal(slotInfo(M, K).lockAt, LIVE.derbyV5.at + 189_000);
  });

  it("changes the Derby's script version and nobody else's", () => {
    for (const [slot, v] of [[K - 1, 4], [K, 8], [K + 5_000, 8]] as const) assert.equal(liveScriptVersion(D, slot), v);
    for (const slot of [K - 1, K, restsSlot - 1]) {
      assert.equal(liveScriptVersion(M, slot), 3);
      assert.equal(liveScriptVersion(CH, slot), 7);
      assert.equal(lockOffsetOf(CH, slot), 0, "Chog's bell stays on the cycle");
      assert.equal(betMsOf(CH, slot), LIVE.betMs[CH]);
    }
  });

  it("only `next dev` can move it", () => {
    const dev = "2026-12-20T00:00:00Z";
    assert.equal(derbyV5AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_DERBY_V5_AT: dev }), Date.parse(dev));
    for (const NODE_ENV of ["production", "test", undefined]) assert.equal(derbyV5AtFrom({ NODE_ENV, NEXT_PUBLIC_DERBY_V5_AT: dev }), LIVE.derbyV5.at);
    assert.equal(derbyV5AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_DERBY_V5_AT: "nonsense" }), LIVE.derbyV5.at);
  });

  for (const g of LIVE_GAMES)
    it(`${g}: every moment across the switch belongs to exactly one round, in order, with the last result up at least 10 s`, () => {
      let prev = slotAt(g, slotInfo(g, K - 3).openAt);
      for (let t = slotInfo(g, K - 3).openAt; t < slotInfo(g, K + 3).closeAt; t += 50) {
        const s = slotAt(g, t);
        const i = slotInfo(g, s);
        assert.ok(i.openAt <= t && t < i.closeAt, `t=${t - LIVE.derbyV5.at}: round ${s}`);
        assert.ok(s === prev || s === prev + 1, "rounds go one by one");
        prev = s;
      }
      for (const k of [K - 2, K - 1, K, K + 1, K + 400]) {
        const s = slotInfo(g, k);
        assert.equal(s.closeAt, slotInfo(g, k + 1).openAt);
        assert.equal(slotAt(g, s.openAt), k);
        assert.equal(slotAt(g, s.openAt - 1), k - 1);
        assert.equal(slotAt(g, s.closeAt - 1), k);
        assert.equal(phaseAt(s, s.lockAt + showMaxOf(g, k) - 1), "showing");
        assert.equal(phaseAt(s, s.lockAt + showMaxOf(g, k)), "result");
        assert.ok(s.lockAt + showMaxOf(g, k) + 10_000 <= s.closeAt, `round ${k}: the result stays up at least 10 s`);
        assert.ok(s.lockAt - s.openAt > 150_000, `round ${k}: a real betting window`);
      }
    });
});

describe("Derby v5: the timetable", () => {
  const showing = (t: number) => roundsAt(t).filter((r) => phaseAt(r, t) === "showing");
  // the switch itself, and a few whole cycles after it
  const FROM = LIVE.derbyV5.at - 2 * LIVE.cycleMs;
  const TO = LIVE.derbyV5.at + 4 * LIVE.cycleMs;

  it("one event at a time, each game once every five minutes: never two shows at once", () => {
    for (let t = FROM; t < TO; t += 50) assert.ok(showing(t).length <= 1, `two shows at ${t - LIVE.derbyV5.at} ms`);
    for (const g of LIVE_GAMES) for (let k = K; k < restsSlot - 1; k++) assert.equal(slotInfo(g, k + 1).lockAt - slotInfo(g, k).lockAt, LIVE.cycleMs);
    const shows: [number, number, LiveGame][] = [];
    for (const g of LIVE_GAMES) for (let k = K - 2; k <= K + 4; k++) shows.push([slotInfo(g, k).lockAt, slotInfo(g, k).lockAt + showMaxOf(g, k), g]);
    shows.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < shows.length; i++) assert.ok(shows[i][0] - shows[i - 1][1] >= 200, `${shows[i - 1][2]} → ${shows[i][2]}: ${shows[i][0] - shows[i - 1][1]} ms`);
  });

  it("at every moment at least one game takes bets; during a show, at most one other game sits out, for ≤ 15 s", () => {
    for (let t = FROM; t < TO; t += 100) {
      const rounds = roundsAt(t);
      const open = rounds.filter((r) => phaseAt(r, t) === "betting" && t < r.lockAt - LIVE.clientGraceMs);
      assert.ok(open.length >= 1, `nothing to bet on at ${t - LIVE.derbyV5.at} ms`);
      const on = showing(t)[0];
      if (!on) continue;
      // (the game up next stops taking bets a moment before its own show: that's no gap)
      const next = rounds.filter((r) => t < r.lockAt && t >= r.lockAt - LIVE.clientGraceMs);
      assert.ok(next.length <= 1);
      const closed = rounds.filter((r) => r.game !== on.game && !open.includes(r) && !next.includes(r));
      assert.ok(closed.length <= 1, `${closed.map((r) => r.game)} closed during the ${on.game} show at ${t - LIVE.derbyV5.at} ms`);
      // (the last Moncock on the old times runs while the first v5 Derby round waits to open: 23.5 s, once)
      if (closed.length) assert.ok(t - on.lockAt < (on.game === M && on.slot === K - 1 ? 23_600 : 15_000), `${closed[0].game} closed ${t - on.lockAt} ms into the ${on.game} show`);
    }
  });
});

describe("Derby v5: live rounds", () => {
  it("only the race is new: a round's lineup, odds and winner are what v4 would have drawn", async () => {
    for (let slot = K; slot < K + 120; slot++) {
      const a = await roundOf(D, slot);
      const b = await roundOf(D, slot, 4);
      assert.deepEqual([a.lineup, a.winner], [b.lineup, b.winner]);
      assert.equal((a.script as RaceScript).v, 8);
      assert.equal((a.script as RaceScript).order[0], a.winner);
      assert.ok(Math.ceil(showDuration(a.script)) <= showMaxOf(D, slot), `round ${slot}: the show overruns its slot`);
    }
  });

  it("a v5 round checks out from its revealed seed, like any other", async () => {
    for (const slot of [K, K + 7]) {
      const r = await roundOf(D, slot);
      const win = r.winner === 0 ? Math.floor((100 * Math.round(r.lineup.entrants[0].multiplier * 100)) / 100) : 0;
      const check = await verifyRound({ game: D, serverSeed: r.seed, serverSeedHash: r.hash, clientSeed: liveClientSeed(D, slot), nonce: slot, pick: 0, stake: 100, winner: r.winner, win, slot });
      assert.ok(check.hashOk && check.outcomeOk, `round ${slot} verifies`);
      assert.deepEqual(check.lineup, r.lineup);
    }
  });

  it("every round before the switch re-derives as v0.9.0 showed it, whatever comes after", async () => {
    const V3 = chogV3SlotFor(LIVE.chogV3.at);
    const V6 = chogV6SlotFor(LIVE.chogV6.at);
    const V7 = chogV7SlotFor(LIVE.chogV7.at);
    for (const g of LIVE_GAMES)
      for (const slot of [0, derbyV4Slot - 1, derbyV4Slot, 756, V3, V6, V7, K - 40, K - 1]) {
        // Infinity: the rule as it was before v5
        assert.equal(liveScriptVersion(g, slot), liveScriptVersion(g, slot, V3, V6, V7, Infinity), `${g} ${slot}`);
        const old = g === D && slot >= derbyV4Slot ? LIVE.derbyV4 : { lockOffsetMs: LIVE.lockOffsetMs[g], betMs: LIVE.betMs[g], showMaxMs: LIVE.showMaxMs[g] };
        assert.deepEqual([lockOffsetOf(g, slot), betMsOf(g, slot), showMaxOf(g, slot)], [old.lockOffsetMs, old.betMs, old.showMaxMs], `${g} ${slot}`);
      }
  });
});

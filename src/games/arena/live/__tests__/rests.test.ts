import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { CHOG_V3, FIGHT_RESTS } from "../../config";
import { fightScript, fightScriptRested, fightScriptV7, fightScriptV7Rested, specialtiesOf, type FightScript, type FightScriptV3 } from "../../engine";
import { scriptFor, scriptVersionOf, verifyRound, winnerFor } from "../../fair";
import { FIGHT, fightFrame, fightPlan, showDuration, type FightPlan } from "../../ui/timeline";
import { fightCues } from "../../ui/conductor";
import { fightMood } from "../../ui/three/crowd/mood";
import { breakShot } from "../../ui/three/fight/director";
import {
  LIVE,
  LIVE_GAMES,
  betMsOf,
  cycleAt,
  cycleMsOf,
  cycleStart,
  derbyV5Slot,
  liveClientSeed,
  liveLineup,
  liveScriptVersion,
  lockOffsetOf,
  phaseAt,
  restsAtFrom,
  restsSlot,
  restsSlotFor,
  roundsAt,
  showMaxOf,
  slotAt,
  slotInfo,
  type LiveGame,
} from "../schedule";

/**
 * The longer rests (script versions 9, Chog, and 10, Moncock) and the six-minute cycle that makes
 * room for them, from LIVE.rests.at. The fights themselves, the Derby's race, the winners and the
 * odds don't change, and every round before the cutover keeps its times and its show.
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const D = "molandak-race" as const;
const M = "moncock-fight" as const;
const CH = "chog-fight" as const;
const K = restsSlotFor(LIVE.rests.at);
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

describe("the longer rests: the cutover", () => {
  it("starts on a five-minute cycle, and only `next dev` can move it", () => {
    assert.equal((LIVE.rests.at - LIVE.epoch) % LIVE.cycleMs, 0);
    if (process.env.NODE_ENV !== "development") assert.equal(restsSlot, K);
    assert.ok(K > derbyV5Slot);
    const dev = "2026-12-20T00:00:00Z";
    assert.equal(restsAtFrom({ NODE_ENV: "development", NEXT_PUBLIC_RESTS_AT: dev }), Date.parse(dev));
    for (const NODE_ENV of ["production", "test", undefined]) assert.equal(restsAtFrom({ NODE_ENV, NEXT_PUBLIC_RESTS_AT: dev }), LIVE.rests.at);
  });

  it("cycles are five minutes before it and six from it, without a gap", () => {
    assert.equal(cycleStart(K), LIVE.rests.at);
    assert.deepEqual([cycleMsOf(K - 1), cycleMsOf(K)], [300_000, 360_000]);
    for (let k = K - 50; k < K + 300; k++) {
      assert.equal(cycleStart(k + 1) - cycleStart(k), cycleMsOf(k));
      assert.equal(cycleAt(cycleStart(k)), k);
      assert.equal(cycleAt(cycleStart(k) - 1), k - 1);
    }
  });

  it("gives Chog version 9 and Moncock version 10; the Derby keeps its race", () => {
    for (const [g, before, after] of [[CH, 7, 9], [M, 3, 10], [D, 8, 8]] as const) {
      assert.equal(liveScriptVersion(g, K - 1), before);
      for (const k of [K, K + 1, K + 5_000]) assert.equal(liveScriptVersion(g, k), after);
    }
  });

  it("every round before it keeps its times and its version", () => {
    for (const g of LIVE_GAMES)
      for (const slot of [0, 700, 1_000, derbyV5Slot - 1, derbyV5Slot, K - 2, K - 1]) {
        assert.equal(liveScriptVersion(g, slot), liveScriptVersion(g, slot, undefined, undefined, undefined, undefined, Infinity), `${g} ${slot}`);
        assert.equal(slotInfo(g, slot).lockAt, LIVE.epoch + slot * LIVE.cycleMs + lockOffsetOf(g, slot));
        assert.equal(slotInfo(g, slot).openAt, slotInfo(g, slot).lockAt - betMsOf(g, slot));
      }
    for (const g of [D, M] as const) assert.deepEqual([lockOffsetOf(g, K - 1), betMsOf(g, K - 1), showMaxOf(g, K - 1)], [LIVE.derbyV5[g].lockOffsetMs, LIVE.derbyV5[g].betMs, LIVE.derbyV5[g].showMaxMs]);
    assert.deepEqual([lockOffsetOf(CH, K - 1), betMsOf(CH, K - 1), showMaxOf(CH, K - 1)], [LIVE.lockOffsetMs[CH], LIVE.betMs[CH], LIVE.showMaxMs[CH]]);
  });

  for (const g of LIVE_GAMES)
    it(`${g}: every moment across it belongs to exactly one round, in order, with the last result up at least 10 s`, () => {
      let prev = slotAt(g, slotInfo(g, K - 3).openAt);
      for (let t = slotInfo(g, K - 3).openAt; t < slotInfo(g, K + 3).closeAt; t += 50) {
        const s = slotAt(g, t);
        const i = slotInfo(g, s);
        assert.ok(i.openAt <= t && t < i.closeAt, `t=${t - LIVE.rests.at}: round ${s}`);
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

describe("the longer rests: the timetable", () => {
  const showing = (t: number) => roundsAt(t).filter((r) => phaseAt(r, t) === "showing");
  const FROM = LIVE.rests.at - 2 * LIVE.cycleMs;
  const TO = LIVE.rests.at + 4 * LIVE.rests.cycleMs;

  it("one event at a time, each game once a cycle, with a breather between two shows", () => {
    for (let t = FROM; t < TO; t += 50) assert.ok(showing(t).length <= 1, `two shows at ${t - LIVE.rests.at} ms`);
    for (const g of LIVE_GAMES) for (let k = K; k < K + 300; k++) assert.equal(slotInfo(g, k + 1).lockAt - slotInfo(g, k).lockAt, LIVE.rests.cycleMs);
    const shows: [number, number, string][] = [];
    for (const g of LIVE_GAMES) for (let k = K; k <= K + 4; k++) shows.push([slotInfo(g, k).lockAt, slotInfo(g, k).lockAt + showMaxOf(g, k), g]);
    shows.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < shows.length; i++) assert.ok(shows[i][0] - shows[i - 1][1] >= 9_000, `${shows[i - 1][2]} → ${shows[i][2]}: ${shows[i][0] - shows[i - 1][1]} ms`);
  });

  it("at every moment at least one game takes bets; during a show, at most one other game sits out, briefly", () => {
    let longest = 0;
    for (let t = FROM; t < TO; t += 100) {
      const rounds = roundsAt(t);
      const open = rounds.filter((r) => phaseAt(r, t) === "betting" && t < r.lockAt - LIVE.clientGraceMs);
      assert.ok(open.length >= 1, `nothing to bet on at ${t - LIVE.rests.at} ms`);
      const on = showing(t)[0];
      if (!on) continue;
      const next = rounds.filter((r) => t < r.lockAt && t >= r.lockAt - LIVE.clientGraceMs);
      const closed = rounds.filter((r) => r.game !== on.game && !open.includes(r) && !next.includes(r));
      assert.ok(closed.length <= 1, `${closed.map((r) => r.game)} closed during the ${on.game} show at ${t - LIVE.rests.at} ms`);
      if (closed.length) longest = Math.max(longest, t - on.lockAt);
    }
    assert.ok(longest < 15_000, `a game closed ${longest} ms into another's show`);
  });
});

describe("the longer rests: the fights", () => {
  const N = 3_000;
  const chog = Array.from({ length: N }, (_, i) => {
    const b = bytes(`rests-chog:${i}`);
    const spec = specialtiesOf(liveLineup(CH, i, hex(`rests-lineup:${i}`)));
    return { old: fightScriptV7(b, i % 2, spec), now: fightScriptV7Rested(b, i % 2, spec), winner: i % 2 };
  });
  const moncock = Array.from({ length: N }, (_, i) => {
    const b = bytes(`rests-moncock:${i}`);
    return { old: fightScript(b, i % 2), now: fightScriptRested(b, i % 2), winner: i % 2 };
  });

  it("only the rests are new: every blow, round and ending is what it would have been", () => {
    const strip = (s: FightScript | FightScriptV3) => ({ ...s, v: 0, breaks: 0 });
    for (const { old, now } of [...chog, ...moncock]) assert.deepEqual(strip(now), strip(old));
    assert.ok(chog.every((c) => c.now.v === 9) && moncock.every((c) => c.now.v === 10));
  });

  it("rests run 10 to 15 seconds, one after each round but the last, and use the whole range", () => {
    for (const [set, [lo, hi]] of [[chog, FIGHT_RESTS.chogMs], [moncock, FIGHT_RESTS.moncockMs]] as const) {
      const all = set.flatMap(({ now }) => {
        assert.equal(now.breaks!.length, now.rounds.length - 1);
        return now.breaks!;
      });
      assert.ok(Math.min(...all) >= lo && Math.max(...all) <= hi, `${Math.min(...all)}–${Math.max(...all)}`);
      assert.ok(Math.min(...all) < lo + (hi - lo) * 0.05 && Math.max(...all) > hi - (hi - lo) * 0.05);
      assert.ok(lo >= 10_000 && hi <= 15_000 && lo > CHOG_V3.breakMs[1]);
    }
  });

  it("no show runs past the time the schedule gives it", () => {
    let c = 0;
    let m = 0;
    for (const { now } of chog) c = Math.max(c, showDuration(now));
    for (const { now } of moncock) m = Math.max(m, showDuration(now));
    assert.ok(c <= LIVE.rests[CH].showMaxMs && m <= LIVE.rests[M].showMaxMs, `${c} ${m}`);
  });

  it("a rest looks back at its own round's best moment, before the next round's card", () => {
    let with_ = 0;
    let rests = 0;
    for (const { now } of [...chog, ...moncock]) {
      const p: FightPlan = fightPlan(now);
      p.rests.forEach((r, i) => {
        rests++;
        if (!r) return;
        with_++;
        assert.ok(r.at >= p.roundStart[i] && r.at <= p.roundEnd[i], "from the round just fought");
        assert.ok(r.from > p.roundEnd[i] && r.to <= p.roundStart[i + 1] - FIGHT.cardMs, "inside the rest, before the card");
        assert.ok(p.events.some((e) => e.round === i && e.i === r.i && "hit" in e && e.hit === r.at));
      });
    }
    assert.ok(with_ / rests > 0.97, `${with_} of ${rests} rests have one`);
  });

  it("the blow is heard again, and the room gasps, just as the slow motion reaches it", () => {
    for (const { now } of [...chog.slice(0, 200), ...moncock.slice(0, 200)]) {
      const p = fightPlan(now);
      const cues = fightCues(now, now.v === 10 ? M : CH, null);
      p.rests.forEach((r, i) => {
        const cue = cues.find((c) => c.name === `rest-replay-hit:${i + 1}`);
        assert.equal(!!cue, !!r);
        if (!r) return;
        assert.equal(cue!.at, r.hit);
        assert.ok(r.hit > r.from && r.hit < r.to);
        assert.ok(Math.abs(fightFrame(now, r.hit).replay!.ms - r.at) < 2, "the replay is at the contact");
        assert.ok(fightMood(p, r.hit + 60).energy > fightMood(p, r.hit - 60).energy + 0.15, "a gasp");
      });
      // a slow clap brings them back out, and no cue of a rest sounds outside it
      const end = p.roundStart[1];
      if (end) assert.ok(fightMood(p, end - 1_000).clap > fightMood(p, end - 4_000).clap + 0.3);
    }
    for (const { old } of [...chog.slice(0, 200), ...moncock.slice(0, 200)]) assert.ok(!fightCues(old, old.v === 2 ? M : CH, null).some((c) => c.name.startsWith("rest-")), "earlier rounds sound as they did");
  });

  it("the replay's frame shows that moment and leaves the rest's own clock, health and count alone; its camera never depends on the winner", () => {
    const sides = { 0: 0, 1: 0 };
    for (const { now, winner } of [...chog.slice(0, 300), ...moncock.slice(0, 300)]) {
      const p = fightPlan(now);
      p.rests.forEach((r, i) => {
        if (!r) return;
        for (const q of [0.02, 0.5, 0.98]) {
          const t = r.from + (r.to - r.from) * q;
          const f = fightFrame(now, t);
          const quiet = fightFrame(now, r.from - 50);
          assert.equal(f.phase, "break");
          assert.ok(f.replay && Math.abs(f.replay.t - q) < 0.01);
          assert.ok(f.replay.ms >= p.roundStart[i] && f.replay.ms <= p.roundEnd[i]);
          assert.deepEqual(f.hp, quiet.hp);
          assert.equal(f.round, i + 1);
          const shot = breakShot(f);
          assert.equal(shot.kind, "replay");
          assert.equal(shot.focus, 1 - r.by);
        }
        sides[r.by === winner ? 1 : 0]++;
        assert.equal(fightFrame(now, r.from - 20).replay, null);
        assert.equal(fightFrame(now, r.to + 20).replay, null);
      });
    }
    assert.ok(sides[0] > 100 && sides[1] > 100, "the best moment is often the loser's");
  });

  it("the camera goes corner, replay, other corner, card, each once, and the old short breaks keep their two shots", () => {
    const kinds = (script: FightScript | FightScriptV3, i: number) => {
      const p = fightPlan(script);
      const out: string[] = [];
      for (let t = p.roundEnd[i] + 20; t < p.roundStart[i + 1] - 20; t += 40) {
        const s = breakShot(fightFrame(script, t));
        const id = `${s.kind}${s.kind === "corner" ? s.focus : ""}`;
        assert.ok(s.since >= 0 && s.since < 16_000);
        if (out.at(-1) !== id) out.push(id);
      }
      return out;
    };
    for (const { old, now } of [...chog.slice(0, 120), ...moncock.slice(0, 120)]) {
      const p = fightPlan(now);
      const q = fightPlan(old);
      p.rests.forEach((r, i) => {
        const c = (i + 1) % 2 ? 0 : 1;
        assert.deepEqual(kinds(now, i), r ? [`corner${c}`, "replay", `corner${1 - c}`, "wide"] : [`corner${c}`, `corner${1 - c}`, "wide"]);
        assert.deepEqual(kinds(old, i), [`corner${c}`, "wide"]);
      });
      assert.ok(q.rests.every((r) => r === null));
    }
  });
});

describe("the longer rests: live rounds", () => {
  it("lineups, odds and winners are drawn as before, and the script is the version the round names", async () => {
    for (const g of [CH, M] as const)
      for (let slot = K; slot < K + 60; slot++) {
        const a = await roundOf(g, slot);
        const b = await roundOf(g, slot, liveScriptVersion(g, K - 1));
        assert.equal(a.winner, b.winner);
        assert.deepEqual(a.lineup, b.lineup);
        assert.equal(scriptVersionOf(a.script), g === CH ? 9 : 10);
      }
  });

  it("a round of the new versions can be checked by anyone", async () => {
    for (const g of [CH, M] as const)
      for (const slot of [K, K + 7]) {
        const r = await roundOf(g, slot);
        const win = r.winner === 0 ? Math.floor((100 * Math.round(r.lineup.entrants[0].multiplier * 100)) / 100) : 0;
        const check = await verifyRound({ game: g, serverSeed: r.seed, serverSeedHash: r.hash, clientSeed: liveClientSeed(g, slot), nonce: slot, pick: 0, stake: 100, winner: r.winner, win, slot });
        assert.ok(check.hashOk && check.outcomeOk, `${g} round ${slot} verifies`);
        assert.deepEqual(check.lineup, r.lineup);
      }
  });
});

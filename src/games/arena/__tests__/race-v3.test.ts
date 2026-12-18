import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { RACE_FORMAT, RACE_SHAPE_ODDS, raceScript, raceScriptV3, type RaceScript, type RaceShape } from "../engine";
import { LIVE, liveScriptVersion, slotAt } from "../live/schedule";
import { RACE, raceFrame, showDuration } from "../ui/timeline";

const N = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
const FIELD = 6;
/** deterministic stand-in for the secret HMAC bytes */
const bytesOf = (i: number) => new Uint8Array(createHash("sha256").update(`race-v3-test:${i}`).digest());
/** the leader after lap 1, the way the form guide's "lap 1" column ranks it */
const lap1Leader = (s: RaceScript) =>
  s.splits.map((sp, lane) => ({ lane, t: sp[RACE_FORMAT.splitsPerLap - 1] })).sort((a, b) => a.t - b.t || a.lane - b.lane)[0].lane;

const RUNS = 24_000;

describe("Derby v3 race shapes", () => {
  const races: { r: RaceScript; winner: number }[] = [];
  for (let i = 0; i < RUNS; i++) {
    const winner = i % FIELD;
    races.push({ r: raceScriptV3(bytesOf(i), winner, FIELD), winner });
  }

  it("keeps every race valid: splits rise, places finish in order, the winner is clear, the show fits its slot", () => {
    for (const { r, winner } of races) {
      assert.equal(r.v, 3);
      assert.equal(r.order[0], winner);
      for (const sp of r.splits) {
        assert.equal(sp.length, N);
        for (let k = 1; k < N; k++) assert.ok(sp[k] > sp[k - 1]);
      }
      const fin = r.order.map((l) => r.splits[l][N - 1]);
      for (let k = 1; k < fin.length; k++) assert.ok(fin[k] > fin[k - 1]);
      assert.ok(showDuration(r) <= LIVE.showMaxMs["molandak-race"], `show ${showDuration(r)}`);
      const at = raceFrame(r, RACE.introMs + fin[0] * RACE.runMs);
      const second = Math.max(...at.progress.filter((_, l) => l !== winner));
      assert.ok(1 - second >= 0.005, `clear at the line (${(1 - second).toFixed(4)})`);
      assert.deepEqual(raceFrame(r, showDuration(r)).finished, r.order);
    }
  });

  it("the lap-1 leader wins at least 1 race in 5 (for every lane), but far from always", () => {
    const won = Array(FIELD).fill(0);
    const ran = Array(FIELD).fill(0);
    for (const { r, winner } of races) {
      ran[winner]++;
      if (lap1Leader(r) === winner) won[winner]++;
    }
    const all = won.reduce((a, b) => a + b, 0) / RUNS;
    for (let l = 0; l < FIELD; l++) assert.ok(won[l] / ran[l] > 0.22, `lane ${l}: ${(won[l] / ran[l]).toFixed(3)}`);
    assert.ok(all > 0.22 && all < 0.4, `overall ${all.toFixed(3)}`);
    console.log(`    lap-1 leader wins ${(all * 100).toFixed(1)}% of races`);
  });

  it("draws each shape at its stated rate, the same whoever wins", () => {
    const count = new Map<string, number>();
    for (const { r, winner } of races) count.set(`${winner}:${r.shape}`, (count.get(`${winner}:${r.shape}`) ?? 0) + 1);
    const per = RUNS / FIELD;
    for (let w = 0; w < FIELD; w++)
      for (const [shape, odds] of Object.entries(RACE_SHAPE_ODDS) as [RaceShape, number][]) {
        const got = (count.get(`${w}:${shape}`) ?? 0) / per;
        assert.ok(Math.abs(got - odds / 100) < 0.03, `winner ${w} ${shape}: ${got.toFixed(3)} vs ${odds / 100}`);
      }
  });

  it("each shape is run the way it says", () => {
    const stats = new Map<RaceShape, { n: number; led1: number; changes: number }>();
    for (const { r, winner } of races.slice(0, 6000)) {
      const s = stats.get(r.shape!) ?? { n: 0, led1: 0, changes: 0 };
      s.n++;
      if (lap1Leader(r) === winner) s.led1++;
      let leader = -1;
      let ch = -1;
      const end = RACE.introMs + r.splits[winner][N - 1] * RACE.runMs;
      for (let ms = RACE.introMs + 1500; ms < end; ms += 250) {
        const p = raceFrame(r, ms).positions[0];
        if (p !== leader) {
          leader = p;
          ch++;
        }
      }
      s.changes += ch;
      stats.set(r.shape!, s);
    }
    const rate = (k: RaceShape) => stats.get(k)!.led1 / stats.get(k)!.n;
    assert.ok(rate("wire") > 0.9, `wire ${rate("wire")}`);
    assert.ok(rate("closer") < 0.05, `closer ${rate("closer")}`);
    assert.ok(rate("stalk") < 0.2, `stalk ${rate("stalk")}`);
    assert.ok(rate("duel") > 0.25 && rate("duel") < 0.75, `duel ${rate("duel")}`);
    console.log(
      "    " +
        [...stats].map(([k, s]) => `${k}: lap-1 leader wins ${((s.led1 / s.n) * 100).toFixed(0)}%, ${(s.changes / s.n).toFixed(1)} lead changes`).join(" · "),
    );
  });

  it("the v2 generator is untouched, and rounds before the cutover keep it", () => {
    // v2 output pinned: these 300 races hash to what the generator gave before v3 existed
    const h = createHash("sha256");
    for (let i = 0; i < 300; i++) h.update(JSON.stringify(raceScript(bytesOf(i), i % 6, FIELD)));
    assert.equal(h.digest("hex"), "548c8aa075a2cdd717cb1931345c8e1cc520e3a7a025051659d5de30a90dbe09");
    assert.equal(raceScript(bytesOf(7), 2, FIELD).shape, undefined);
    const cut = slotAt("molandak-race", LIVE.raceV3At);
    assert.equal(liveScriptVersion("molandak-race", cut - 5), 2);
    assert.equal(liveScriptVersion("chog-fight", cut - 5), 3);
    assert.equal(liveScriptVersion("molandak-race", cut + 5), 3);
    // v3 is a pure function of its bytes
    assert.deepEqual(raceScriptV3(bytesOf(9), 1, FIELD), raceScriptV3(bytesOf(9), 1, FIELD));
  });
});

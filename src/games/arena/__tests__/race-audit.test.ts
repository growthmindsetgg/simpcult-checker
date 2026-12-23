/**
 * Independent fairness audit of the Derby v3 race change (raceScriptV3 / LIVE.raceV3At).
 *
 * Everything runs through the real live pipeline: a fixed test secret → the round seed (the same
 * HMAC as live/server.ts) → sha256 → lineupFor → winnerFor → scriptFor(…, liveScriptVersion) →
 * summarize → formGuide, and the live core (live/core.ts) on an in-memory store with a clock.
 *
 * The pinned digests below were computed from the code as it was before v3 (commit 0e7c8bf), so
 * "unchanged" means byte-identical to what was shown and paid before the change.
 */
import assert from "node:assert/strict";
import { createHash, createHmac, webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import { lineupFor, raceScript, raceScriptV3, settle, RACE_FORMAT, type Lineup, type RaceScript, type RaceShape, type Script } from "../engine";
import { scriptFor, scriptVersionOf, sha256Hex, winnerFor } from "../fair";
import { liveArena, LiveBetError, type LiveKV } from "../live/core";
import { FORM_WINDOW, formGuide, summarize, type PastRound } from "../live/form";
import { LIVE, LIVE_GAMES, derbyV4Slot, liveClientSeed, liveScriptVersion, showMaxOf, slotInfo, type LiveGame } from "../live/schedule";
import { RACE, raceFrame, showDuration } from "../ui/timeline";
import { storyOf } from "../ui/three/molandak/story";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

const SECRET = "race-audit-fixed-test-secret";
const DERBY: LiveGame = "molandak-race";
const N = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
/** live/server.ts's seed(): HMAC-SHA256(secret, "<tag>:<game>:<slot>") as hex */
const seedOf = (game: LiveGame, slot: number, secret = SECRET) => createHmac("sha256", secret).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");

type Round = { slot: number; seed: string; hash: string; lineup: Lineup; winner: number; script: Script; past: PastRound };
async function roundOf(game: LiveGame, slot: number, version = liveScriptVersion(game, slot)): Promise<Round> {
  const seed = seedOf(game, slot);
  const hash = await sha256Hex(seed);
  const lineup = lineupFor(game, hash);
  const cs = liveClientSeed(game, slot);
  const winner = await winnerFor(game, lineup, seed, cs, slot);
  const script = (await scriptFor(game, lineup, winner, seed, cs, slot, version)) as Script;
  return { slot, seed, hash, lineup, winner, script, past: summarize(game, slot, slotInfo(game, slot).lockAt, lineup, winner, script) };
}

/**
 * A past round's facts as summarize() wrote them at commit 0e7c8bf. The richer form guide added two
 * keys that only refine those facts (`fight.rounds`: each round's share of `dmg` and `downs`;
 * `photo`: a v4 race's photo finish, straight from its script); they are stripped here, and only
 * here, so the pinned digest still proves no past fact changed. "rich keys only add information"
 * below checks that they agree with the facts they refine.
 */
function pastFacts(p: PastRound): PastRound {
  const { photo, ...rest } = p;
  void photo;
  if (!rest.fight) return rest;
  const { rounds, ...fight } = rest.fight;
  void rounds;
  return { ...rest, fight };
}

/** the first Derby round to lock at or after LIVE.raceV3At */
const CUT = (() => {
  let k = 0;
  while (slotInfo(DERBY, k).lockAt < LIVE.raceV3At) k++;
  return k;
})();

/* a long run of real v3 Derby rounds (a fixed far range, so moving LIVE.raceV3At can't shift the sample) */
const RUN = 4200;
const FAR = 100_000;
const derby: Promise<Round[]> = (async () => {
  const out: Round[] = [];
  for (let k = FAR; k < FAR + RUN; k++) out.push(await roundOf(DERBY, k, 3));
  return out;
})();
const race = (r: Round) => r.script as RaceScript;

describe("Derby v3 audit: what must not change", () => {
  it("claim 1/4: lineups, odds, winners, payouts and seeds are byte-identical to the code before v3", async () => {
    // pinned from commit 0e7c8bf: 300 live rounds per game (both sides of the cutover). The house
    // crowd's bets (botBets) were part of this digest until Derby v4 renamed and resized the crowd
    // (cosmetic: it never moves points); they're re-pinned without it, from the same commit.
    const OLD: Record<LiveGame, string> = {
      "chog-fight": "01226dd7c1e6b98cbe7eca30f75e6dea0707da3f833061988fd1f1bff84300be",
      "molandak-race": "697fa9c4e8458665d154204707f544f814009f1169ae97fa5d5f5bf8b7994298",
      "moncock-fight": "6fbe6f4cfd86b020734197f23b28b4e64254abc7abdd488e245ef730ffa12a5f",
    };
    assert.equal(LIVE.tag, "simp-arena-live:v2", "the round seed's domain tag");
    for (const game of LIVE_GAMES) {
      const h = createHash("sha256");
      for (let slot = 0; slot < 300; slot++) {
        const seed = seedOf(game, slot);
        const hash = await sha256Hex(seed);
        const lineup = lineupFor(game, hash);
        const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, slot), slot);
        // priced by the round's lock time, as settlement paid it (engine.winOf)
        const pays = lineup.entrants.map((_, p) => settle(lineup, p, 100, winner, slotInfo(game, slot).lockAt));
        h.update(JSON.stringify({ hash, lineup, winner, pays }));
      }
      assert.equal(h.digest("hex"), OLD[game], `${game}: outcomes changed`);
    }
    // the schedule (bet windows, locks, show caps, grace) is the one before v3
    const sched = createHash("sha256")
      .update(JSON.stringify({ cycle: LIVE.cycleMs, bet: LIVE.betMs, lock: LIVE.lockOffsetMs, epoch: LIVE.epoch, grace: [LIVE.serverGraceMs, LIVE.clientGraceMs], max: LIVE.showMaxMs }))
      .digest("hex");
    assert.equal(sched, "13e5e02d42a1c56c9c03f01a3d7dba207e1bb906715e0d4d37344180154e5212");
  });

  it("claim 4: every fight, and every Derby round before the cutover, re-derives the exact show it had (script, showMs, form row)", async () => {
    // pinned from commit 0e7c8bf: fights 0..299, Derby 0..199 (all shown before any cutover can
    // fall: production was at round ~200 when v3 landed), through the selector core.ts uses
    const OLD: Record<LiveGame, string> = {
      "chog-fight": "1ef4eb6226f6214dbeeb8744be76f3bc77bb8188710147ab4fe6b42a88ff566a",
      "molandak-race": "8815d7e3b0c19be463cafd5eb7f204fbe90e6d13c68a745875b6704f7753a668",
      "moncock-fight": "6ae010608620894fd04268c705396ba49194c81bf610383aad19ccf757d73df8",
    };
    assert.ok(slotInfo(DERBY, 199).lockAt < LIVE.raceV3At, "the cutover must not reach rounds already shown as v2");
    assert.equal(liveScriptVersion(DERBY, CUT - 1), 2);
    assert.equal(liveScriptVersion(DERBY, CUT), 3);
    assert.ok(slotInfo(DERBY, CUT - 1).lockAt < LIVE.raceV3At && slotInfo(DERBY, CUT).lockAt >= LIVE.raceV3At);
    console.log(`    first v3 Derby round: ${CUT}, locking ${new Date(slotInfo(DERBY, CUT).lockAt).toISOString()}`);
    for (const game of LIVE_GAMES) {
      const h = createHash("sha256");
      const last = game === DERBY ? 200 : 300;
      for (let slot = 0; slot < last; slot++) {
        const r = await roundOf(game, slot);
        h.update(JSON.stringify({ script: r.script, showMs: Math.ceil(showDuration(r.script)), summary: pastFacts(r.past) }));
      }
      assert.equal(h.digest("hex"), OLD[game], `${game}: a past show changed`);
    }
  });

  it("rich keys only add information: a past round's per-round fight facts and photo flag agree with the facts they refine", async () => {
    for (const game of LIVE_GAMES) {
      for (let slot = 0; slot < 120; slot++) {
        const r = await roundOf(game, slot);
        const p = r.past;
        if (p.fight) {
          const rounds = p.fight.rounds!;
          assert.ok(r.script.kind === "fight" && rounds.length === r.script.rounds.length, `${game} ${slot}: one entry per round`);
          for (const side of [0, 1]) {
            assert.equal(rounds.reduce((a, x) => a + x.dmg[side], 0), p.fight.dmg[side], `${game} ${slot}: rounds' damage sums to the fight's`);
            assert.equal(rounds.reduce((a, x) => a + x.downs[side], 0), p.fight.downs[side], `${game} ${slot}: rounds' knockdowns sum to the fight's`);
          }
        } else {
          assert.equal(p.photo === true, r.script.kind === "race" && r.script.photo === true, `${game} ${slot}: photo is the script's`);
        }
      }
    }
    // v4 races carry their photo flag through (about one in six is a photo)
    let photos = 0;
    for (let slot = derbyV4Slot; slot < derbyV4Slot + 60; slot++) {
      const v4 = await roundOf(DERBY, slot, 4);
      assert.equal(v4.past.photo === true, (v4.script as RaceScript).photo === true, `v4 ${slot}: photo is the script's`);
      if (v4.past.photo) photos++;
    }
    assert.ok(photos > 0, "some v4 races are photos");
  });

  it("claim 4: the live core serves v2 up to the cutover and v3 from it, with the same winner and show length as the pure derivation", async () => {
    const arena = liveArena({ kv: memKV(() => 0), points: fakePoints(), seed: async (g, s) => seedOf(g, s), boostSeed: async (g, s) => seedOf(g, s, "boost-test-secret"), now: () => slotInfo(DERBY, CUT + 2).closeAt, log: () => {} });
    for (const slot of [CUT - 2, CUT - 1, CUT, CUT + 1]) {
      const a = await arena.round(DERBY, slot);
      const b = await roundOf(DERBY, slot);
      assert.deepEqual(a.script, b.script);
      assert.equal(a.winner, b.winner);
      assert.equal(scriptVersionOf(a.script), slot < CUT ? 2 : 3);
      assert.equal(a.showMs, Math.ceil(showDuration(b.script)));
    }
    for (const game of ["chog-fight", "moncock-fight"] as const) {
      const a = await arena.round(game, CUT + 1);
      assert.equal(scriptVersionOf(a.script), 2, `${game}: a "v3" fight is the v2 fight`);
    }
  });

  it("v2 and v3 share order and finish times on the same bytes: a version mix-up can't move a payout or the settle time", () => {
    for (let i = 0; i < 3000; i++) {
      const b = new Uint8Array(createHash("sha256").update(`audit-bytes:${i}`).digest());
      const w = i % 6;
      const v2 = raceScript(b, w, 6);
      const v3 = raceScriptV3(b, w, 6);
      assert.deepEqual(v3.order, v2.order);
      assert.deepEqual(
        v3.splits.map((s) => s[N - 1]),
        v2.splits.map((s) => s[N - 1]),
      );
      assert.equal(showDuration(v3), showDuration(v2));
    }
  });

  it("claim 3: the shape is a function of the script bytes alone: the same bytes give the same shape whoever wins", () => {
    for (let i = 0; i < 3000; i++) {
      const b = new Uint8Array(createHash("sha256").update(`audit-shape:${i}`).digest());
      const shapes = new Set([0, 1, 2, 3, 4, 5].map((w) => raceScriptV3(b, w, 6).shape));
      assert.equal(shapes.size, 1, `bytes ${i}: ${[...shapes]}`);
    }
  });
});

describe("Derby v3 audit: every race is valid and plays right", () => {
  it("claim 5: the 40 s show cap holds by bound, not only by sampling", async () => {
    // finish = 1, second ∈ 1 + [0.011, 0.020), each next gap ∈ [0.006, 0.022): the worst field of 6
    const worst = 1 + 0.02 + 4 * 0.022;
    const bound = RACE.introMs + worst * RACE.runMs + RACE.outroMs;
    assert.ok(bound <= LIVE.showMaxMs[DERBY], `bound ${bound}`);
    // and the real races keep to those gaps
    for (const r of (await derby).map(race)) {
      const fin = r.order.map((l) => r.splits[l][N - 1]);
      assert.equal(fin[0], 1);
      assert.ok(fin[1] - 1 >= 0.011 - 1e-4 && fin[1] - 1 <= 0.02 + 1e-4, `second ${fin[1]}`);
      for (let p = 2; p < fin.length; p++) assert.ok(fin[p] - fin[p - 1] >= 0.006 - 2e-4 && fin[p] - fin[p - 1] <= 0.022 + 2e-4);
      assert.ok(showDuration(r) <= bound + 1);
    }
  });

  it("claim 5: real v3 races rise strictly, finish in `order`, and the client's frame, commentary and finish cue agree", async () => {
    const rounds = await derby;
    let photos = 0;
    let minMargin = Infinity;
    const perShape = new Map<RaceShape, { n: number; minMargin: number }>();
    rounds.forEach((rd, i) => {
      const r = race(rd);
      assert.equal(r.v, 3);
      assert.equal(r.order[0], rd.winner);
      assert.deepEqual([...r.order].sort(), [0, 1, 2, 3, 4, 5]);
      for (const sp of r.splits) for (let k = 1; k < N; k++) assert.ok(sp[k] > sp[k - 1], "splits rise");
      for (let p = 1; p < r.order.length; p++) assert.ok(r.splits[r.order[p]][N - 1] > r.splits[r.order[p - 1]][N - 1]);
      // the finish cue (conductor.raceCues) fires when the winner's last split is reached; the winner is first there
      const winAt = RACE.introMs + r.splits[r.order[0]][N - 1] * RACE.runMs;
      const f = raceFrame(r, winAt);
      assert.deepEqual(f.finished, [rd.winner]);
      assert.equal(f.positions[0], rd.winner);
      assert.deepEqual(raceFrame(r, showDuration(r)).finished, r.order);
      if (i % 12 === 0) {
        // the commentary: one finish line, for the winner, never a dead heat; shots tile the clock
        const st = storyOf(r, rd.winner);
        const fins = st.events.filter((e) => e.kind === "finish");
        assert.equal(fins.length, 1);
        assert.equal(fins[0].kind === "finish" && fins[0].lane, rd.winner);
        for (let k = 1; k < st.events.length; k++) assert.ok(st.events[k].ms >= st.events[k - 1].ms);
        for (let k = 1; k < st.shots.length; k++) assert.equal(st.shots[k].from, st.shots[k - 1].to, "shots are contiguous");
        assert.ok(st.margin > 0, "the winner is clear");
        if (st.margin < 0.45) photos++;
        minMargin = Math.min(minMargin, st.margin);
        const s = perShape.get(r.shape!) ?? { n: 0, minMargin: Infinity };
        s.n++;
        s.minMargin = Math.min(s.minMargin, st.margin);
        perShape.set(r.shape!, s);
      }
    });
    assert.ok(minMargin >= 0.7, `closest finish ${minMargin.toFixed(2)} lengths`);
    console.log(`    commentary on ${[...perShape.values()].reduce((a, s) => a + s.n, 0)} races: ${photos} photo finishes; closest by shape ` + [...perShape].map(([k, s]) => `${k} ${s.minMargin.toFixed(2)}L`).join(", "));
  });
});

describe("Derby v3 audit: is it random and ungameable", () => {
  it("claim 6: the lap-1 leader (the form guide's own `early` rank) wins ≥ 1 in 5 for every lane, with real odds and winners", async () => {
    const rounds = await derby;
    const led = Array(6).fill(0);
    const won = Array(6).fill(0);
    const byRank = Array.from({ length: 6 }, () => ({ led: 0, won: 0 }));
    for (const rd of rounds) {
      const early = rd.past.early!;
      const leader = early.indexOf(1);
      led[leader]++;
      if (leader === rd.winner) won[leader]++;
      // the leader's odds rank (0 = favourite)
      const rank = [...rd.lineup.entrants.keys()].sort((a, b) => rd.lineup.entrants[b].weight - rd.lineup.entrants[a].weight).indexOf(leader);
      byRank[rank].led++;
      if (leader === rd.winner) byRank[rank].won++;
    }
    const all = won.reduce((a, b) => a + b, 0) / rounds.length;
    for (let l = 0; l < 6; l++) assert.ok(won[l] / led[l] >= 0.2, `lane ${l}: ${won[l]}/${led[l]}`);
    assert.ok(all >= 0.2 && all <= 0.45, `overall ${all}`);
    console.log(
      `    lap-1 leader wins ${(all * 100).toFixed(1)}% · by lane ${led.map((n, l) => `${((won[l] / n) * 100).toFixed(0)}%`).join(" ")} · by the leader's odds rank (fav→outsider) ${byRank
        .map((x) => `${((x.won / Math.max(1, x.led)) * 100).toFixed(0)}%`)
        .join(" ")}`,
    );
  });

  it("claim 2/3: the shape is independent of everything public before the lock (lineup, odds, lanes) and of who wins", async () => {
    const rounds = await derby;
    const shapes: RaceShape[] = ["wire", "stalk", "closer", "duel"];
    // contingency tables: shape × (the winner's odds rank), shape × (the winner's lane), shape × (the favourite's lane)
    const chi = (key: (r: Round) => number, cols: number) => {
      const t = shapes.map(() => Array(cols).fill(0));
      for (const r of rounds) t[shapes.indexOf(race(r).shape!)][key(r)]++;
      const rowSum = t.map((row) => row.reduce((a, b) => a + b, 0));
      const colSum = Array.from({ length: cols }, (_, c) => t.reduce((a, row) => a + row[c], 0));
      let x2 = 0;
      for (let i = 0; i < shapes.length; i++)
        for (let c = 0; c < cols; c++) {
          const e = (rowSum[i] * colSum[c]) / rounds.length;
          if (e > 0) x2 += (t[i][c] - e) ** 2 / e;
        }
      return x2;
    };
    const rankOf = (r: Round, i: number) => [...r.lineup.entrants.keys()].sort((a, b) => r.lineup.entrants[b].weight - r.lineup.entrants[a].weight).indexOf(i);
    const fav = (r: Round) => [...r.lineup.entrants.keys()].sort((a, b) => r.lineup.entrants[b].weight - r.lineup.entrants[a].weight)[0];
    // df = 3 × 5 = 15: p = 0.001 at 37.7
    const tests = { "winner's odds rank": chi((r) => rankOf(r, r.winner), 6), "winner's lane": chi((r) => r.winner, 6), "favourite's lane": chi(fav, 6), "hash byte": chi((r) => parseInt(r.hash.slice(0, 2), 16) % 6, 6) };
    for (const [k, x2] of Object.entries(tests)) assert.ok(x2 < 37.7, `shape vs ${k}: χ² ${x2.toFixed(1)}`);
    console.log("    shape independence χ² (df 15, p=.001 at 37.7): " + Object.entries(tests).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(" · "));
  });

  it("claim 3: past lap-1 positions in the form guide carry no edge beyond the odds (won − chance ≈ 0 in every bucket; no strategy beats the RTP)", async () => {
    const rounds = await derby;
    const rows = rounds.map((r) => r.past);
    type Bucket = { n: number; resid: number; v: number };
    const b = new Map<string, Bucket>();
    const add = (k: string, won: number, chance: number) => {
      const x = b.get(k) ?? { n: 0, resid: 0, v: 0 };
      x.n++;
      x.resid += won - chance;
      x.v += chance * (1 - chance);
      b.set(k, x);
    };
    // strategies: always back the runner the guide shows most "up front", or the one that led lap 1 last time
    const strat = { pace: { staked: 0, back: 0, v: 0 }, ledLast: { staked: 0, back: 0, v: 0 } };
    const backIt = (s: { staked: number; back: number; v: number }, rd: Round, i: number) => {
      const e = rd.lineup.entrants[i];
      const p = e.weight / rd.lineup.total;
      s.staked += 1;
      s.back += rd.winner === i ? e.multiplier : 0;
      s.v += e.multiplier ** 2 * p * (1 - p);
      return p * e.multiplier; // expected return
    };
    let expPace = 0;
    let expLed = 0;
    for (let j = FORM_WINDOW; j < rounds.length; j++) {
      const rd = rounds[j];
      const g = formGuide(DERBY, rd.slot, slotInfo(DERBY, rd.slot).lockAt, rd.lineup, rows.slice(j - FORM_WINDOW, j));
      let best = -1;
      let bestAvg = Infinity;
      let ledLast = -1;
      // the guide's lap-1 column ranked within this field (1 = most "up front"); the guide shows
      // "mid-pack" for nearly everyone, so its own words would make one bucket that sums to 0
      const avgs = g.entries.map((e) => e.race?.earlyAvg ?? null);
      const ranked = avgs.map((a, i) => ({ a, i })).filter((x): x is { a: number; i: number } => x.a !== null).sort((x, y) => x.a - y.a || x.i - y.i);
      g.entries.forEach((e, i) => {
        const won = rd.winner === i ? 1 : 0;
        // positive control: THIS race's lap-1 leader (known only after the lock) must show up hugely
        add(rd.past.early![i] === 1 ? "control: leads this race's lap 1" : "control: doesn't lead this race's lap 1", won, e.chance);
        const avg = avgs[i];
        if (avg !== null) {
          const pos = ranked.findIndex((x) => x.i === i);
          add(pos === 0 ? "pace rank: best in field" : pos === ranked.length - 1 ? "pace rank: worst in field" : "pace rank: middle", won, e.chance);
          if (avg < bestAvg) {
            bestAvg = avg;
            best = i;
          }
        }
        // its most recent start, as anyone who watched it saw it
        const lastRow = rows.slice(j - FORM_WINDOW, j).reverse().find((p) => p.ids.includes(e.id));
        if (lastRow) {
          const early = lastRow.early![lastRow.ids.indexOf(e.id)];
          add(early === 1 ? "led lap 1 last time" : "didn't lead lap 1 last time", won, e.chance);
          if (early === 1 && ledLast < 0) ledLast = i;
          add(lastRow.place[lastRow.ids.indexOf(e.id)] === 1 ? "won last time" : "lost last time", won, e.chance);
        }
        add(e.streak > 0 ? "on a winning run" : "not on a winning run", won, e.chance);
      });
      if (best >= 0) expPace += backIt(strat.pace, rd, best);
      if (ledLast >= 0) expLed += backIt(strat.ledLast, rd, ledLast);
    }
    const zOf = (k: string) => b.get(k)!.resid / Math.sqrt(b.get(k)!.v);
    assert.ok(zOf("control: leads this race's lap 1") > 10, `the method sees a real signal (z ${zOf("control: leads this race's lap 1").toFixed(1)})`);
    for (const [k, x] of b) {
      if (k.startsWith("control:")) continue;
      assert.ok(x.n >= 200, `${k}: only ${x.n} starts`);
      const z = x.resid / Math.sqrt(x.v);
      assert.ok(Math.abs(z) < 4, `${k}: won − chance = ${(x.resid / x.n).toFixed(4)} per start (z ${z.toFixed(2)}, n ${x.n})`);
    }
    for (const [k, s] of Object.entries(strat)) {
      const exp = k === "pace" ? expPace : expLed;
      const z = (s.back - exp) / Math.sqrt(s.v);
      assert.ok(Math.abs(z) < 4, `${k}: returned ${(s.back / s.staked).toFixed(3)} vs fair ${(exp / s.staked).toFixed(3)} (z ${z.toFixed(2)})`);
    }
    console.log(
      "    won − chance per start: " +
        [...b].map(([k, x]) => `${k} ${(x.resid / x.n >= 0 ? "+" : "") + (x.resid / x.n).toFixed(4)} (z ${(x.resid / Math.sqrt(x.v)).toFixed(1)}, n ${x.n})`).join(" · ") +
        ` · back the best pace: ${(strat.pace.back / strat.pace.staked).toFixed(3)} (fair ${(expPace / strat.pace.staked).toFixed(3)}, z ${((strat.pace.back - expPace) / Math.sqrt(strat.pace.v)).toFixed(1)}) · back last lap-1 leader: ${(strat.ledLast.back / strat.ledLast.staked).toFixed(3)} (fair ${(expLed / strat.ledLast.staked).toFixed(3)}, z ${((strat.ledLast.back - expLed) / Math.sqrt(strat.ledLast.v)).toFixed(1)})`,
    );
  });
});

/* ── the live core: what goes out before the lock ─────────────────────────────────────────── */

function memKV(now: () => number): LiveKV {
  const m = new Map<string, { v: unknown; exp: number }>();
  const live = (k: string) => {
    const e = m.get(k);
    if (!e) return null;
    if (e.exp && e.exp < now()) return (m.delete(k), null);
    return e;
  };
  const hash = (k: string, create: boolean) => {
    const e = live(k);
    if (e) return e.v as Map<string, unknown>;
    if (!create) return null;
    const h = new Map<string, unknown>();
    m.set(k, { v: h, exp: 0 });
    return h;
  };
  const c = <T,>(v: T): T => (v === undefined || v === null ? v : structuredClone(v));
  return {
    async get(k) { return c((live(k)?.v ?? null) as never); },
    async set(k, v, ttl) { m.set(k, { v: c(v), exp: ttl ? now() + ttl * 1000 : 0 }); },
    async del(k) { m.delete(k); },
    async setnx(k, v, ttl) { if (live(k)) return false; m.set(k, { v: c(v), exp: ttl ? now() + ttl * 1000 : 0 }); return true; },
    async hsetnx(k, f, v) { const h = hash(k, true)!; if (h.has(f)) return false; h.set(f, c(v)); return true; },
    async hset(k, f, v) { hash(k, true)!.set(f, c(v)); },
    async hget(k, f) { const v = hash(k, false)?.get(f); return v === undefined ? null : (c(v) as never); },
    async hgetall(k) { const h = hash(k, false); return h && h.size ? (Object.fromEntries([...h].map(([f, v]) => [f, c(v)])) as never) : null; },
    async hdel(k, f) { hash(k, false)?.delete(f); },
    async expire(k, ttl) { const e = live(k); if (e) e.exp = now() + ttl * 1000; },
    async delIf(k, v) { if (live(k)?.v !== v) return false; m.delete(k); return true; },
    async hwriteIf(lock, token, k, f, v, opts) {
      if (live(lock)?.v !== token) return "lost";
      if (v === null) return (hash(k, false)?.delete(f), "ok");
      const h = hash(k, true)!;
      if (opts?.nx && h.has(f)) return "exists";
      h.set(f, c(v));
      return "ok";
    },
  };
}

class Insufficient extends Error {}
/**
 * The Points ledger's contract (src/lib/points/ledger.ts + store.ts apply): idempotent per
 * (direction, address, refId), the duplicate check BEFORE the balance check, and a duplicate
 * returns the original entry (with its `ts`).
 */
function fakePoints(start = 10_000, now: () => number = () => 0) {
  const bal = new Map<string, number>();
  const refs = new Map<string, { ts: number }>();
  /** wallet → debit calls left whose answer is lost; "landed": it went through anyway */
  const timeouts = new Map<string, { n: number; landed: boolean }>();
  const apply = (dir: "d" | "c", a: string, delta: number, ref: string) => {
    const id = `${dir}:${a}:${ref}`;
    const b = bal.get(a) ?? start;
    const prev = refs.get(id);
    if (prev) return { balance: b, entry: prev, duplicate: true };
    if (b + delta < 0) throw new Insufficient();
    const entry = { ts: now() };
    refs.set(id, entry);
    bal.set(a, b + delta);
    return { balance: b + delta, entry, duplicate: false };
  };
  return {
    bal,
    timeouts,
    async debit(a: string, amount: number, _r: string, ref: string) {
      const t = timeouts.get(a);
      if (t && t.n > 0) {
        t.n--;
        if (t.landed) {
          try {
            apply("d", a, -amount, ref);
          } catch {}
        }
        throw new Error("timeout");
      }
      return apply("d", a, -amount, ref);
    },
    async credit(a: string, amount: number, _r: string, ref: string) {
      return apply("c", a, amount, ref);
    },
    async getBalance(a: string) {
      return bal.get(a) ?? start;
    },
    isInsufficient: (e: unknown) => e instanceof Insufficient,
    async countRound() {},
  };
}

const WALLET = "0x00000000000000000000000000000000000a0d17";

describe("Derby v3 audit: nothing leaks before the lock", () => {
  it("claim 2: publicState, mine and the form guide carry no seed, script, shape or showMs for the open round; it all appears at the lock", async () => {
    const slot = CUT + 60;
    const info = slotInfo(DERBY, slot);
    let clock = info.openAt + 5_000;
    const arena = liveArena({ kv: memKV(() => clock), points: fakePoints(), seed: async (g, s) => seedOf(g, s), boostSeed: async (g, s) => seedOf(g, s, "boost-test-secret"), now: () => clock, log: () => {} });
    const seed = seedOf(DERBY, slot);
    const secretBits = (o: unknown) => {
      const j = JSON.stringify(o);
      return { seed: j.includes(seed), splits: j.includes('"splits"'), shape: j.includes('"shape"'), showMs: j.includes('"showMs"'), script: j.includes('"script"') };
    };
    const none = { seed: false, splits: false, shape: false, showMs: false, script: false };
    for (const t of [info.openAt + 1, info.lockAt - LIVE.serverGraceMs - 1, info.lockAt - 1]) {
      clock = t;
      const p = await arena.publicState(DERBY);
      assert.equal(p.slot.slot, slot);
      assert.equal(p.reveal, null);
      assert.equal(p.results, null);
      assert.deepEqual(secretBits(p), none, `publicState at lock${t - info.lockAt}ms`);
      assert.deepEqual(secretBits(await arena.form(DERBY, slot)), none);
      await assert.rejects(async () => arena.form(DERBY, slot + 1), (e: unknown) => e instanceof LiveBetError && e.status === 400);
    }
    // a bet just inside the window, then the reveal at the lock
    clock = info.lockAt - LIVE.serverGraceMs - 1;
    const p0 = await arena.publicState(DERBY);
    await arena.placeBet(WALLET, { game: DERBY, slot, pick: 0, stake: 100, serverSeedHash: p0.serverSeedHash });
    assert.deepEqual(secretBits(await arena.mine(WALLET)), none, "mine before the lock");
    clock = info.lockAt - LIVE.serverGraceMs;
    await assert.rejects(arena.placeBet("0x00000000000000000000000000000000000b0d17", { game: DERBY, slot, pick: 0, stake: 100, serverSeedHash: p0.serverSeedHash }), (e: unknown) => e instanceof LiveBetError && e.body.code === "closed");
    clock = info.lockAt;
    const p1 = await arena.publicState(DERBY);
    assert.ok(p1.reveal && p1.reveal.serverSeed === seed);
    assert.equal(scriptVersionOf(p1.reveal.script), 3);
    assert.ok((p1.reveal.script as RaceScript).shape);
  });

  it("claim 7: the gap between the last accepted bet and the first reveal is serverGraceMs, so instance clock skew up to that is safe", async () => {
    const slot = CUT + 61;
    const info = slotInfo(DERBY, slot);
    const kv = memKV(() => info.lockAt);
    const points = fakePoints();
    const at = (skew: number, base: { t: number }) => liveArena({ kv, points, seed: async (g, s) => seedOf(g, s), boostSeed: async (g, s) => seedOf(g, s, "boost-test-secret"), now: () => base.t + skew, log: () => {} });
    const t = { t: info.lockAt - LIVE.serverGraceMs };
    // instance A runs fast by exactly the grace: it reveals at the same instant B (on time) refuses
    const A = at(LIVE.serverGraceMs, t);
    const B = at(0, t);
    assert.ok((await A.publicState(DERBY, { sweep: false })).reveal, "A reveals");
    const hash = (await B.publicState(DERBY, { sweep: false })).serverSeedHash;
    await assert.rejects(B.placeBet(WALLET, { game: DERBY, slot, pick: 1, stake: 100, serverSeedHash: hash }), (e: unknown) => e instanceof LiveBetError && e.body.code === "closed");
    // one millisecond earlier, B still takes the bet and A has not revealed
    t.t -= 1;
    assert.equal((await A.publicState(DERBY, { sweep: false })).reveal, null);
    await B.placeBet(WALLET, { game: DERBY, slot, pick: 1, stake: 100, serverSeedHash: hash });
    console.log(`    reveal-vs-bet margin: ${LIVE.serverGraceMs} ms of instance clock skew (server); the UI closes ${LIVE.clientGraceMs} ms early`);
  });

  it("claim 7: a bet left 'placing' is no free option: what the bettor does after the reveal can't change what it costs or pays", async () => {
    // a bet whose debit answer was lost (both tries: the bet and core's one retry). Either the debit
    // never landed, or it landed before the lock. After the reveal the bettor either sits tight or
    // spends everything elsewhere (a solo round, say) before settlement. Same bet, same result,
    // same net, whatever they did; and a debit that never landed before the lock never stands.
    const START = 300;
    const STAKE = 100;
    let n = 0;
    const net = async (slot: number, pick: number, landed: boolean, drain: boolean) => {
      const r = await roundOf(DERBY, slot);
      const info = slotInfo(DERBY, slot);
      let clock = info.lockAt - 5_000;
      const points = fakePoints(START, () => clock);
      const arena = liveArena({ kv: memKV(() => clock), points, seed: async (g, s) => seedOf(g, s), boostSeed: async (g, s) => seedOf(g, s, "boost-test-secret"), now: () => clock, log: () => {} });
      const w = `0x${(0xd0de0000 + n++).toString(16).padStart(40, "0")}`;
      points.timeouts.set(w, { n: 2, landed });
      await assert.rejects(arena.placeBet(w, { game: DERBY, slot, pick, stake: STAKE, serverSeedHash: r.hash }), (e: unknown) => e instanceof LiveBetError && e.body.code === "pending");
      clock = info.lockAt + 2_000; // the seed and the result are public now
      let spent = 0;
      if (drain) {
        spent = await points.getBalance(w);
        if (spent > 0) await points.debit(w, spent, "game:slot:bet", `elsewhere-${slot}`);
      }
      clock = info.lockAt + showMaxOf(DERBY, slot) + 1;
      assert.ok(await arena.settleSlot(DERBY, slot), "settled");
      const bet = (await arena.mine(w)).bets.find((b) => b.slot === slot)!;
      return { net: (await points.getBalance(w)) + spent - START, status: bet.status, r };
    };
    // v3 rounds through the live core (before the Derby's v4 cutover, so the core's lineup is roundOf's)
    const V3 = derbyV4Slot - 40;
    let lostSlot = V3;
    while ((await roundOf(DERBY, lostSlot)).winner === 0) lostSlot++;
    const wonSlot = V3 + 1;
    const wonPick = (await roundOf(DERBY, wonSlot)).winner;
    for (const [slot, pick] of [
      [lostSlot, 0],
      [wonSlot, wonPick],
    ]) {
      for (const landed of [false, true]) {
        const a = await net(slot, pick, landed, false);
        const b = await net(slot, pick, landed, true);
        const what = `${pick === a.r.winner ? "winning" : "losing"} bet, debit ${landed ? "landed before the lock" : "never landed"}`;
        assert.deepEqual(b, a, `${what}: the same whether or not the bettor spent their balance after the reveal`);
        const fair = landed ? settle(a.r.lineup, pick, STAKE, a.r.winner).win - STAKE : 0;
        assert.equal(a.net, fair, `${what}: net ${a.net}`);
        assert.equal(a.status, landed ? "settled" : "void");
      }
    }
  });
});

/** Arena self-test: lineups, winner sampling, scripts, verify. node src/games/arena/sim/run.mjs --test */
import { webcrypto } from "node:crypto";
import assert from "node:assert/strict";
import { ARENA_GAME_IDS, ARENA_GAMES, EXACT_PAYOUT_AT } from "../config";
import { FIGHT_FORMAT, RACE_FORMAT, fightScript, fightScriptV1, lineupFor, raceScript, raceScriptV1, settle, winOf, winnerFromDigest, type FightScript } from "../engine";
import { randomHex, scriptFor, scriptVersionOf, sha256Hex, verifyRound, winnerFor } from "../fair";
import { FIGHT, RACE, fightFrame, fightOf, fightPlan, raceFrame, showDuration, skipTo } from "../ui/timeline";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

let n = 0;
const ok = (name: string) => (n++, console.log(`  pass  ${name}`));

for (const game of ARENA_GAME_IDS) {
  const h = randomHex(32);
  const a = lineupFor(game, h);
  assert.deepEqual(lineupFor(game, h), a, "lineup is a pure function of the commitment");
  assert.equal(a.entrants.length, ARENA_GAMES[game].field);
  assert.equal(new Set(a.entrants.map((e) => e.id)).size, a.entrants.length, "no contestant twice");
  assert.equal(a.total, a.entrants.reduce((s, e) => s + e.weight, 0));
  for (const e of a.entrants) assert.ok(e.multiplier >= 1.05 && Number.isInteger(e.weight) && e.weight > 0);
  ok(`${game}: lineup deterministic, distinct, weights add up`);
}

// winner bands: enumerate x across one full cycle of the total, every index hit weight times
{
  const L = lineupFor("molandak-race", randomHex(32));
  const counts = new Array(L.entrants.length).fill(0);
  for (let x = 0; x < L.total; x++) {
    const b = new Uint8Array(32);
    new DataView(b.buffer).setUint32(0, x);
    counts[winnerFromDigest(b, L)!]++;
  }
  assert.deepEqual(counts, L.entrants.map((e) => e.weight));
  const rej = new Uint8Array(32).fill(0xff);
  assert.equal(winnerFromDigest(rej, L), null, "values above the limit are rejected");
  ok("winner bands are exactly the weights; rejection works");
}

{
  const L = lineupFor("chog-fight", randomHex(32));
  // floor(stake × multiplier), by the payout rule of the round's time (engine.winOf: exact integer maths from config.EXACT_PAYOUT_AT)
  assert.equal(settle(L, 0, 100, 0).win, winOf(100, L.entrants[0].multiplier));
  assert.equal(settle(L, 0, 100, 0, EXACT_PAYOUT_AT).win, (100 * Math.round(L.entrants[0].multiplier * 100) - ((100 * Math.round(L.entrants[0].multiplier * 100)) % 100)) / 100);
  assert.equal(settle(L, 0, 100, 0, EXACT_PAYOUT_AT - 1).win, Math.floor(100 * L.entrants[0].multiplier));
  assert.equal(settle(L, 1, 100, 0).win, 0);
  assert.throws(() => settle(L, 2, 100, 0));
  ok("settle pays stake × multiplier on a win, 0 on a loss, refuses bad picks");
}

const stories = new Map<string, number>();
let downs = 0;
let leadChanges = 0;
let minGap = 1;
for (let i = 0; i < 2000; i++) {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  const w = i % 2;
  const f = fightScript(b, w);
  assert.equal(f.v, 2);
  stories.set(f.story, (stories.get(f.story) ?? 0) + 1);
  assert.equal(f.rounds.length, FIGHT_FORMAT.rounds, "three rounds");
  for (const rd of f.rounds) {
    assert.ok(rd.ms >= FIGHT_FORMAT.roundMs, `a round runs at least ${FIGHT_FORMAT.roundMs} ms (${rd.ms})`);
    let t = 0;
    for (const e of rd.events) {
      assert.equal(e.at, t, "beats tile the round");
      assert.ok(Number.isInteger(e.d) && e.d >= 300, `beat length ${e.d}`);
      t += e.d;
    }
    assert.equal(t, rd.ms);
  }
  // HP: the loser reaches 0 only on the final blow (the KO, by the winner, in the last round); the winner never does
  const p = fightPlan(f);
  const last = p.events[p.events.length - 1];
  assert.ok(last.k === "strike" && last.ko && last.by === w && last.out === "hit" && last.round === FIGHT_FORMAT.rounds - 1, "the fight ends on the winner's KO in the last round");
  p.hpAfter.forEach((hp, k) => {
    assert.ok(hp[w] > 0, "the winner stays up");
    if (k < p.events.length - 1) assert.ok(hp[1 - w] > 0, "the loser lasts until the KO");
  });
  assert.deepEqual(p.hpAfter[p.events.length - 1], f.hp);
  assert.equal(f.hp[1 - w], 0);
  for (const e of p.events) if (e.k === "strike") assert.ok(e.out === "hit" ? e.dmg >= 1 : e.dmg === 0, "a hit takes HP, anything else takes none");
  const kos = p.events.filter((e) => e.k === "strike" && e.ko).length;
  assert.equal(kos, 1, "one KO");
  // a knockdown is always followed by the count, and the fighter gets up
  p.events.forEach((e, k) => {
    if (e.k === "strike" && e.down) {
      const n = p.events[k + 1];
      assert.ok(n.k === "down" && n.by === 1 - e.by, "a knockdown is followed by the count");
      downs++;
    }
  });
  // v1-compat blows add up to the same HP
  const dealt = [0, 0];
  for (const bl of f.blows) dealt[bl.by] += bl.power;
  assert.equal(100 - dealt[w], 0, "the winner dealt exactly the loser's 100 HP");
  assert.equal(100 - dealt[1 - w], f.hp[w]);
  // the clock: exact length, monotone stats, phases in order
  const total = showDuration(f);
  assert.equal(total, p.koStart + FIGHT.outroMs);
  const sk = skipTo(f);
  assert.ok(sk < p.koHit - 1000 && sk >= p.roundStart[2], "a skip still shows the KO");
  assert.equal(p.koStart, FIGHT.introMs + f.rounds.reduce((a, r) => a + r.ms, 0) + (FIGHT.rounds - 1) * FIGHT.breakMs);
  if (i < 60) {
    let prev = fightFrame(f, 0);
    const order = { intro: 0, fight: 1, break: 1, ko: 2, outro: 2 } as const;
    for (let ms = 0; ms <= total + 500; ms += 97) {
      const fr = fightFrame(f, ms);
      assert.ok(order[fr.phase] >= order[prev.phase], "phases in order");
      assert.ok(fr.round >= prev.round, "rounds count up");
      for (const s of [0, 1] as const) {
        assert.ok(fr.hp[s] <= prev.hp[s], "HP only goes down");
        for (const key of ["thrown", "landed", "big", "blocked", "dodged", "knockdowns", "damage"] as const) assert.ok(fr.stats[s][key] >= prev.stats[s][key], `stats only go up (${key})`);
      }
      if (fr.phase === "break") assert.ok(fr.nextRound === fr.round + 1 && fr.breakT >= 0 && fr.breakT < 1);
      if (fr.replay) assert.ok(fr.replay.ms < p.koHit + 1000 && fr.replay.ms > p.koHit - 2000);
      prev = fr;
    }
    assert.equal(fightFrame(f, total).phase, "ko");
    assert.equal(fightFrame(f, total).koT, 1);
    assert.equal(fightFrame(f, p.roundStart[1] - 1).phase, "break");
    assert.equal(fightFrame(f, p.roundStart[2]).round, 3);
  }

  const r = raceScript(b, i % 6, 6);
  assert.equal(r.order[0], i % 6);
  const N = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
  for (const sp of r.splits) {
    assert.equal(sp.length, N);
    for (let k = 1; k < N; k++) assert.ok(sp[k] > sp[k - 1], "splits increase");
  }
  const finish = r.order.map((lane) => r.splits[lane][N - 1]);
  for (let k = 1; k < finish.length; k++) assert.ok(finish[k] > finish[k - 1], "places finish in order");
  // decisive: when the winner crosses, everyone else is clearly behind
  const wMs = RACE.introMs + finish[0] * RACE.runMs;
  const at = raceFrame(r, wMs);
  const second = Math.max(...at.progress.filter((_, lane) => lane !== r.order[0]));
  minGap = Math.min(minGap, 1 - second);
  assert.ok(1 - second >= 0.006, `the winner is clear at the line (${(1 - second).toFixed(4)})`);
  // lead changes, sampled
  let leader = -1;
  let changes = -1;
  for (let ms = RACE.introMs + 1500; ms < wMs; ms += 250) {
    const fr = raceFrame(r, ms);
    if (fr.positions[0] !== leader) {
      leader = fr.positions[0];
      changes++;
    }
  }
  assert.ok(changes >= 1, "the lead changes at least once");
  leadChanges += changes;
  assert.ok(skipTo(r) < wMs - 3000 && skipTo(r) > RACE.introMs, "a skip still shows the finish");
  const end = raceFrame(r, showDuration(r));
  assert.deepEqual(end.finished, r.order);
  assert.ok(showDuration(r) > 30_000 && showDuration(r) < 45_000, `race length ${showDuration(r)}`);
}
console.log(`    stories ${JSON.stringify(Object.fromEntries(stories))}, knockdowns/fight ${(downs / 2000).toFixed(2)}, lead changes/race ${(leadChanges / 2000).toFixed(1)}, closest finish ${(minGap * 100).toFixed(2)}% of the distance`);
// v1 scripts (stored before v2) still play: the timeline upgrades them
for (let i = 0; i < 50; i++) {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  const f1 = fightScriptV1(b, i % 2);
  const total = showDuration(f1);
  assert.ok(total > FIGHT.introMs + FIGHT.outroMs);
  const end = fightFrame(f1, total);
  assert.equal(end.phase, "ko");
  assert.deepEqual(end.hp, f1.hp);
  fightFrame(f1, total / 2);
  const r1 = raceScriptV1(b, i % 6, 6);
  assert.deepEqual(raceFrame(r1, showDuration(r1)).finished, r1.order);
  assert.equal(raceFrame(r1, RACE.introMs + 100).laps, 1);
}
ok("scripts v2: 3 rounds of ≥ 30 s ending in the winner's KO, decisive 3-lap races; v1 scripts still play");

for (const game of ARENA_GAME_IDS) {
  const seed = randomHex(32);
  const hash = await sha256Hex(seed);
  const L = lineupFor(game, hash);
  const w = await winnerFor(game, L, seed, "client-seed-1", 7);
  const s = settle(L, 0, 50, w);
  const v = await verifyRound({ game, serverSeed: seed, serverSeedHash: hash, clientSeed: "client-seed-1", nonce: 7, pick: 0, stake: 50, winner: w, win: s.win });
  assert.ok(v.hashOk && v.outcomeOk);
  const bad = await verifyRound({ game, serverSeed: seed, serverSeedHash: hash, clientSeed: "client-seed-1", nonce: 7, pick: 0, stake: 50, winner: (w + 1) % L.entrants.length, win: s.win });
  assert.equal(bad.outcomeOk, false);
  const sc = await scriptFor(game, L, w, seed, "client-seed-1", 7);
  assert.equal(sc.kind, ARENA_GAMES[game].kind);
  assert.equal(scriptVersionOf(sc), sc.kind === "race" ? 3 : 2, "new races are v3; a v3 fight is the v2 fight");
  if (sc.kind === "race") assert.equal(scriptVersionOf(await scriptFor(game, L, w, seed, "client-seed-1", 7, 2)), 2, "v2 races re-derive");
  assert.deepEqual(await scriptFor(game, L, w, seed, "client-seed-1", 7), sc, "the script is a pure function of the round");
  const old = await scriptFor(game, L, w, seed, "client-seed-1", 7, 1);
  assert.equal(scriptVersionOf(old), 1, "v1 re-derives");
  if (sc.kind === "fight") assert.equal((sc as FightScript).rounds.length, 3);
  if (sc.kind === "fight") {
    // version 5 is Chog Fight v3 for Chog alone (live rounds from LIVE.chogV3.at); Moncock stays v2
    const v5 = await scriptFor(game, L, w, seed, "client-seed-1", 7, 5);
    assert.equal(scriptVersionOf(v5), game === "chog-fight" ? 5 : 2);
    assert.ok(showDuration(v5) <= 110_200, "a v3 show fits the fight's live window");
    assert.deepEqual(fightFrame(fightOf(v5)!, showDuration(v5)).end, fightPlan(fightOf(v5)!).end, "the end is known by the end");
    // version 6 is Chog Fight v6 for Chog alone (live rounds from LIVE.chogV6.at): the specialties
    // shape the show, the winner is the round's; Moncock stays v2
    const v6 = await scriptFor(game, L, w, seed, "client-seed-1", 7, 6);
    assert.equal(scriptVersionOf(v6), game === "chog-fight" ? 6 : 2);
    if (game !== "chog-fight") assert.deepEqual(v6, sc, "Moncock's version 6 is its v2 fight");
    assert.ok(showDuration(v6) <= 110_200, "a v6 show fits the fight's live window");
    assert.deepEqual(fightFrame(fightOf(v6)!, showDuration(v6)).end, fightPlan(fightOf(v6)!).end, "the end is known by the end");
    assert.deepEqual(await scriptFor(game, L, w, seed, "client-seed-1", 7, 6), v6, "the v6 script is a pure function of the round");
    if (game === "chog-fight") {
      // over many rounds: never longer than v5's longest possible show (109.2 s), every round to its bell exactly 24 s
      let worst = 0;
      for (let i = 0; i < 400; i++) {
        const s6 = randomHex(32);
        const L6 = lineupFor(game, await sha256Hex(s6));
        const w6 = await winnerFor(game, L6, s6, "client-seed-1", i);
        const f6 = await scriptFor(game, L6, w6, s6, "client-seed-1", i, 6);
        worst = Math.max(worst, showDuration(f6));
        const fp = fightPlan(fightOf(f6)!);
        assert.ok(fp.v6 && fp.spec, "a v6 fight carries its specialties");
      }
      assert.ok(worst <= 109_200, `a v6 show of ${worst} ms`);
    }
  }
  ok(`${game}: verifyRound accepts the real round, rejects a forged winner`);
}

console.log(`${n} passed`);

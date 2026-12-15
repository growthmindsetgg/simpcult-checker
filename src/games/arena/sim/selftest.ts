/** Arena self-test: lineups, winner sampling, scripts, verify. node src/games/arena/sim/run.mjs --test */
import { webcrypto } from "node:crypto";
import assert from "node:assert/strict";
import { ARENA_GAME_IDS, ARENA_GAMES } from "../config";
import { fightScript, lineupFor, raceScript, settle, winnerFromDigest } from "../engine";
import { randomHex, scriptFor, sha256Hex, verifyRound, winnerFor } from "../fair";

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
  assert.equal(settle(L, 0, 100, 0).win, Math.floor(100 * L.entrants[0].multiplier));
  assert.equal(settle(L, 1, 100, 0).win, 0);
  assert.throws(() => settle(L, 2, 100, 0));
  ok("settle pays stake × multiplier on a win, 0 on a loss, refuses bad picks");
}

for (let i = 0; i < 300; i++) {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  const w = i % 2;
  const f = fightScript(b, w);
  assert.equal(f.hp[1 - w], 0, "the loser ends at 0");
  assert.ok(f.hp[w] > 0, "the winner is standing");
  const r = raceScript(b, i % 6, 6);
  assert.equal(r.order[0], i % 6);
  const finish = r.order.map((lane) => r.splits[lane][7]);
  for (let k = 1; k < finish.length; k++) assert.ok(finish[k] > finish[k - 1], "places finish in order");
}
ok("scripts: the winner wins every fight and race, places finish in order");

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
  ok(`${game}: verifyRound accepts the real round, rejects a forged winner`);
}

console.log(`${n} passed`);

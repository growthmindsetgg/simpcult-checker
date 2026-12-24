import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { ARENA_GAMES, ARENA_GAME_IDS, BET_STEPS, EXACT_PAYOUT_AT, MIN_MULTIPLIER, TARGET_RTP, isArenaGameId } from "../config";
import { FIGHT_FORMAT, RACE_FORMAT, fightScript, limitFor, lineupFor, multiplierFor, raceScript, settle, winOf, winnerFromDigest, type FightScript, type Lineup, type RaceScript } from "../engine";
import { scriptFor, scriptVersionOf, sha256Hex, verifyRound, winnerFor } from "../fair";

const h = (s: string) => createHash("sha256").update(s).digest("hex");
/** the parts of a lineup that decide a payout */
const odds = (L: Lineup) => ({ total: L.total, entrants: L.entrants.map((e) => [e.id, e.weight, e.multiplier]) });
const bytes = (i: number) => new Uint8Array(createHash("sha256").update(`arena-pin-${i}`).digest());

describe("arena: determinism (pinned)", () => {
  // Digests of fixed-seed outputs. They were computed on the engine before the Derby v3 change
  // (commit 1d2d4f8) and on the current one, and match: v2 fights and v2 races, lineups, odds and
  // winners are byte-for-byte unchanged. A change here re-maps outcomes for rounds already shown.
  // Lineups are pinned by what decides money (ids, weights, multipliers), not names or colours,
  // so a cosmetic roster change does not trip it.
  const PINS = {
    fights: "47880bfd9476881a8688290904d321d2de51c15814febef1b30fadcfb8398f96",
    racesV2: "27e8aeae64a0e3216b1cb19783d9cf5de40449ac075a4dab8462859e14462d89",
    "chog-fight": "e860c8fc474c76824e09fc4f10e5e2d55f66d95790f69dd3d60d680fd2a6cfad",
    "moncock-fight": "7697ca06b714d1574c932eec3bfcebcaf72e17f118600d703495d4c3097d9ea0",
    "molandak-race": "c894ec686c7c9612813bbfba57ff70872bad071fb9dd1e224b847c8e4367254c",
  } as const;

  it("fight scripts and v2 race scripts are a fixed function of their bytes", () => {
    assert.equal(h(JSON.stringify(Array.from({ length: 20 }, (_, i) => fightScript(bytes(i), i % 2)))), PINS.fights);
    assert.equal(h(JSON.stringify(Array.from({ length: 20 }, (_, i) => raceScript(bytes(i), i % 6, 6)))), PINS.racesV2);
  });

  for (const g of ARENA_GAME_IDS)
    it(`${g}: lineup, winner and v2 show from fixed seeds`, async () => {
      const rows = [];
      for (let i = 0; i < 10; i++) {
        const seed = h(`arena-seed-${g}-${i}`);
        const L = lineupFor(g, await sha256Hex(seed));
        const w = await winnerFor(g, L, seed, `client-${i}-seed`, i);
        rows.push([odds(L), w, await scriptFor(g, L, w, seed, `client-${i}-seed`, i, 2)]);
      }
      assert.equal(h(JSON.stringify(rows)), PINS[g]);
    });
});

describe("arena: lineups and odds", () => {
  it("config: three games, bet steps ascending, fields fit the rosters", () => {
    assert.deepEqual([...ARENA_GAME_IDS].sort(), ["chog-fight", "molandak-race", "moncock-fight"]);
    assert.ok(isArenaGameId("chog-fight") && !isArenaGameId("slot") && !isArenaGameId(null));
    assert.deepEqual([...BET_STEPS], [...BET_STEPS].sort((a, b) => a - b));
    for (const g of ARENA_GAME_IDS) assert.ok(ARENA_GAMES[g].roster.length >= ARENA_GAMES[g].field);
  });

  for (const g of ARENA_GAME_IDS)
    it(`${g}: every pick in 3,000 lineups returns at most ${TARGET_RTP * 100}% (and is not short-changed)`, () => {
      let worst = 0;
      let lowest = 1;
      for (let i = 0; i < 3000; i++) {
        const commit = h(`lineup-${g}-${i}`);
        const L = lineupFor(g, commit);
        if (i < 50) assert.deepEqual(lineupFor(g, commit), L, "a pure function of the commitment");
        if (i < 50) assert.deepEqual(lineupFor(g, commit.toUpperCase()), L, "hex case does not matter");
        assert.equal(L.entrants.length, ARENA_GAMES[g].field);
        assert.equal(new Set(L.entrants.map((e) => e.id)).size, L.entrants.length, "no contestant twice");
        assert.equal(L.total, L.entrants.reduce((a, e) => a + e.weight, 0));
        for (const e of L.entrants) {
          assert.ok(Number.isInteger(e.weight) && e.weight >= 1);
          assert.ok(e.weight <= (L.total - e.weight) * 9, "nobody better than a 9-in-10 favourite");
          assert.ok(e.multiplier >= MIN_MULTIPLIER);
          assert.equal(e.multiplier, multiplierFor(e.weight, L.total));
          const rtp = (e.weight / L.total) * e.multiplier;
          worst = Math.max(worst, rtp);
          lowest = Math.min(lowest, rtp);
        }
      }
      assert.ok(worst <= TARGET_RTP + 1e-12, `best pick returns ${worst}`);
      assert.ok(lowest > TARGET_RTP - 0.011, `worst pick returns ${lowest}`);
    });
});

describe("arena: the draw", () => {
  const L: Lineup = lineupFor("molandak-race", h("bands"));
  const digest = (...xs: number[]) => {
    const b = new Uint8Array(32).fill(0xff);
    xs.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x >>> 0, false));
    return b;
  };

  it("the winner is the weight band the first accepted uint32 falls in", () => {
    let edge = 0;
    L.entrants.forEach((e, k) => {
      assert.equal(winnerFromDigest(digest(edge), L), k, `band start ${k}`);
      assert.equal(winnerFromDigest(digest(edge + e.weight - 1), L), k, `band end ${k}`);
      edge += e.weight;
    });
    assert.equal(winnerFromDigest(digest(L.total), L), 0, "wraps mod total");
    const limit = limitFor(L.total);
    assert.equal(limit % L.total, 0);
    assert.equal(winnerFromDigest(digest(limit, 0), L), 0, "a value at the limit is rejected, the next one used");
    assert.equal(winnerFromDigest(new Uint8Array(32).fill(0xff), L), null);
  });

  it("settle pays floor(stake × multiplier) to the winner only, and refuses bad picks", () => {
    const m = L.entrants[2].multiplier;
    assert.deepEqual(settle(L, 2, 250, 2), { winner: 2, pick: 2, stake: 250, multiplier: m, win: winOf(250, m) });
    // a round before config.EXACT_PAYOUT_AT keeps the float floor it was paid; from it, exact (see payout.test.ts)
    assert.equal(settle(L, 2, 250, 2, EXACT_PAYOUT_AT - 1).win, Math.floor(250 * m));
    assert.equal(settle(L, 2, 250, 2, EXACT_PAYOUT_AT).win, Math.floor((250 * Math.round(m * 100)) / 100));
    assert.equal(settle(L, 1, 250, 2).win, 0);
    assert.throws(() => settle(L, L.entrants.length, 10, 0));
    assert.throws(() => settle(L, -1, 10, 0));
    assert.throws(() => settle(L, 0, 10, 1.5));
  });

  it("over 3,000 fixed seeds every entrant wins sometimes, and the favourite most", async () => {
    const g = "chog-fight";
    const seed = h("draw-freq");
    const Lf = lineupFor(g, await sha256Hex(seed));
    const wins = [0, 0];
    for (let n = 0; n < 3000; n++) wins[await winnerFor(g, Lf, seed, "freq-check-01", n)]++;
    const fav = Lf.entrants[0].weight >= Lf.entrants[1].weight ? 0 : 1;
    const p = Lf.entrants[fav].weight / Lf.total;
    assert.ok(wins[0] > 0 && wins[1] > 0);
    assert.ok(Math.abs(wins[fav] / 3000 - p) < 0.04, `favourite won ${wins[fav] / 3000}, chance ${p}`);
  });
});

describe("arena: the show", () => {
  it("v2 fights: three rounds that tile their time and end on the winner's KO", () => {
    for (let i = 0; i < 200; i++) {
      const w = i % 2;
      const f: FightScript = fightScript(bytes(1000 + i), w);
      assert.equal(f.v, 2);
      assert.equal(f.rounds.length, FIGHT_FORMAT.rounds);
      for (const rd of f.rounds) {
        assert.ok(rd.ms >= FIGHT_FORMAT.roundMs);
        let t = 0;
        for (const e of rd.events) {
          assert.equal(e.at, t);
          t += e.d;
        }
        assert.equal(t, rd.ms);
      }
      const last = f.rounds[f.rounds.length - 1].events.at(-1)!;
      assert.ok(last.k === "strike" && last.ko && last.by === w && last.out === "hit", "the last beat is the winner's KO");
      assert.equal(f.hp[1 - w], 0);
      assert.ok(f.hp[w] > 0);
      const kos = f.rounds.flatMap((r) => r.events).filter((e) => e.k === "strike" && e.ko).length;
      assert.equal(kos, 1);
    }
  });

  it("v2 races: the winner finishes first, the order is a permutation, splits only go forward", () => {
    const N = RACE_FORMAT.laps * RACE_FORMAT.splitsPerLap;
    for (let i = 0; i < 200; i++) {
      const field = 6;
      const w = i % field;
      const r: RaceScript = raceScript(bytes(2000 + i), w, field);
      assert.equal(r.v, 2);
      assert.equal(r.order[0], w);
      assert.deepEqual([...r.order].sort(), Array.from({ length: field }, (_, k) => k));
      for (const lane of r.splits) {
        assert.equal(lane.length, N);
        lane.forEach((t, k) => assert.ok(t > (k ? lane[k - 1] : 0)));
      }
      const finish = r.order.map((lane) => r.splits[lane][N - 1]);
      finish.forEach((t, p) => p && assert.ok(t > finish[p - 1], "finishing times follow the order"));
    }
  });

  it("scriptFor is deterministic per round and never depends on anything but the seed, round and winner", async () => {
    for (const g of ARENA_GAME_IDS) {
      const seed = h(`script-${g}`);
      const L = lineupFor(g, await sha256Hex(seed));
      const a = await scriptFor(g, L, 0, seed, "script-check-1", 7);
      assert.deepEqual(await scriptFor(g, L, 0, seed, "script-check-1", 7), a);
      assert.notDeepEqual(await scriptFor(g, L, 0, seed, "script-check-1", 8), a);
      const v2 = await scriptFor(g, L, 0, seed, "script-check-1", 7, 2);
      assert.equal(scriptVersionOf(v2), 2);
      const v1 = await scriptFor(g, L, 0, seed, "script-check-1", 7, 1);
      assert.equal(scriptVersionOf(v1), 1);
    }
  });
});

describe("arena: provably fair", () => {
  for (const g of ARENA_GAME_IDS)
    it(`${g}: verifyRound accepts the real round and rejects forgeries`, async () => {
      for (let i = 0; i < 10; i++) {
        const serverSeed = h(`verify-${g}-${i}`);
        const serverSeedHash = await sha256Hex(serverSeed);
        const L = lineupFor(g, serverSeedHash);
        const clientSeed = `verify-client-${i}`;
        const winner = await winnerFor(g, L, serverSeed, clientSeed, i);
        const pick = i % L.entrants.length;
        const { win } = settle(L, pick, 100, winner);
        const claim = { game: g, serverSeed, serverSeedHash, clientSeed, nonce: i, pick, stake: 100, winner, win };
        const v = await verifyRound(claim);
        assert.ok(v.hashOk && v.outcomeOk);
        assert.deepEqual(v.lineup, L);
        assert.ok(!(await verifyRound({ ...claim, winner: (winner + 1) % L.entrants.length })).outcomeOk);
        assert.ok(!(await verifyRound({ ...claim, win: win + 1 })).outcomeOk);
        assert.ok(!(await verifyRound({ ...claim, serverSeed: h("other") })).hashOk);
      }
    });
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  BET_STEPS,
  DEFAULT_BET,
  LINES,
  LINE_RULES,
  PAYLINES,
  ROWS,
  SCATTER,
  SCATTER_PAYS,
  STRIPS,
  STRIP_COUNTS,
  STRIP_LEN,
  SYMBOL_IDS,
  TARGET_RTP,
  isValidBet,
  type SymbolId,
} from "../config";
import { bestLineRule, evaluate, gridFromStops, resolveFromStops, stopsFromBytes } from "../engine";
import { CLIENT_SEED_RE, outcomeBytes, randomHex, sha256Hex, verifySpin } from "../fair";

/** fixed, reproducible seeds (no Math.random) */
const seed = (i: number) => createHash("sha256").update(`slot-test-${i}`).digest("hex");

describe("slot: config and strips", () => {
  it("every reel strip is 64 stops with exactly the published counts", () => {
    assert.equal(STRIPS.length, STRIP_COUNTS.length);
    STRIPS.forEach((strip, r) => {
      assert.equal(strip.length, STRIP_LEN);
      for (const id of SYMBOL_IDS) assert.equal(strip.filter((s) => s === id).length, STRIP_COUNTS[r][id], `reel ${r} ${id}`);
    });
  });

  it("no 3-row window shows two love letters on one reel, and nothing stacks three high", () => {
    for (const strip of STRIPS)
      for (let s = 0; s < STRIP_LEN; s++) {
        const col = Array.from({ length: ROWS }, (_, row) => strip[(s + row) % STRIP_LEN]);
        assert.ok(col.filter((c) => c === SCATTER).length <= 1);
        assert.ok(!(col[0] === col[1] && col[1] === col[2]));
      }
  });

  it("every bet step splits evenly over the lines, so every payout is whole", () => {
    assert.ok(BET_STEPS.includes(DEFAULT_BET));
    for (const b of BET_STEPS) assert.equal(b % LINES, 0);
  });

  it("bet validation takes only the published steps", () => {
    for (const b of BET_STEPS) assert.ok(isValidBet(b));
    for (const b of [0, -10, 5, 15, 10.5, 1001, 2000, NaN, Infinity, "10", null, undefined, [10], { bet: 10 }]) assert.ok(!isValidBet(b), String(b));
  });
});

describe("slot: pay rules", () => {
  const rule = (cells: SymbolId[]) => bestLineRule(cells)?.id ?? null;
  it("pays the single best rule per line, with SIMP as wild", () => {
    assert.equal(rule(["wild", "wild", "wild"]), "wild");
    assert.equal(rule(["monad", "wild", "monad"]), "monad");
    assert.equal(rule(["wild", "wild", "monad"]), "monad");
    assert.equal(rule(["founder-1", "founder-2", "founder-3"]), "any-founder");
    assert.equal(rule(["founder-2", "wild", "founder-2"]), "founder-2");
    assert.equal(rule(["chog", "molandak", "wild"]), "any-mascot");
    assert.equal(rule(["rose", "rose", "wild"]), "rose");
    assert.equal(rule(["heart", "rose", "heart"]), null);
    assert.equal(rule(["monad", "founder-1", "monad"]), null);
  });

  it("love letters never pay on a line, even with wilds", () => {
    assert.equal(rule(["scatter", "wild", "wild"]), null);
    assert.equal(rule(["scatter", "scatter", "scatter"]), null);
  });

  it("the rule table is ordered so three SIMPs pay the most", () => {
    const top = Math.max(...LINE_RULES.map((r) => r.pays));
    assert.equal(LINE_RULES.find((r) => r.id === "wild")!.pays, top);
  });

  it("line wins pay line-bet multiples; scatters pay total-bet multiples on top", () => {
    const grid: SymbolId[][] = [
      ["monad", "heart", "scatter"],
      ["monad", "rose", "scatter"],
      ["monad", "chog", "heart"],
    ];
    const out = evaluate(grid, 50);
    const top = out.lineWins.find((w) => w.line === 1);
    assert.deepEqual(top, { line: 1, rule: "monad", pays: 100, win: 100 * (50 / LINES) });
    assert.equal(out.scatterCount, 2);
    assert.equal(out.scatterWin, SCATTER_PAYS[2] * 50);
    assert.equal(out.totalWin, out.lineWins.reduce((a, w) => a + w.win, 0) + out.scatterWin);
  });

  it("a stop is the low 6 bits of its reel's byte, and the column wraps around the strip", () => {
    assert.deepEqual(stopsFromBytes(new Uint8Array([0xff, 0x40, 0x3f, 0x99])), [63, 0, 63]);
    assert.throws(() => stopsFromBytes(new Uint8Array([1, 2])));
    const g = gridFromStops([63, 63, 63]);
    for (let r = 0; r < 3; r++) assert.deepEqual(g[r], [STRIPS[r][63], STRIPS[r][0], STRIPS[r][1]]);
  });
});

describe("slot: return to player", () => {
  it("exact enumeration of all 64³ outcomes matches the published RTP, below 100%", () => {
    const bet = 10;
    let paid = 0;
    let wins = 0;
    for (let a = 0; a < STRIP_LEN; a++)
      for (let b = 0; b < STRIP_LEN; b++)
        for (let c = 0; c < STRIP_LEN; c++) {
          const w = resolveFromStops([a, b, c], bet).totalWin;
          assert.ok(Number.isInteger(w));
          paid += w;
          if (w > 0) wins++;
        }
    const n = STRIP_LEN ** 3;
    const rtp = paid / (n * bet);
    assert.ok(Math.abs(rtp - TARGET_RTP) < 0.0005, `exact RTP ${rtp} vs published ${TARGET_RTP}`);
    assert.ok(rtp < 1, "the house keeps an edge");
    assert.ok(wins / n > 0.15 && wins / n < 0.6, `hit rate ${wins / n}`);
    assert.equal(PAYLINES.length, LINES);
  });
});

describe("slot: provably fair", () => {
  it("commit–reveal round-trips: the revealed seed matches the hash and recomputes the spin", async () => {
    for (let i = 0; i < 25; i++) {
      const serverSeed = seed(i);
      const serverSeedHash = await sha256Hex(serverSeed);
      const clientSeed = `client_${i}_abcdef`;
      assert.match(clientSeed, CLIENT_SEED_RE);
      const bet = BET_STEPS[i % BET_STEPS.length];
      const out = resolveFromStops(stopsFromBytes(await outcomeBytes(serverSeed, clientSeed)), bet);
      const v = await verifySpin({ serverSeed, serverSeedHash, clientSeed, bet, stops: out.stops, totalWin: out.totalWin });
      assert.ok(v.hashOk && v.outcomeOk);
      assert.deepEqual(v.recomputed, out);
    }
  });

  it("a forged payout, forged stops or a different seed fail verification", async () => {
    const serverSeed = seed(99);
    const serverSeedHash = await sha256Hex(serverSeed);
    const clientSeed = "forgery-check-1";
    const out = resolveFromStops(stopsFromBytes(await outcomeBytes(serverSeed, clientSeed)), 100);
    const base = { serverSeed, serverSeedHash, clientSeed, bet: 100, stops: out.stops, totalWin: out.totalWin };
    assert.ok(!(await verifySpin({ ...base, totalWin: out.totalWin + 5 })).outcomeOk);
    assert.ok(!(await verifySpin({ ...base, stops: out.stops.map((s, i) => (i === 0 ? (s + 1) % STRIP_LEN : s)) })).outcomeOk);
    assert.ok(!(await verifySpin({ ...base, serverSeed: seed(100) })).hashOk);
    assert.ok((await verifySpin({ ...base, serverSeedHash: serverSeedHash.toUpperCase() })).hashOk, "hash compare is case-insensitive");
  });

  it("the outcome is a pure function of the two seeds; the client seed changes it", async () => {
    const s = seed(7);
    assert.deepEqual(await outcomeBytes(s, "same-seed-01"), await outcomeBytes(s, "same-seed-01"));
    assert.notDeepEqual(await outcomeBytes(s, "same-seed-01"), await outcomeBytes(s, "same-seed-02"));
    assert.match(randomHex(32), /^[0-9a-f]{64}$/);
  });
});

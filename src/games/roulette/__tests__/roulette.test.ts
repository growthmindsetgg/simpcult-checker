import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { CHIPS, DEFAULT_CHIP, MAX_SPOTS, MAX_TOTAL, MIN_BET, POCKETS, RED_NUMBERS, TARGET_RTP, WHEEL_ORDER, colorOf, wheelIndexOf } from "../config";
import { slipLines } from "../ui/slip";
import { PAYOUT, SPOTS, SPOT_COUNT, canonicalLayout, isLayoutError, layoutSignature, straightKey, type Bet } from "../bets";
import { LIMIT, pocketFromDigest, settle } from "../engine";
import { pocketFor, sha256Hex, verifySpin } from "../fair";

const seed = (i: number) => createHash("sha256").update(`roulette-test-${i}`).digest("hex");

describe("roulette: the table", () => {
  it("the wheel is a single-zero permutation of 0–36 with 18 reds", () => {
    assert.equal(WHEEL_ORDER.length, POCKETS);
    assert.deepEqual([...WHEEL_ORDER].sort((a, b) => a - b), Array.from({ length: 37 }, (_, i) => i));
    assert.equal(RED_NUMBERS.size, 18);
    assert.equal(colorOf(0), "green");
    assert.equal(colorOf(1), "red");
    assert.equal(colorOf(2), "black");
    for (let n = 0; n < 37; n++) assert.equal(WHEEL_ORDER[wheelIndexOf(n)], n);
  });

  it("157 legal spots, each paying what its kind pays", () => {
    assert.equal(SPOT_COUNT, 157);
    for (const s of SPOTS.values()) {
      assert.equal(s.payout, PAYOUT[s.kind]);
      assert.ok(s.numbers.every((n) => Number.isInteger(n) && n >= 0 && n < 37));
      assert.deepEqual([...s.numbers], [...s.numbers].sort((a, b) => a - b));
    }
    assert.ok(MAX_SPOTS >= SPOT_COUNT);
    assert.ok((CHIPS as readonly number[]).includes(DEFAULT_CHIP));
    assert.ok(CHIPS.every((c) => c >= MIN_BET));
  });

  it("every spot returns exactly 36/37 (exact enumeration over the 37 pockets)", () => {
    for (const [key, spec] of SPOTS) {
      let back = 0;
      for (let p = 0; p < POCKETS; p++) back += settle([{ spot: key, amount: 10 }], p).totalWin;
      assert.equal(back, 360, `${key}: covers ${spec.numbers.length}, pays ${spec.payout} to 1`);
    }
    assert.equal(TARGET_RTP, 36 / 37);
  });

  it("settle pays stake × (payout + 1) on a hit and refuses bad pockets and spots", () => {
    const bets: Bet[] = [
      { spot: straightKey(17), amount: 10 },
      { spot: "red", amount: 25 },
      { spot: "split:17-20", amount: 10 },
    ];
    const s = settle(bets, 17);
    assert.equal(s.total, 45);
    assert.equal(s.totalWin, 10 * 36 + 0 + 10 * 18); // 17 is black
    assert.throws(() => settle(bets, 37));
    assert.throws(() => settle(bets, -1));
    assert.throws(() => settle(bets, 1.5));
    assert.throws(() => settle([{ spot: "split:1-5", amount: 10 }], 1));
  });
});

describe("roulette: bet validation", () => {
  const err = (v: unknown) => {
    const r = canonicalLayout(v);
    return isLayoutError(r) ? r.error : null;
  };
  it("refuses malformed, unknown, short, fractional and over-limit layouts", () => {
    assert.ok(err("red"));
    assert.ok(err([]));
    assert.ok(err([null]));
    assert.ok(err([{ spot: "split:1-5", amount: 10 }]), "not adjacent");
    assert.ok(err([{ spot: "corner:0-1-3-4", amount: 10 }]), "corner across the zero");
    assert.ok(err([{ spot: "red", amount: MIN_BET - 1 }]));
    assert.ok(err([{ spot: "red", amount: 10.5 }]));
    assert.ok(err([{ spot: "red", amount: "10" }]));
    assert.ok(err([{ spot: "red", amount: MAX_TOTAL + 10 }]));
    assert.ok(err([{ spot: "red", amount: MAX_TOTAL }, { spot: "black", amount: 10 }]), "total over the limit");
    assert.ok(err(Array.from({ length: MAX_SPOTS + 1 }, () => ({ spot: "red", amount: 10 }))));
    assert.ok(err([{ spot: "red", amount: Number.MAX_SAFE_INTEGER + 2 }]));
  });

  it("merges repeats and sorts, so the same chips in any order give one canonical layout", () => {
    const a = canonicalLayout([{ spot: "red", amount: 10 }, { spot: straightKey(5), amount: 25 }, { spot: "red", amount: 15 }]);
    const b = canonicalLayout([{ spot: straightKey(5), amount: 25 }, { spot: "red", amount: 25 }]);
    assert.ok(!isLayoutError(a) && !isLayoutError(b));
    assert.deepEqual(a, b);
    assert.equal(a.total, 50);
    assert.equal(layoutSignature(a.bets), layoutSignature(b.bets));
    const full = canonicalLayout([{ spot: "red", amount: MAX_TOTAL }]);
    assert.ok(!isLayoutError(full) && full.total === MAX_TOTAL, "the limit itself is allowed");
  });
});

describe("roulette: provably fair", () => {
  it("rejection sampling: uint32s at or above LIMIT are skipped, all-rejected gives null", () => {
    assert.equal(LIMIT % 37, 0);
    const be = (...xs: number[]) => {
      const b = new Uint8Array(32).fill(0xff);
      xs.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x, false));
      return b;
    };
    assert.equal(pocketFromDigest(be(0)), 0);
    assert.equal(pocketFromDigest(be(LIMIT - 1)), (LIMIT - 1) % 37);
    assert.equal(pocketFromDigest(be(LIMIT, 40)), 40 % 37, "first value rejected, second used");
    assert.equal(pocketFromDigest(new Uint8Array(32).fill(0xff)), null);
  });

  it("commit–reveal round-trips, and forgeries fail", async () => {
    const bets: Bet[] = [{ spot: "red", amount: 50 }, { spot: straightKey(0), amount: 10 }];
    for (let i = 0; i < 20; i++) {
      const serverSeed = seed(i);
      const serverSeedHash = await sha256Hex(serverSeed);
      const clientSeed = `spin-seed-${i}-xyz`;
      const pocket = await pocketFor(serverSeed, clientSeed, i);
      assert.equal(await pocketFor(serverSeed, clientSeed, i), pocket, "deterministic");
      const s = settle(bets, pocket);
      const v = await verifySpin({ serverSeed, serverSeedHash, clientSeed, nonce: i, bets, pocket, totalWin: s.totalWin });
      assert.ok(v.hashOk && v.outcomeOk);
      assert.ok(!(await verifySpin({ serverSeed, serverSeedHash, clientSeed, nonce: i, bets, pocket: (pocket + 1) % 37, totalWin: s.totalWin })).outcomeOk);
      assert.ok(!(await verifySpin({ serverSeed, serverSeedHash, clientSeed, nonce: i, bets, pocket, totalWin: s.totalWin + 1 })).outcomeOk);
      assert.ok(!(await verifySpin({ serverSeed: seed(i + 1000), serverSeedHash, clientSeed, nonce: i, bets, pocket, totalWin: s.totalWin })).hashOk);
    }
  });

  it("the nonce is part of the message: the same seeds at another nonce draw independently", async () => {
    const s = seed(1);
    const seen = new Set<number>();
    for (let n = 0; n < 40; n++) seen.add(await pocketFor(s, "nonce-check-0", n));
    assert.ok(seen.size > 15, `only ${seen.size} distinct pockets in 40 nonces`);
  });
});

describe("roulette: the table limit and the bet slip", () => {
  it("takes 10,000 a spin, not a point more; the most one spin can pay is 360,000", () => {
    assert.equal(MAX_TOTAL, 10_000);
    const top = canonicalLayout([{ spot: "straight:17", amount: MAX_TOTAL }]);
    assert.ok(!isLayoutError(top));
    if (!isLayoutError(top)) assert.equal(settle(top.bets, 17).totalWin, 360_000);
    assert.ok(isLayoutError(canonicalLayout([{ spot: "red", amount: 10_010 }])));
  });
  it("lists one line per spot, biggest first", () => {
    assert.deepEqual(slipLines([{ spot: "red", amount: 25 }, { spot: "straight:17", amount: 10 }, { spot: "red", amount: 50 }]), [
      { spot: "red", label: "Red", amount: 75 },
      { spot: "straight:17", label: "Number 17", amount: 10 },
    ]);
    assert.deepEqual(slipLines({ odd: 100 }), [{ spot: "odd", label: "Odd", amount: 100 }]);
    assert.deepEqual(slipLines({}), []);
  });
});

/**
 * Engine, fairness and bet-validation self-test. Exits non-zero on the first failed assertion
 * group (all failures are listed).
 *
 * Run: node src/games/roulette/sim/run.mjs --test
 */
import { createHmac, randomBytes } from "node:crypto";
import { MAX_TOTAL, POCKETS, RED_NUMBERS, WHEEL_ORDER, colorOf } from "../config";
import { SPOTS, SPOT_COUNT, canonicalLayout, isLayoutError, layoutSignature, type BetKind } from "../bets";
import { LIMIT, pocketFromDigest, settle } from "../engine";
import { fairMessage, pocketFor, sha256Hex, verifySpin } from "../fair";

let pass = 0;
const fails: string[] = [];
const ok = (cond: unknown, name: string) => {
  if (cond) pass++;
  else fails.push(name);
};

// ── the wheel ─────────────────────────────────────────────────────────────
ok(WHEEL_ORDER.length === 37 && new Set(WHEEL_ORDER).size === 37, "wheel has 37 distinct pockets");
ok([...WHEEL_ORDER].sort((a, b) => a - b).every((n, i) => n === i), "wheel holds exactly 0–36");
ok(WHEEL_ORDER[0] === 0 && WHEEL_ORDER[1] === 32 && WHEEL_ORDER[36] === 26, "0 sits between 26 and 32");
let alternates = true;
for (let i = 1; i < 36; i++) if (colorOf(WHEEL_ORDER[i]) === colorOf(WHEEL_ORDER[i + 1])) alternates = false;
ok(alternates, "red and black strictly alternate around the wheel after 0");
ok(RED_NUMBERS.size === 18, "18 red numbers");

// ── the bet table ─────────────────────────────────────────────────────────
const count = (k: BetKind) => [...SPOTS.values()].filter((s) => s.kind === k).length;
ok(SPOT_COUNT === 157, `157 legal spots (got ${SPOT_COUNT})`);
const expectCounts: Record<BetKind, number> = {
  straight: 37, split: 60, street: 12, trio: 2, corner: 22, four: 1, line: 11, dozen: 3, column: 3,
  red: 1, black: 1, odd: 1, even: 1, low: 1, high: 1,
};
for (const [k, n] of Object.entries(expectCounts)) ok(count(k as BetKind) === n, `${n} ${k} spots (got ${count(k as BetKind)})`);

// geometry: number n sits at column ceil(n/3), row (n-1)%3 on the layout
const pos = (n: number) => [Math.ceil(n / 3), (n - 1) % 3] as const;
for (const s of SPOTS.values()) {
  const nz = s.numbers.filter((n) => n !== 0);
  if (s.kind === "split" && !s.numbers.includes(0)) {
    const [a, b] = nz.map(pos);
    ok(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1, `split ${s.key} is adjacent`);
  }
  if (s.kind === "corner") {
    const ps = nz.map(pos);
    const cols = new Set(ps.map((p) => p[0]));
    const rows = new Set(ps.map((p) => p[1]));
    ok(cols.size === 2 && rows.size === 2 && Math.abs([...cols][0] - [...cols][1]) === 1 && Math.abs([...rows][0] - [...rows][1]) === 1, `corner ${s.key} is a 2x2 block`);
  }
  if (s.kind === "street") ok(new Set(nz.map((n) => pos(n)[0])).size === 1 && nz.length === 3, `street ${s.key} is one column of the layout`);
  if (s.kind === "line") ok(new Set(nz.map((n) => pos(n)[0])).size === 2 && nz.length === 6, `line ${s.key} is two adjacent streets`);
}

// ── layout validation ─────────────────────────────────────────────────────
const bad: [unknown, string][] = [
  [[{ spot: "split:1-5", amount: 10 }], "split of non-neighbours"],
  [[{ spot: "split:3-4", amount: 10 }], "split across the street break (3 / 4)"],
  [[{ spot: "corner:0-1-3-4", amount: 10 }], "corner across the zero"],
  [[{ spot: "corner:3-4-6-7", amount: 10 }], "corner across the top edge"],
  [[{ spot: "street:2-3-4", amount: 10 }], "street not aligned"],
  [[{ spot: "line:2-3-4-5-6-7", amount: 10 }], "six line not aligned"],
  [[{ spot: "straight:37", amount: 10 }], "number 37"],
  [[{ spot: "split:20-17", amount: 10 }], "unsorted key"],
  [[{ spot: "red", amount: 9 }], "below the 10-point minimum"],
  [[{ spot: "red", amount: 10.5 }], "fractional amount"],
  [[{ spot: "red", amount: "10" }], "amount as a string"],
  [[{ spot: "red", amount: -10 }], "negative amount"],
  [[{ spot: "red", amount: MAX_TOTAL + 10 }], "over the table maximum"],
  [[{ spot: "red", amount: 3000 }, { spot: "black", amount: 2010 }], "total over the maximum"],
  [[], "empty layout"],
  ["red", "not a list"],
  [[null], "null bet"],
  [Array.from({ length: 200 }, () => ({ spot: "red", amount: 10 })), "too many entries"],
];
for (const [input, name] of bad) ok(isLayoutError(canonicalLayout(input)), `refuses: ${name}`);

const a = canonicalLayout([
  { spot: "straight:17", amount: 25 },
  { spot: "red", amount: 100 },
  { spot: "straight:17", amount: 25 },
  { spot: "corner:16-17-19-20", amount: 10 },
]);
const b = canonicalLayout([
  { spot: "corner:16-17-19-20", amount: 10 },
  { spot: "straight:17", amount: 50 },
  { spot: "red", amount: 100 },
]);
ok(!isLayoutError(a) && !isLayoutError(b), "accepts a mixed layout");
if (!isLayoutError(a) && !isLayoutError(b)) {
  ok(a.total === 160 && a.bets.length === 3, "repeats of one spot merge");
  ok(layoutSignature(a.bets) === layoutSignature(b.bets), "the same chips in any order give one canonical layout");
}
ok(!isLayoutError(canonicalLayout([{ spot: "four:0-1-2-3", amount: 10 }, { spot: "trio:0-2-3", amount: 10 }, { spot: "split:0-2", amount: 10 }])), "accepts the zero bets");
ok(!isLayoutError(canonicalLayout([{ spot: "red", amount: MAX_TOTAL }])), "accepts exactly the maximum");

// ── settlement ────────────────────────────────────────────────────────────
const pay = (spot: string, amount: number, pocket: number) => settle([{ spot, amount }], pocket).totalWin;
ok(pay("straight:17", 10, 17) === 360, "straight pays 35:1 (stake back included)");
ok(pay("straight:17", 10, 18) === 0, "straight loses off its number");
ok(pay("split:17-20", 10, 20) === 180, "split pays 17:1");
ok(pay("street:16-17-18", 10, 16) === 120, "street pays 11:1");
ok(pay("trio:0-1-2", 10, 0) === 120, "trio pays 11:1 on zero");
ok(pay("corner:17-18-20-21", 10, 21) === 90, "corner pays 8:1");
ok(pay("four:0-1-2-3", 10, 3) === 90, "first four pays 8:1");
ok(pay("line:13-14-15-16-17-18", 10, 13) === 60, "six line pays 5:1");
ok(pay("dozen:2", 10, 24) === 30 && pay("dozen:2", 10, 25) === 0, "dozen pays 2:1 on 13–24 only");
ok(pay("column:1", 10, 34) === 30 && pay("column:1", 10, 35) === 0, "column 1 holds 1, 4 … 34");
ok(pay("red", 10, 0) === 0 && pay("black", 10, 0) === 0 && pay("even", 10, 0) === 0 && pay("low", 10, 0) === 0, "outside even-money bets lose on zero");
ok(pay("red", 10, 32) === 20 && pay("black", 10, 26) === 20, "red / black pay 1:1");
ok(pay("odd", 10, 35) === 20 && pay("high", 10, 19) === 20 && pay("low", 10, 18) === 20, "odd / 19–36 / 1–18 pay 1:1");
let exact = true;
for (const s of SPOTS.values()) {
  let back = 0;
  for (let p = 0; p < POCKETS; p++) back += pay(s.key, 1, p);
  if (back !== 36) exact = false;
}
ok(exact, "every spot returns exactly 36 per 37 staked");

// ── fairness ──────────────────────────────────────────────────────────────
const digest = (words: number[]) => {
  const out = new Uint8Array(32);
  words.forEach((w, i) => new DataView(out.buffer).setUint32(i * 4, w >>> 0, false));
  return out;
};
ok(LIMIT === 4294967289 && LIMIT % 37 === 0 && 2 ** 32 - LIMIT < 37, "LIMIT is the largest multiple of 37 under 2^32");
ok(pocketFromDigest(digest([0, 0, 0, 0, 0, 0, 0, 0])) === 0, "word 0 → pocket 0");
ok(pocketFromDigest(digest([LIMIT - 1, 0, 0, 0, 0, 0, 0, 0])) === 36, "LIMIT−1 → pocket 36");
ok(pocketFromDigest(digest([LIMIT, 74, 0, 0, 0, 0, 0, 0])) === 0, "a rejected word skips to the next (74 mod 37 = 0)");
ok(pocketFromDigest(digest([0xffffffff, LIMIT + 3, 38, 0, 0, 0, 0, 0])) === 1, "two rejected words skip to the third");
ok(pocketFromDigest(digest(new Array(8).fill(0xffffffff))) === null, "an all-rejected digest asks for the next round");

const nodePocket = (ss: string, cs: string, nonce: number) => {
  for (let round = 0; ; round++) {
    const p = pocketFromDigest(createHmac("sha256", ss).update(fairMessage(cs, nonce, round)).digest());
    if (p !== null) return p;
  }
};
// fixed vector, so a change to the mapping can never slip by unnoticed
const SS = "6c1f0e0ad4f2d4b3a1e9c2f0b7d8e6a5c4b3a291807f6e5d4c3b2a1908f7e6d5";
const vec = await pocketFor(SS, "simp-test-seed", 1);
ok(vec === nodePocket(SS, "simp-test-seed", 1), "fixed vector: WebCrypto and node agree");
console.log(`fixed vector: pocketFor(${SS.slice(0, 8)}…, "simp-test-seed", nonce 1) = ${vec}`);
let agree = true;
for (let i = 0; i < 300; i++) {
  const ss = randomBytes(32).toString("hex");
  const cs = randomBytes(10).toString("base64url");
  if ((await pocketFor(ss, cs, i)) !== nodePocket(ss, cs, i)) agree = false;
}
ok(agree, "300 random seeds: browser path === node path");
ok((await pocketFor(SS, "simp-test-seed", 1)) === vec, "deterministic");
const others = new Set<number>();
for (let n = 0; n < 40; n++) others.add(await pocketFor(SS, "simp-test-seed", n));
ok(others.size > 10, "the nonce changes the outcome");

const layout = canonicalLayout([{ spot: "red", amount: 50 }, { spot: `straight:${vec}`, amount: 10 }]);
if (!isLayoutError(layout)) {
  const s = settle(layout.bets, vec);
  const hash = await sha256Hex(SS);
  const v = await verifySpin({ serverSeed: SS, serverSeedHash: hash, clientSeed: "simp-test-seed", nonce: 1, bets: layout.bets, pocket: vec, totalWin: s.totalWin });
  ok(v.hashOk && v.outcomeOk, "verifySpin accepts an honest spin");
  const t1 = await verifySpin({ serverSeed: SS, serverSeedHash: hash, clientSeed: "simp-test-seed", nonce: 1, bets: layout.bets, pocket: (vec + 1) % 37, totalWin: s.totalWin });
  ok(!t1.outcomeOk, "verifySpin catches a changed pocket");
  const t2 = await verifySpin({ serverSeed: SS, serverSeedHash: "0".repeat(64), clientSeed: "simp-test-seed", nonce: 1, bets: layout.bets, pocket: vec, totalWin: s.totalWin });
  ok(!t2.hashOk, "verifySpin catches a wrong commitment");
  const t3 = await verifySpin({ serverSeed: SS, serverSeedHash: hash, clientSeed: "simp-test-seed", nonce: 2, bets: layout.bets, pocket: vec, totalWin: s.totalWin });
  ok(!t3.outcomeOk || t3.recomputed.pocket === vec, "verifySpin binds the nonce");
}

// ── the ball lands where the server says, every pocket, continuously ──────
{
  const { NORMAL, SHORT, Rotor, planBall, pocketUnder, W } = await import("../ui/ballPlan");
  const pos = (s: { phi: number; r: number; y: number }) => [s.r * Math.sin(s.phi), s.y, s.r * Math.cos(s.phi)];
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let landed = 0;
  let worstJump = 0;
  let worstSpike = 0;
  let sMin = Infinity;
  let sMax = -Infinity;
  let sShortMin = Infinity;
  let sShortMax = -Infinity;
  let restOk = true;
  for (const timing of [NORMAL, SHORT]) {
    for (let n = 0; n <= 36; n++) {
      for (let trial = 0; trial < 6; trial++) {
        const rotor = new Rotor();
        const t0 = Math.random() * 50;
        rotor.push(t0 * 0.3, Math.random() * 2);
        rotor.push(t0, 1.5 + Math.random());
        const start = t0 + Math.random() * 0.8;
        const phi = Math.random() * 20 - 10;
        const plan = planBall({ start, phi, r: W.restR, y: 0.03, rotor, pocket: n, timing });
        if (timing === NORMAL) {
          sMin = Math.min(sMin, plan.scale);
          sMax = Math.max(sMax, plan.scale);
        } else {
          sShortMin = Math.min(sShortMin, plan.scale);
          sShortMax = Math.max(sShortMax, plan.scale);
        }
        const end = plan.sample(plan.end);
        if (pocketUnder(end.phi, rotor.angle(plan.end)) === n) landed++;
        for (const later of [0.5, 3, 10]) {
          const s = plan.sample(plan.end + later);
          if (pocketUnder(s.phi, rotor.angle(plan.end + later)) !== n || Math.abs(s.r - W.restR) > 1e-9) restOk = false;
        }
        // continuity: no step between 1/240 s samples larger than the ball could travel
        let prev = pos(plan.sample(start));
        const steps: number[] = [];
        for (let t = start + 1 / 240; t <= plan.end + 0.2; t += 1 / 240) {
          const cur = pos(plan.sample(t));
          steps.push(dist(prev, cur));
          worstJump = Math.max(worstJump, steps[steps.length - 1]);
          prev = cur;
        }
        // a seam between phases shows as one step far bigger than its neighbours
        for (let i = 1; i < steps.length - 1; i++) {
          const spike = steps[i] - Math.max(steps[i - 1], steps[i + 1]);
          worstSpike = Math.max(worstSpike, spike);
        }
      }
    }
  }
  const trials = 2 * 37 * 6;
  ok(landed === trials, `ball lands in the server's pocket: ${landed}/${trials} flights`);
  ok(restOk, "the ball stays in that pocket afterwards, riding the rotor");
  ok(worstJump < 0.045, `no step faster than the launch (largest 1/240 s step ${(worstJump * 1000).toFixed(1)} mm)`);
  ok(worstSpike < 0.003, `no seams between phases (largest step over its neighbours ${(worstSpike * 1000).toFixed(2)} mm)`);
  ok(sMin > 0.88 && sMax < 1.12, `normal launches stay within ±12% of their speed (${sMin.toFixed(3)}–${sMax.toFixed(3)})`);
  ok(sShortMin > 0.4 && sShortMax < 1.6, `reduced-motion launches stay within ±60% (${sShortMin.toFixed(3)}–${sShortMax.toFixed(3)})`);
  console.log(`ball: ${landed}/${trials} landed, worst step ${(worstJump * 1000).toFixed(1)} mm, worst seam ${(worstSpike * 1000).toFixed(2)} mm, speed scale ${sMin.toFixed(3)}–${sMax.toFixed(3)} (short ${sShortMin.toFixed(2)}–${sShortMax.toFixed(2)})`);
}

console.log(`\n${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log(`  FAIL ${f}`);
if (fails.length) process.exitCode = 1;

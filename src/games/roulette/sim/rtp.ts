/**
 * RTP proof for roulette.
 *
 *  1. Exact: every one of the 157 legal spots, paid against all 37 equally likely pockets through
 *     the real engine. Each must return exactly 36 units per 37 staked (RTP 36/37 = 97.2973%).
 *  2. Simulated: N (default 1,000,000) spins through the real fairness path (fresh random server
 *     seed + client seed + nonce → HMAC-SHA256 → rejection sampling → engine). Each spin stakes one
 *     unit on a random spot of every bet kind, all settled on that spin's single pocket, and each
 *     family's RTP must land inside its own 99.9% band. The pocket counts get a chi-square test.
 *
 * Run: node src/games/roulette/sim/run.mjs [spins]
 * Output is printed and saved to src/games/roulette/sim/rtp-result.txt
 */
import { createHmac, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MAX_TOTAL, MIN_BET, MIN_TOTAL, POCKETS, TARGET_RTP } from "../config";
import { FAMILY, PAYOUT, SPOTS, SPOT_COUNT, type BetKind, type BetSpec } from "../bets";
import { pocketFromDigest, settle } from "../engine";
import { fairMessage, pocketFor } from "../fair";

const spins = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 1_000_000);
const lines: string[] = [];
const log = (s = "") => {
  lines.push(s);
  console.log(s);
};
const pct = (x: number, d = 3) => `${(x * 100).toFixed(d)}%`;
let failed = false;

// ── 1. exact ──────────────────────────────────────────────────────────────
const byKind = new Map<BetKind, BetSpec[]>();
for (const s of SPOTS.values()) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);

log("SIMP MACHINE · ROULETTE · RTP report");
log(`generated ${new Date().toISOString()}`);
log("");
log("wheel      single zero (European), 37 pockets");
log(`limits     ${MIN_BET} points a spot minimum, ${MIN_TOTAL}–${MAX_TOTAL.toLocaleString("en-US")} points a spin`);
log(`spots      ${SPOT_COUNT} legal bets`);
log("");
log("── exact (every spot against all 37 pockets) ──");
log(`${"kind".padEnd(10)} ${"spots".padStart(5)}  ${"pays".padStart(6)}  ${"covers".padStart(6)}  RTP`);
for (const [kind, specs] of byKind) {
  let exactAll = true;
  for (const s of specs) {
    let back = 0;
    for (let p = 0; p < POCKETS; p++) back += settle([{ spot: s.key, amount: 1 }], p).totalWin;
    if (back !== 36) exactAll = false; // returns per 37 units staked
  }
  if (!exactAll) failed = true;
  const covers = specs[0].numbers.length;
  log(
    `${kind.padEnd(10)} ${String(specs.length).padStart(5)}  ${`${PAYOUT[kind]}:1`.padStart(6)}  ${String(covers).padStart(6)}  ${exactAll ? pct(TARGET_RTP, 4) : "MISMATCH"}`,
  );
}
log(`every spot returns exactly 36/37 = ${pct(TARGET_RTP, 4)} (house edge ${pct(1 - TARGET_RTP, 4)})${failed ? "  FAIL" : ""}`);

// ── sanity: node HMAC path === WebCrypto path used in the browser ─────────
const nodePocket = (serverSeed: string, clientSeed: string, nonce: number) => {
  for (let round = 0; ; round++) {
    const p = pocketFromDigest(createHmac("sha256", serverSeed).update(fairMessage(clientSeed, nonce, round)).digest());
    if (p !== null) return p;
  }
};
for (let i = 0; i < 200; i++) {
  const ss = randomBytes(32).toString("hex");
  const cs = randomBytes(12).toString("base64url");
  if (nodePocket(ss, cs, i) !== (await pocketFor(ss, cs, i))) throw new Error("pocket mismatch between node and WebCrypto");
}

// ── 2. Monte Carlo through the fairness path ─────────────────────────────
type Acc = { staked: number; back: number; mean: number; sd: number };
const families = new Map<string, Acc>();
const kinds = [...byKind.keys()];
for (const k of kinds) {
  const fam = FAMILY[k];
  if (!families.has(fam)) {
    const p = PAYOUT[k] + 1;
    const q = byKind.get(k)![0].numbers.length / POCKETS;
    const mean = p * q;
    families.set(fam, { staked: 0, back: 0, mean, sd: Math.sqrt(p * p * q - mean * mean) });
  }
}
const counts = new Array<number>(POCKETS).fill(0);
const t1 = Date.now();
const serverSeedBuf = Buffer.alloc(32);
for (let i = 0; i < spins; i++) {
  randomBytes(32).copy(serverSeedBuf);
  const serverSeed = serverSeedBuf.toString("hex");
  const clientSeed = randomBytes(9).toString("base64url");
  const pocket = nodePocket(serverSeed, clientSeed, i);
  counts[pocket]++;
  for (const k of kinds) {
    const specs = byKind.get(k)!;
    const s = specs[(Math.random() * specs.length) | 0];
    const acc = families.get(FAMILY[k])!;
    acc.staked += 1;
    if (s.numbers.includes(pocket)) acc.back += s.payout + 1;
  }
}
const secs = ((Date.now() - t1) / 1000).toFixed(1);

log("");
log(`── simulated (${spins.toLocaleString("en-US")} spins via HMAC-SHA256 + rejection sampling, ${secs} s) ──`);
log(`${"family".padEnd(14)} ${"staked".padStart(10)} ${"returned".padStart(11)}  ${"RTP".padStart(9)}   99.9% band            verdict`);
for (const [fam, a] of families) {
  const rtp = a.back / a.staked;
  const band = (3.29 * a.sd) / Math.sqrt(a.staked);
  const ok = Math.abs(rtp - a.mean) <= band;
  if (!ok) failed = true;
  log(
    `${fam.padEnd(14)} ${a.staked.toLocaleString("en-US").padStart(10)} ${a.back.toLocaleString("en-US").padStart(11)}  ${pct(rtp, 3).padStart(9)}   ${pct(a.mean - band, 2)} .. ${pct(a.mean + band, 2)}   ${ok ? "PASS" : "FAIL"}`,
  );
}
const expected = spins / POCKETS;
const chi = counts.reduce((s, c) => s + ((c - expected) * (c - expected)) / expected, 0);
const CHI_999 = 67.985; // chi-square, 36 degrees of freedom, p = 0.001
const chiOk = chi <= CHI_999;
if (!chiOk) failed = true;
log("");
log(`pocket counts  min ${Math.min(...counts).toLocaleString("en-US")}  max ${Math.max(...counts).toLocaleString("en-US")}  expected ${Math.round(expected).toLocaleString("en-US")} each`);
log(`chi-square     ${chi.toFixed(2)} on 36 df (99.9% critical value ${CHI_999})  ${chiOk ? "PASS: uniform" : "FAIL"}`);
log("");
log(`verdict        ${failed ? "FAIL" : "PASS: every bet type is 97.297% exact, and the simulation agrees"}`);

const out = join(dirname(fileURLToPath(import.meta.url)), "rtp-result.txt");
writeFileSync(out, lines.join("\n") + "\n");
console.log(`\nsaved ${out}`);
if (failed) process.exitCode = 1;

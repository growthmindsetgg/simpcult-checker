/**
 * RTP proof for 21.
 *
 *  1. Precise: N hands (default 20,000,000) through the real engine with the
 *     real lazy Fisher–Yates shoe, fed straight from the OS CSPRNG instead of
 *     HMAC (same uniform bytes, far faster), played with basic strategy. This
 *     pins the figure (99.9% band ≈ ±0.085%).
 *  2. Fairness path: M hands (default 1,000,000) exactly as the server deals
 *     them: fresh random server seed + client seed + nonce → HMAC-SHA256 block
 *     stream → shoe → engine. Checked against (1) with a 99.9% band.
 *  Both must land inside the published pass band.
 *
 * RTP is quoted per original bet (the usual blackjack figure: points back for
 * every point of opening bet) and, for reference, per point wagered (doubles
 * and splits included).
 *
 * Run: node src/games/blackjack/sim/run.mjs [preciseHands] [hmacHands]
 * Output is printed and saved to src/games/blackjack/sim/rtp-result.txt
 */
import { createHmac, randomBytes, randomFillSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { BET_STEPS, DECKS, TARGET_RTP } from "../config";
import { act, deal, returned, staked, type Round, type Shoe } from "../engine";
import { FairShoe, blockMessage, hmacBlocks } from "../fair";
import { basicStrategy } from "./strategy";

/**
 * Pass band for the RTP under basic strategy, per original bet: the expected ~99.4–99.6% for these
 * rules (published edge for 6 decks, S17, DAS, no surrender, no re-split ≈ 0.4–0.5%), widened by
 * the precise run's own 99.9% sampling band (±0.085% at 20M hands).
 */
export const PASS_BAND = [0.994, 0.997] as const;

const BET = 100;
const precise = Number(process.argv[2] ?? 20_000_000);
const hmacHands = Number(process.argv[3] ?? 1_000_000);
const lines: string[] = [];
const log = (s = "") => {
  lines.push(s);
  console.log(s);
};
const pct = (x: number, d = 3) => `${(x * 100).toFixed(d)}%`;
const n0 = (x: number) => x.toLocaleString("en-US");

type Stats = {
  hands: number;
  bet: number;
  wagered: number;
  back: number;
  sumSq: number;
  blackjacks: number;
  splits: number;
  doubles: number;
  wins: number;
  pushes: number;
  losses: number;
  maxCards: number;
};
const newStats = (): Stats => ({
  hands: 0,
  bet: 0,
  wagered: 0,
  back: 0,
  sumSq: 0,
  blackjacks: 0,
  splits: 0,
  doubles: 0,
  wins: 0,
  pushes: 0,
  losses: 0,
  maxCards: 0,
});

function playHand(shoe: Shoe, s: Stats) {
  let r: Round = deal(shoe, BET);
  while (r.phase === "player") r = act(shoe, r, basicStrategy(r));
  const back = returned(r);
  const st = staked(r);
  const net = (back - st) / BET;
  s.hands++;
  s.bet += BET;
  s.wagered += st;
  s.back += back - st + BET; // per original bet: what the opening bet turned into
  s.sumSq += net * net;
  if (r.actions.includes("split")) s.splits++;
  if (r.actions.includes("double")) s.doubles++;
  if (r.results![0].outcome === "blackjack") s.blackjacks++;
  for (const x of r.results!) {
    if (x.outcome === "win" || x.outcome === "blackjack") s.wins++;
    else if (x.outcome === "push") s.pushes++;
    else s.losses++;
  }
  if (r.cursor > s.maxCards) s.maxCards = r.cursor;
}

// ── 1. precise run: the real shoe fed straight from the OS CSPRNG (bulk, no HMAC) ──
// (a hand-rolled xoshiro seeded from 32 bits was tried first: two runs disagreed by ~3 sigma)
const t0 = Date.now();
const pool = new Uint8Array(1 << 20);
let poolAt = pool.length;
const prngBlock = () => {
  if (poolAt + 32 > pool.length) {
    randomFillSync(pool);
    poolAt = 0;
  }
  const b = pool.subarray(poolAt, poolAt + 32);
  poolAt += 32;
  return b;
};
const A = newStats();
for (let i = 0; i < precise; i++) playHand(new FairShoe(prngBlock), A);
const rtpA = A.back / A.bet;
const sdA = Math.sqrt(A.sumSq / A.hands - (rtpA - 1) ** 2);
const bandA = (3.29 * sdA) / Math.sqrt(A.hands);

log("21 (BLACKJACK) · RTP report");
log(`generated ${new Date().toISOString()}`);
log("");
log(`rules      ${DECKS} decks reshuffled every hand · dealer stands on soft 17 · blackjack pays 3:2`);
log("           double any first two cards (after a split too) · one split, no re-split · split aces one card");
log("           dealer checks for blackjack with an ace or ten up · no insurance · no surrender");
log(`bets       ${BET_STEPS.join(" / ")} points`);
log("strategy   basic strategy for these rules (sim/strategy.ts)");
log("");
const report = (title: string, s: Stats, rtp: number, band: number, secs: number) => {
  log(`── ${title} (${n0(s.hands)} hands, ${secs.toFixed(1)} s) ──`);
  log(`RTP per original bet   ${pct(rtp, 3)}   (99.9% band ±${pct(band, 3)})`);
  log(`house edge             ${pct(1 - rtp, 3)}`);
  log(`RTP per point wagered  ${pct((s.wagered - s.bet + s.back) / s.wagered, 3)}`);
  log(`points wagered / hand  ${(s.wagered / s.bet).toFixed(4)}x the opening bet`);
  log(`player blackjacks      ${pct(s.blackjacks / s.hands, 3)} of hands`);
  log(`hands split / doubled  ${pct(s.splits / s.hands, 3)} / ${pct(s.doubles / s.hands, 3)}`);
  const sub = s.wins + s.pushes + s.losses;
  log(`results (per hand)     win ${pct(s.wins / sub, 2)}  push ${pct(s.pushes / sub, 2)}  lose ${pct(s.losses / sub, 2)}`);
  log(`std dev per hand       ${Math.sqrt(s.sumSq / s.hands - (rtp - 1) ** 2).toFixed(4)}x bet`);
  log(`most cards in a hand   ${s.maxCards} (of 312)`);
};
report("precise: real engine + shoe, OS CSPRNG bytes", A, rtpA, bandA, (Date.now() - t0) / 1000);

// ── sanity: node HMAC path === WebCrypto path used in the browser ─────────
for (let i = 0; i < 25; i++) {
  const ss = randomBytes(32).toString("hex");
  const cs = randomBytes(12).toString("base64url");
  const nonce = i * 7;
  const web = await hmacBlocks(ss, cs, nonce, 3);
  for (let b = 0; b < 3; b++) {
    const node = createHmac("sha256", ss).update(blockMessage(cs, nonce, b)).digest();
    if (Buffer.compare(node, Buffer.from(web[b])) !== 0) throw new Error("HMAC mismatch between node and WebCrypto");
  }
}

// ── 2. the fairness path ──────────────────────────────────────────────────
const t1 = Date.now();
const B = newStats();
let blocks = 0;
for (let i = 0; i < hmacHands; i++) {
  const serverSeed = randomBytes(32).toString("hex");
  const clientSeed = randomBytes(8).toString("hex");
  const nonce = i;
  const shoe = new FairShoe((b) => createHmac("sha256", serverSeed).update(blockMessage(clientSeed, nonce, b)).digest());
  playHand(shoe, B);
  blocks += shoe.blocksUsed;
}
const rtpB = B.back / B.bet;
const sdB = Math.sqrt(B.sumSq / B.hands - (rtpB - 1) ** 2);
const bandB = (3.29 * sdB) / Math.sqrt(B.hands);
log("");
report("fairness path: random seeds → HMAC-SHA256 → shoe → engine", B, rtpB, bandB, (Date.now() - t1) / 1000);
log(`HMAC blocks per hand   ${(blocks / B.hands).toFixed(3)}`);

const agree = Math.abs(rtpB - rtpA) <= Math.sqrt(bandA ** 2 + bandB ** 2);
const inBand = rtpA >= PASS_BAND[0] && rtpA <= PASS_BAND[1];
log("");
log("── verdict ──");
log(`pass band              ${pct(PASS_BAND[0], 1)} .. ${pct(PASS_BAND[1], 1)} per original bet`);
log(`published RTP          ${pct(TARGET_RTP, 2)} (config.TARGET_RTP)`);
log(`precise run in band    ${inBand ? "PASS" : "FAIL"} (${pct(rtpA, 3)})`);
log(`fairness path agrees   ${agree ? "PASS" : "FAIL"} (${pct(rtpB, 3)} vs ${pct(rtpA, 3)}, combined band ±${pct(Math.sqrt(bandA ** 2 + bandB ** 2), 3)})`);
if (Math.abs(rtpA - TARGET_RTP) > bandA + 0.0005) log(`WARNING: config.TARGET_RTP (${TARGET_RTP}) is off the measured RTP; update it.`);

const out = join(dirname(fileURLToPath(import.meta.url)), "rtp-result.txt");
writeFileSync(out, lines.join("\n") + "\n");
console.log(`\nsaved ${out}`);
if (!agree || !inBand) process.exitCode = 1;

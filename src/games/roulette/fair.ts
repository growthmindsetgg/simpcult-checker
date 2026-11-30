/**
 * Provably fair commit–reveal for roulette, shared by server and browser (WebCrypto only).
 *
 *  1. Before you bet, the server picks a random 32-byte `serverSeed`, assigns this spin a `nonce`
 *     (your spin counter at this table), and shows you `serverSeedHash = sha256(serverSeed)` and
 *     the nonce. Both are locked in before you place a chip.
 *  2. You send your own `clientSeed` with the spin, chosen after you saw the commitment.
 *  3. digest(round) = HMAC-SHA256(key = serverSeed, msg = "simp-roulette:v1:" + clientSeed + ":" + nonce + ":" + round),
 *     starting at round 0. Read the digest as eight big-endian uint32s; the first one below
 *     4,294,967,289 (the largest multiple of 37 under 2^32), mod 37, is the winning NUMBER.
 *     If all eight are at or above it (about 1 in 10^70), hash round 1, and so on.
 *     This is rejection sampling: every number 0–36 is exactly equally likely.
 *  4. After the spin the server reveals `serverSeed`. Anyone can check the hash and recompute the
 *     number and the payout with `verifySpin`.
 *
 * Each server seed is used for exactly one spin, then a fresh one is committed with the next nonce.
 */
import { FAIRNESS_VERSION } from "./config";
import type { Bet } from "./bets";
import { pocketFromDigest, settle, type Settlement } from "./engine";

const enc = new TextEncoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("WebCrypto is not available in this environment");
  return s;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function randomHex(byteLength = 32): string {
  const b = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

export async function sha256Hex(input: string): Promise<string> {
  const d = await subtle().digest("SHA-256", enc.encode(input));
  return toHex(new Uint8Array(d));
}

export function fairMessage(clientSeed: string, nonce: number, round: number): string {
  return `${FAIRNESS_VERSION}:${clientSeed}:${nonce}:${round}`;
}

/** Client seeds: 8–64 chars of [A-Za-z0-9_-]. */
export const CLIENT_SEED_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const SERVER_SEED_RE = /^[0-9a-f]{64}$/;

/** HMAC rounds before giving up (never reached: each round fails with p ≈ 1e-70) */
const MAX_ROUNDS = 16;

/** the winning number for (serverSeed, clientSeed, nonce) */
export async function pocketFor(serverSeed: string, clientSeed: string, nonce: number): Promise<number> {
  const key = await subtle().importKey("raw", enc.encode(serverSeed), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const sig = new Uint8Array(await subtle().sign("HMAC", key, enc.encode(fairMessage(clientSeed, nonce, round))));
    const p = pocketFromDigest(sig);
    if (p !== null) return p;
  }
  throw new Error("no pocket after the maximum number of rounds");
}

export type VerifyInput = {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  bets: readonly Bet[];
  /** what the server claimed */
  pocket: number;
  totalWin: number;
};

export type VerifyResult = { hashOk: boolean; outcomeOk: boolean; recomputed: Settlement };

export async function verifySpin(v: VerifyInput): Promise<VerifyResult> {
  const hashOk = (await sha256Hex(v.serverSeed)) === v.serverSeedHash.toLowerCase();
  const recomputed = settle(v.bets, await pocketFor(v.serverSeed, v.clientSeed, v.nonce));
  const outcomeOk = recomputed.pocket === v.pocket && recomputed.totalWin === v.totalWin;
  return { hashOk, outcomeOk, recomputed };
}

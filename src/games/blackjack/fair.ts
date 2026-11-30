/**
 * Provably fair 21: commit, shuffle, reveal. Shared by the server, the
 * browser verifier and the sim (WebCrypto in the browser; the server and the
 * sim pass node's HMAC, which the sim checks is byte-for-byte the same).
 *
 *  1. Before you deal, the server picks a random 32-byte `serverSeed` and shows
 *     you only `serverSeedHash = sha256(serverSeed)`, together with the `nonce`
 *     (your hand number at this table) that hand will use.
 *  2. You deal with your own `clientSeed`, picked after you saw both, and send
 *     the hash and the nonce back: the server refuses a deal on anything else,
 *     so it can't try other nonces once it knows your seed.
 *  3. The shoe is six 52-card decks (card ids 0..311) in a forward
 *     Fisher–Yates shuffle: for position i = 0, 1, 2 … swap card i with card
 *     i + u(312 − i). Each u(n) is an unbiased draw from 32-bit words of
 *     HMAC-SHA256(key = serverSeed, msg = "simp-21:v1:" + clientSeed + ":" + nonce + ":" + block),
 *     block = 0, 1, 2 …, big-endian, 8 words per block. A word x is used only
 *     when x < 2^32 − (2^32 mod n) (rejection sampling, so no modulo bias), and
 *     u(n) = x mod n.
 *     Position i is final after step i, so the cards dealt are exactly the
 *     first positions of that shuffle, in order.
 *  4. When the hand is over the server reveals `serverSeed`. Anyone can check
 *     the hash, rebuild the shoe and replay your actions with `verifyHand`.
 *
 * Each server seed is used for exactly one hand, then a fresh one is committed.
 */
import { FAIRNESS_VERSION, SHOE_SIZE } from "./config";
import { cardCode, replay, returned, type Action, type Card, type Round, type Shoe } from "./engine";

const enc = new TextEncoder();
const TWO32 = 2 ** 32;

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

/** the HMAC message for one 32-byte block of the shuffle stream */
export function blockMessage(clientSeed: string, nonce: number, block: number): string {
  return `${FAIRNESS_VERSION}:${clientSeed}:${nonce}:${block}`;
}

/** a synchronous HMAC-SHA256 of one block (node's createHmac, or a prefetched table) */
export type BlockFn = (block: number) => Uint8Array;

/** thrown by a prefetched block table that ran out; the async path fetches more and retries */
class NeedMoreBlocks extends Error {}

/** A lazy shoe: positions are shuffled only as far as they are dealt. */
export class FairShoe implements Shoe {
  private order: Int16Array;
  private shuffled = 0;
  private words: Uint32Array | null = null;
  private word = 8;
  private block = 0;
  private blockFn: BlockFn;

  constructor(blockFn: BlockFn) {
    this.blockFn = blockFn;
    this.order = new Int16Array(SHOE_SIZE);
    for (let i = 0; i < SHOE_SIZE; i++) this.order[i] = i;
  }

  private next32(): number {
    if (this.word >= 8) {
      const b = this.blockFn(this.block++);
      if (b.length < 32) throw new Error("HMAC block must be 32 bytes");
      const dv = new DataView(b.buffer, b.byteOffset, 32);
      this.words = new Uint32Array(8);
      for (let k = 0; k < 8; k++) this.words[k] = dv.getUint32(k * 4, false);
      this.word = 0;
    }
    return this.words![this.word++];
  }

  /** unbiased integer in [0, n) */
  private uniform(n: number): number {
    const limit = TWO32 - (TWO32 % n);
    for (;;) {
      const x = this.next32();
      if (x < limit) return x % n;
    }
  }

  at(position: number): Card {
    if (!Number.isInteger(position) || position < 0 || position >= SHOE_SIZE) throw new Error(`no card at shoe position ${position}`);
    while (this.shuffled <= position && this.shuffled < SHOE_SIZE - 1) {
      const i = this.shuffled;
      const j = i + this.uniform(SHOE_SIZE - i);
      const t = this.order[i];
      this.order[i] = this.order[j];
      this.order[j] = t;
      this.shuffled++;
    }
    return this.order[position];
  }

  /** how many HMAC blocks this shoe has read so far */
  get blocksUsed() {
    return this.block;
  }
}

/** WebCrypto: the first `count` blocks of the stream */
export async function hmacBlocks(serverSeed: string, clientSeed: string, nonce: number, count: number, from = 0): Promise<Uint8Array[]> {
  const key = await subtle().importKey("raw", enc.encode(serverSeed), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const out: Promise<Uint8Array>[] = [];
  for (let b = from; b < from + count; b++) {
    out.push(subtle().sign("HMAC", key, enc.encode(blockMessage(clientSeed, nonce, b))).then((s) => new Uint8Array(s)));
  }
  return Promise.all(out);
}

/**
 * Run `fn` against a shoe whose stream comes from WebCrypto (async). The
 * blocks are fetched up front; a hand that somehow needs more (it never has)
 * fetches twice as many and runs again: the result is identical either way.
 */
export async function withShoe<T>(serverSeed: string, clientSeed: string, nonce: number, fn: (shoe: Shoe) => T): Promise<T> {
  let blocks: Uint8Array[] = [];
  for (let want = 8; ; want *= 2) {
    blocks = blocks.concat(await hmacBlocks(serverSeed, clientSeed, nonce, want - blocks.length, blocks.length));
    const table = blocks;
    const shoe = new FairShoe((b) => {
      if (b >= table.length) throw new NeedMoreBlocks();
      return table[b];
    });
    try {
      return fn(shoe);
    } catch (e) {
      if (!(e instanceof NeedMoreBlocks) || want >= 128) throw e;
    }
  }
}

/** Client seeds: 8–64 chars of [A-Za-z0-9_-]. */
export const CLIENT_SEED_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const SERVER_SEED_RE = /^[0-9a-f]{64}$/;

export type VerifyInput = {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  bet: number;
  actions: readonly Action[];
  /** what the server showed: card codes per hand, the dealer's cards, total returned */
  hands: readonly (readonly string[])[];
  dealer: readonly string[];
  totalReturn: number;
};

export type VerifyResult = { hashOk: boolean; outcomeOk: boolean; recomputed: Round | null };

export async function verifyHand(v: VerifyInput): Promise<VerifyResult> {
  const hashOk = (await sha256Hex(v.serverSeed)) === v.serverSeedHash.toLowerCase();
  let recomputed: Round | null = null;
  try {
    recomputed = await withShoe(v.serverSeed, v.clientSeed, v.nonce, (shoe) => replay(shoe, v.bet, v.actions));
  } catch {
    return { hashOk, outcomeOk: false, recomputed: null };
  }
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const outcomeOk =
    recomputed.phase === "done" &&
    returned(recomputed) === v.totalReturn &&
    same(recomputed.dealer.map(cardCode), v.dealer) &&
    recomputed.hands.length === v.hands.length &&
    recomputed.hands.every((h, i) => same(h.cards.map(cardCode), v.hands[i]));
  return { hashOk, outcomeOk, recomputed };
}

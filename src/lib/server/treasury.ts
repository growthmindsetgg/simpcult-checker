import "server-only";
import { isAddressEqual, recoverMessageAddress, type Address, type Hex, type PublicClient } from "viem";
import { DAO_ADDRESS, DAO_DEPLOYED } from "@/lib/config";
import { cached } from "@/lib/points/memo";
import { findLaunch, readLaunch, readTreasury, type Launch, type TreasuryState } from "@/lib/treasury/discover";
import { safeTxHash, safeTxSigner, type SafeTx } from "@/lib/treasury/safe";
import { provesKey, removeMessage, toWire, type PendingTx, type WireTx } from "@/lib/treasury/wire";
import { publicClient } from "./chain";
import { kv } from "./store";

const client = publicClient as unknown as PublicClient;

// ---------------------------------------------------------------- which treasury is the real one

const FOUND_MS = 5 * 60_000;
const NONE_MS = 30_000;
let known: { at: number; launch: Launch | null } | undefined;
let looking: Promise<Launch | null> | undefined;

/**
 * The treasury that owns the NFT contract, read from the chain, so nothing has to be configured when
 * the ownership moves. Null while a normal wallet still owns it. When the chain doesn't answer, the
 * last answer stands; with none, it throws.
 */
export async function currentLaunch(): Promise<Launch | null> {
  if (known && Date.now() - known.at < (known.launch ? FOUND_MS : NONE_MS)) return known.launch;
  looking ??= findLaunch(client)
    .then((launch) => (known = { at: Date.now(), launch }).launch)
    .finally(() => (looking = undefined));
  try {
    return await looking;
  } catch (e) {
    if (known) return known.launch;
    throw e;
  }
}

/** the DAO the site shows: NEXT_PUBLIC_DAO_ADDRESS when it is set, else the treasury's own */
export async function currentDao(): Promise<Address | null> {
  if (DAO_DEPLOYED) return DAO_ADDRESS;
  return (await currentLaunch())?.dao ?? null;
}

/** the DAO for a page: null when there is none yet, undefined when Monad didn't say in time */
export const daoForPage = (): Promise<Address | null | undefined> =>
  Promise.race([currentDao().catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, 4000, undefined))]);

/** launches this instance has proved; what a launcher created never changes */
const proved = new Map<string, Launch>();
export const isProved = (launcher: Address) => proved.has(launcher.toLowerCase());

/**
 * Null when the address is no launcher of ours. That answer is kept for half a minute only: a new
 * treasury may simply not have arrived at our node yet. `fresh` doesn't take a kept one at all.
 */
export async function provedLaunch(launcher: Address, { fresh = false } = {}): Promise<Launch | null> {
  const key = launcher.toLowerCase();
  const hit = proved.get(key);
  if (hit) return hit;
  const look = () => readLaunch(client, launcher);
  const launch = await (fresh ? look() : cached(`launch:${key}`, NONE_MS, look));
  if (launch) {
    if (proved.size > 50) proved.clear();
    proved.set(key, launch);
  }
  return launch;
}

// ---------------------------------------------------------------- transactions waiting for signatures

const QUEUE = 10n;
const MAX_WAITING = 40;
const KEEP_SEC = 120 * 24 * 3600;
const queueKey = (treasury: Address) => `treasury:txs:${treasury.toLowerCase()}`;

type Row = { tx: WireTx; at: number };

/** one hash per treasury: "<hash>" holds the transaction, "<hash>:<signer>" one signature */
export async function waiting(treasury: Address): Promise<PendingTx[]> {
  const all = (await kv().hgetall<Row | Hex>(queueKey(treasury))) ?? {};
  const list: PendingTx[] = [];
  for (const [field, v] of Object.entries(all)) {
    if (field.includes(":") || typeof v !== "object") continue;
    list.push({ hash: field as Hex, tx: v.tx, at: v.at, signatures: [] });
  }
  for (const p of list) {
    for (const [field, v] of Object.entries(all)) {
      if (field.startsWith(`${p.hash}:`) && typeof v === "string") {
        p.signatures.push({ signer: field.slice(p.hash.length + 1) as Address, signature: v as Hex });
      }
    }
  }
  return list.sort((a, b) => Number(BigInt(a.tx.nonce) - BigInt(b.tx.nonce)) || a.at - b.at);
}

const SHOWN_MS = 5_000;
const shownKey = (treasury: Address) => `waiting:${treasury.toLowerCase()}`;

/** the list for the pages that show it: one shared answer for five seconds. Signing and removing read their own. */
export const waitingShown = (treasury: Address) => cached(shownKey(treasury), SHOWN_MS, () => waiting(treasury));
/** the list has changed: whoever looks next gets the new one */
const changed = (treasury: Address) => void globalThis.__simpMemo?.delete(shownKey(treasury));

export type Refusal = { status: number; error: string };

/**
 * Keep one signer's signature. The server cannot move anything and is not trusted with anything: a
 * signature is only good for exactly the transaction it was made for, and it is kept only when it
 * comes from a wallet that is a signer on the chain right now.
 */
export async function addSignature(treasury: Address, state: TreasuryState, tx: SafeTx, signature: Hex): Promise<Refusal | { hash: Hex }> {
  if (tx.nonce < state.nonce) return { status: 409, error: "that transaction number is already used" };
  if (tx.nonce >= state.nonce + QUEUE) return { status: 400, error: "too far ahead: finish the waiting ones first" };
  let signer: Address;
  try {
    signer = await safeTxSigner(treasury, tx, signature);
  } catch {
    return { status: 400, error: "that is not a wallet signature" };
  }
  if (!state.owners.some((o) => isAddressEqual(o, signer))) return { status: 403, error: "only the treasury's signers can sign" };

  const key = queueKey(treasury);
  const list = await waiting(treasury);
  for (const old of list) if (BigInt(old.tx.nonce) < state.nonce) await forget(treasury, old);
  const hash = safeTxHash(treasury, tx);
  const live = list.filter((x) => BigInt(x.tx.nonce) >= state.nonce);
  if (!live.some((x) => x.hash === hash)) {
    if (live.length >= MAX_WAITING) return { status: 409, error: "too many waiting transactions. remove some first." };
    await kv().hsetnx(key, hash, { tx: toWire(tx), at: Date.now() } satisfies Row);
  }
  await kv().hset(key, `${hash}:${signer.toLowerCase()}`, signature);
  await kv().expire(key, KEEP_SEC);
  changed(treasury);
  return { hash };
}

async function forget(treasury: Address, p: PendingTx) {
  const key = queueKey(treasury);
  for (const s of p.signatures) await kv().hdel(key, `${p.hash}:${s.signer}`);
  await kv().hdel(key, p.hash);
}

export async function removeWaiting(treasury: Address, state: TreasuryState, hash: Hex, signature: Hex): Promise<Refusal | { removed: true }> {
  let signer: Address;
  try {
    signer = await recoverMessageAddress({ message: removeMessage(hash), signature });
  } catch {
    return { status: 400, error: "that is not a wallet signature" };
  }
  if (!state.owners.some((o) => isAddressEqual(o, signer))) return { status: 403, error: "only the treasury's signers can remove it" };
  const p = (await waiting(treasury)).find((x) => x.hash === hash);
  if (p) await forget(treasury, p);
  changed(treasury);
  return { removed: true };
}

export const treasuryState = (l: Launch) => readTreasury(client, l);

// ---------------------------------------------------------------- new keys that proved they work

const PROOF_SEC = 7 * 24 * 3600;
const MAX_KEYS = 6;
const proofKey = (code: string) => `treasury:keys:${code}`;

export type KeyProof = { address: Address; signature: Hex };

export async function keyProofs(code: string): Promise<KeyProof[]> {
  const all = (await kv().hgetall<Hex>(proofKey(code))) ?? {};
  return Object.entries(all).map(([address, signature]) => ({ address: address as Address, signature }));
}

export async function addKeyProof(code: string, mainWallet: Address, key: Address, signature: Hex): Promise<Refusal | { ok: true }> {
  if (!(await provesKey(mainWallet, key, signature))) return { status: 400, error: "that signature doesn't match this wallet" };
  const have = await keyProofs(code);
  if (have.length >= MAX_KEYS && !have.some((k) => isAddressEqual(k.address, key))) return { status: 409, error: "too many keys on this link. start a new one." };
  await kv().hset(proofKey(code), key.toLowerCase(), signature);
  await kv().expire(proofKey(code), PROOF_SEC);
  return { ok: true };
}

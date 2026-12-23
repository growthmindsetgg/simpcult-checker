import { getAddress, isAddress, isAddressEqual, isHex, recoverMessageAddress, size, zeroAddress, type Address, type Hex } from "viem";
import { MULTISEND_CALL_ONLY, type SafeTx } from "./safe";

/** a treasury transaction as JSON (big numbers as text) */
export type WireTx = { to: Address; value: string; data: Hex; operation: 0 | 1; nonce: string };

/** a transaction waiting for signatures, as /api/treasury/txs lists it */
export type PendingTx = { hash: Hex; tx: WireTx; at: number; signatures: { signer: Address; signature: Hex }[] };

export const MAX_DATA = 8 * 1024;
const NUMBER = /^(0|[1-9]\d{0,77})$/;

export const toWire = (tx: SafeTx): WireTx => ({
  to: tx.to,
  value: tx.value.toString(),
  data: tx.data,
  operation: tx.operation,
  nonce: tx.nonce.toString(),
});

/** null for anything that is not exactly a transaction this site could have made */
export function fromWire(x: unknown): SafeTx | null {
  const w = x as Partial<WireTx> | null;
  if (!w || typeof w !== "object") return null;
  if (typeof w.to !== "string" || !isAddress(w.to, { strict: false })) return null;
  if (typeof w.value !== "string" || !NUMBER.test(w.value) || BigInt(w.value) >= 1n << 256n) return null;
  if (typeof w.nonce !== "string" || !NUMBER.test(w.nonce) || BigInt(w.nonce) >= 1n << 64n) return null;
  if (typeof w.data !== "string" || !isHex(w.data, { strict: true }) || w.data.length % 2 || size(w.data) > MAX_DATA) return null;
  if (w.operation !== 0 && w.operation !== 1) return null;
  const to = getAddress(w.to);
  // the agent refuses every other delegatecall, so nobody should be asked to sign one
  if (w.operation === 1 && !isAddressEqual(to, MULTISEND_CALL_ONLY)) return null;
  return { to, value: BigInt(w.value), data: w.data.toLowerCase() as Hex, operation: w.operation, nonce: BigInt(w.nonce) };
}

export const isSignature = (x: unknown): x is Hex => typeof x === "string" && /^0x[0-9a-fA-F]{130}$/.test(x);

// ---------------------------------------------------------------- proving a new key works

/** the pairing code in a "prove this key" link: 128 random bits, so nobody else can add a key to the list */
export const isPairCode = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{32}$/.test(x);

export const keyMessage = (mainWallet: Address, key: Address) =>
  [
    "I hold this wallet and will co-sign for the Simp Cult treasury.",
    "",
    `This wallet: ${getAddress(key)}`,
    `Main wallet: ${getAddress(mainWallet)}`,
    "",
    "This is only a message. It moves nothing and allows nothing.",
  ].join("\n");

export async function provesKey(mainWallet: Address, key: Address, signature: Hex): Promise<boolean> {
  if (isAddressEqual(mainWallet, key) || isAddressEqual(key, zeroAddress)) return false;
  try {
    return isAddressEqual(await recoverMessageAddress({ message: keyMessage(mainWallet, key), signature }), key);
  } catch {
    return false;
  }
}

/** taking a waiting transaction off the list */
export const removeMessage = (hash: Hex) =>
  `Take this waiting transaction off the Simp Cult treasury list.\n\n${hash}\n\nThis is only a message. It moves nothing.`;

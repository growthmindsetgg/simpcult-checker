import {
  concat,
  encodeFunctionData,
  encodePacked,
  hashTypedData,
  isAddressEqual,
  recoverTypedDataAddress,
  size,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { CHAIN_ID } from "@/lib/config";
import { multiSendAbi } from "./abi";

/** Official Safe v1.4.1 on Monad, the same code as on Ethereum (see contracts/src/treasury/ISafe.sol) */
export const MULTISEND_CALL_ONLY = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2" as Address;
export const GUARD_SLOT = "0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8" as Hex;

export type Call = { to: Address; value: bigint; data: Hex };

/**
 * One treasury transaction. `operation` 1 is a delegatecall, which the agent allows only to Safe's
 * own MultiSendCallOnly (a list of plain calls that all work or all fail). The gas and refund fields
 * a Safe also has are always zero here; the agent refuses anything else.
 */
export type SafeTx = Call & { operation: 0 | 1; nonce: bigint };

const TYPES = {
  SafeTx: [
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
    { name: "operation", type: "uint8" },
    { name: "safeTxGas", type: "uint256" },
    { name: "baseGas", type: "uint256" },
    { name: "gasPrice", type: "uint256" },
    { name: "gasToken", type: "address" },
    { name: "refundReceiver", type: "address" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

/** what a signer's wallet shows and signs */
export function safeTypedData(treasury: Address, tx: SafeTx) {
  return {
    domain: { chainId: CHAIN_ID, verifyingContract: treasury },
    types: TYPES,
    primaryType: "SafeTx",
    message: {
      to: tx.to,
      value: tx.value,
      data: tx.data,
      operation: tx.operation,
      safeTxGas: 0n,
      baseGas: 0n,
      gasPrice: 0n,
      gasToken: zeroAddress,
      refundReceiver: zeroAddress,
      nonce: tx.nonce,
    },
  } as const;
}

export const safeTxHash = (treasury: Address, tx: SafeTx): Hex => hashTypedData(safeTypedData(treasury, tx));

/** who made this signature over the transaction (any other text or number gives some other address) */
export const safeTxSigner = (treasury: Address, tx: SafeTx, signature: Hex): Promise<Address> =>
  recoverTypedDataAddress({ ...safeTypedData(treasury, tx), signature });

/** one call stays a plain call; several become one all-or-nothing batch */
export function toSafeTx(calls: Call[], nonce: bigint): SafeTx {
  if (!calls.length) throw new Error("nothing to do");
  if (calls.length === 1) return { ...calls[0], operation: 0, nonce };
  const packed = concat(
    calls.map((c) =>
      encodePacked(["uint8", "address", "uint256", "uint256", "bytes"], [0, c.to, c.value, BigInt(size(c.data)), c.data]),
    ),
  );
  return {
    to: MULTISEND_CALL_ONLY,
    value: 0n,
    data: encodeFunctionData({ abi: multiSendAbi, functionName: "multiSend", args: [packed] }),
    operation: 1,
    nonce,
  };
}

export type Signed = { signer: Address; signature: Hex };

/**
 * The two signatures in the form a Safe wants: 65 bytes each, lowest address first. One is always the
 * main wallet's, the other any other signer's, or one of `able` (see coSigners) when given. The sender
 * counts for nothing: the agent takes real key signatures only, also from the wallet that sends.
 * Null while one is missing.
 */
export function packSignatures(t: { mainWallet: Address; owners: readonly Address[] }, signed: Signed[], able?: readonly Address[]): Hex | null {
  const by = (who: (signer: Address) => boolean) => signed.find((s) => who(s.signer) && t.owners.some((o) => isAddressEqual(o, s.signer)));
  const main = by((x) => isAddressEqual(x, t.mainWallet));
  const other = by((x) => !isAddressEqual(x, t.mainWallet) && (!able || able.some((a) => isAddressEqual(a, x))));
  if (!main || !other) return null;
  const pair = BigInt(main.signer) < BigInt(other.signer) ? [main, other] : [other, main];
  return concat(pair.map((s) => canonical(s.signature))).toLowerCase() as Hex;
}

/** some wallets end a signature with 0 or 1 where a Safe expects 27 or 28 */
export function canonical(signature: Hex): Hex {
  if (size(signature) !== 65) throw new Error("not a wallet signature");
  const v = Number(`0x${signature.slice(-2)}`);
  if (v === 27 || v === 28) return signature;
  if (v === 0 || v === 1) return `${signature.slice(0, -2)}${toHex(v + 27).slice(2)}` as Hex;
  throw new Error("not a wallet signature");
}

import { encodeFunctionData, decodeFunctionResult, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { COINS, EXCHANGE, type Coin } from "./dirol";
import { REHEARSAL_CODE } from "./rehearsal-code";

const abi = parseAbi(["function run(address coin, uint256 amount, address exchange, bytes swap) returns (uint256 got, uint256 spent, uint256 left)"]);

export type Rehearsal = {
  /** wei of MON that arrived */
  got: bigint;
  /** coins that left */
  spent: bigint;
  /** what the exchange could still take afterwards */
  left: bigint;
  /** gas for the permission and the swap together */
  gas: bigint;
};

/**
 * Plays a swap through on Monad as it stands now, from the visitor's own wallet, without moving
 * anything: the node runs our little program in the wallet's place for one read-only call. Null when
 * the swap would fail. It throws when no node answered, which says nothing about the swap.
 */
export async function rehearse(client: Pick<PublicClient, "call" | "estimateGas">, from: Address, coin: Coin, raw: bigint, swap: Hex): Promise<Rehearsal | null> {
  const call = {
    account: from,
    to: from,
    data: encodeFunctionData({ abi, functionName: "run", args: [COINS[coin].address, raw, EXCHANGE, swap] }),
    stateOverride: [{ address: from, code: REHEARSAL_CODE }],
  };
  try {
    const [{ data }, gas] = await Promise.all([client.call(call), client.estimateGas(call)]);
    if (!data) return null;
    const [got, spent, left] = decodeFunctionResult({ abi, functionName: "run", data });
    return { got, spent, left, gas };
  } catch (e) {
    if (refused(e)) return null;
    throw e;
  }
}

/** the chain said no, as opposed to nobody answering */
const refused = (e: unknown): boolean => {
  for (let x = e as (Error & { code?: number }) | undefined; x instanceof Error; x = x.cause as typeof x) if (x.code === 3 || /revert/i.test(x.name + x.message)) return true;
  return false;
};

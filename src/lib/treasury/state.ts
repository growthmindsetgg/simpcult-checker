import { hexToBigInt, isAddressEqual, pad, type Address, type Hex, type PublicClient } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { guardAbi, nftAbi, safeAbi } from "./abi";
import type { LauncherSettings } from "./launcher";
import { GUARD_SLOT } from "./safe";

/** everything one launch created; none of it can change afterwards */
export type Launch = {
  launcher: Address;
  settings: LauncherSettings;
  treasury: Address;
  guard: Address;
  dao: Address;
  mover: Address;
};

/** how the treasury stands right now */
export type TreasuryState = {
  owners: readonly Address[];
  threshold: number;
  /** how many transactions it has made; the next one carries this number */
  nonce: bigint;
  /** the wallet that has to sign everything, as the agent has it now */
  mainWallet: Address;
  /** false once every signer together has taken the agent off, which is final */
  agentOn: boolean;
  /** the signers that have signed a treasury transaction before, so are known to work */
  tested: readonly Address[];
  /** the treasury owns the NFT contract */
  ownsNft: boolean;
};

export type Client = Pick<PublicClient, "readContract" | "multicall" | "getCode">;

/** the address a storage word holds */
export const addressIn = (word: Hex): Address => pad(`0x${hexToBigInt(word).toString(16)}`, { size: 20 }) as Address;

export async function readTreasury(client: Client, l: Pick<Launch, "treasury" | "guard">): Promise<TreasuryState> {
  const safe = { address: l.treasury, abi: safeAbi } as const;
  const [owners, threshold, nonce, slot, mainWallet, removed, nftOwner] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...safe, functionName: "getOwners" },
      { ...safe, functionName: "getThreshold" },
      { ...safe, functionName: "nonce" },
      { ...safe, functionName: "getStorageAt", args: [BigInt(GUARD_SLOT), 1n] },
      { address: l.guard, abi: guardAbi, functionName: "mainWallet" },
      { address: l.guard, abi: guardAbi, functionName: "removed" },
      { address: NFT_ADDRESS, abi: nftAbi, functionName: "owner" },
    ],
  });
  const signed = await client.multicall({
    allowFailure: false,
    contracts: owners.map((o) => ({ address: l.guard, abi: guardAbi, functionName: "hasSigned", args: [o] }) as const),
  });
  return {
    owners,
    threshold: Number(threshold),
    nonce,
    mainWallet,
    agentOn: isAddressEqual(addressIn(slot), l.guard) && !removed,
    tested: owners.filter((_, i) => signed[i]),
    ownsNft: isAddressEqual(nftOwner, l.treasury),
  };
}

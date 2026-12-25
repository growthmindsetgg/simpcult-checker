import type { PublicClient } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { nftAbi } from "@/lib/treasury/abi";
import { IDS, NFT_BASE } from "./media";

/**
 * The numbers that don't point at their new details yet, every NFT asked by itself. One missing answer
 * fails the whole reading, so an empty list always means all 421.
 */
export async function oldOnes(client: Pick<PublicClient, "multicall">): Promise<number[]> {
  const said = await client.multicall({
    allowFailure: false,
    batchSize: 4096,
    contracts: IDS.map((id) => ({ address: NFT_ADDRESS, abi: nftAbi, functionName: "tokenURI", args: [BigInt(id)] }) as const),
  });
  return IDS.filter((id, i) => said[i] !== `${NFT_BASE}${id}`);
}

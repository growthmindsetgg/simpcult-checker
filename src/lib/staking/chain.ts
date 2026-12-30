import "server-only";
import { parseAbi, type Address } from "viem";
import { publicClient } from "@/lib/server/chain";
import { STAKE_ASSETS, stakingContractOf, type StakeAssetId, type TokenAssetId } from "./config";

/**
 * What the staking contracts say, always read at a finalized block, so nothing is granted for a stake
 * that could still disappear. The contracts are the only source: a balance in a wallet counts for nothing.
 */
export const nftStakingAbi = parseAbi([
  "function stakeOf(address collection, uint256 tokenId) view returns (address staker, uint64 since, uint8 game)",
]);
export const tokenStakingAbi = parseAbi([
  "function since(address account) view returns (uint256)",
  "function entries(address account) view returns (uint256)",
  "function entrySeconds(address account) view returns (uint256)",
]);

/** `since` in ms */
export type NftStake = { staker: string; since: number };
/** `held`: whole entries × seconds up to `at` (ms), so an average can't be faked by staking just before a look */
export type TokenStake = { entries: number; since: number; held: bigint; at: number };
export type StakeChain = {
  nft(asset: StakeAssetId, tokenId: string): Promise<NftStake | null>;
  tokens(asset: TokenAssetId, wallet: string): Promise<TokenStake>;
};

export const stakeChain: StakeChain = {
  async nft(asset, tokenId) {
    const [staker, since] = await publicClient.readContract({
      address: stakingContractOf(asset),
      abi: nftStakingAbi,
      functionName: "stakeOf",
      args: [STAKE_ASSETS[asset].address, BigInt(tokenId)],
      blockTag: "finalized",
    });
    return /^0x0+$/.test(staker) ? null : { staker: staker.toLowerCase(), since: Number(since) * 1000 };
  },
  async tokens(asset, wallet) {
    const block = await publicClient.getBlock({ blockTag: "finalized" });
    const read = (functionName: "since" | "entries" | "entrySeconds") =>
      publicClient.readContract({ address: stakingContractOf(asset), abi: tokenStakingAbi, functionName, args: [wallet as Address], blockNumber: block.number });
    const [since, entries, held] = await Promise.all([read("since"), read("entries"), read("entrySeconds")]);
    return { entries: Number(entries), since: Number(since) * 1000, held, at: Number(block.timestamp) * 1000 };
  },
};

import "server-only";
import { createPublicClient, type Address, parseAbi } from "viem";
import { CHAIN, NFT_ADDRESS, RPC_URL } from "@/lib/config";
import { PUBLIC_SERVERS, servers } from "@/lib/rpc";

export { servers };

/** Server-side RPC. Use a private/paid endpoint here if you have one: it is asked first. */
export const publicClient = createPublicClient({
  chain: CHAIN,
  transport: servers([process.env.MONAD_RPC ?? RPC_URL, ...PUBLIC_SERVERS]),
});

export const erc721Abi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function totalSupply() view returns (uint256)",
  "function name() view returns (string)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
]);

export async function nftBalance(owner: Address): Promise<number> {
  const bal = await publicClient.readContract({
    address: NFT_ADDRESS,
    abi: erc721Abi,
    functionName: "balanceOf",
    args: [owner],
  });
  return Number(bal);
}

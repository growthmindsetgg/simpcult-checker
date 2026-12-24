import "server-only";
import { createPublicClient, fallback, http, type Address, parseAbi } from "viem";
import { CHAIN, IS_TESTNET, NFT_ADDRESS, RPC_URL } from "@/lib/config";

/**
 * Monad's public servers, no key needed. The site's host shares its internet addresses with many other
 * sites, so any one of these turns us away (429) at busy times.
 */
const PUBLIC = [
  "https://rpc.monad.xyz",
  "https://rpc1.monad.xyz",
  "https://rpc3.monad.xyz",
  "https://rpc2.monad.xyz",
  "https://rpc-mainnet.monadinfra.com",
];

/** asks the first server; when it is busy, broken or slow, the next. A revert is an answer, not a failure. */
export const servers = (urls: readonly string[]) =>
  fallback(
    [...new Set(urls)].map((url) => http(url, { batch: true, timeout: 5000 })),
    { retryCount: 1, retryDelay: 300 },
  );

/** Server-side RPC. Use a private/paid endpoint here if you have one: it is asked first. */
export const publicClient = createPublicClient({
  chain: CHAIN,
  transport: servers([process.env.MONAD_RPC ?? RPC_URL, ...(IS_TESTNET ? [] : PUBLIC)]),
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

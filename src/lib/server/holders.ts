import "server-only";
import { getAddress, multicall3Abi, parseAbi, type Address } from "viem";
import { CHAIN, NFT_ADDRESS } from "@/lib/config";
import { ownerMap, SKIP_OWNERS } from "@/lib/points/chain";
import { publicClient } from "./chain";
import { currentLaunch } from "./treasury";

/**
 * MON held by every Simp Cult holder and by the treasury, read from Monad in one call and kept for
 * half a minute, so a full page of visitors costs the chain two reads a minute. (DeBank has no free
 * feed and can't be shown inside another page, so the numbers are ours and each row links to DeBank.)
 */
export type Holding = { wallet: Address; mon: string; nfts: number };
/** `owner`: the team wallet, while it still owns the NFT contract (afterwards that is the treasury) */
export type Holdings = { at: number; owner: Address | null; treasury: Holding | null; holders: Holding[] };

const KEEP = 30_000;
let last: Holdings | null = null;
let busy: Promise<Holdings> | null = null;

async function read(): Promise<Holdings> {
  const [owners, launch, owner] = await Promise.all([
    ownerMap(),
    currentLaunch().catch(() => null),
    publicClient.readContract({ address: NFT_ADDRESS, abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" }).catch(() => null),
  ]);
  const treasury = launch?.treasury ?? null;
  const wallets = Object.keys(owners).filter((a) => !SKIP_OWNERS.has(a)).map((a) => getAddress(a));
  if (treasury && !wallets.includes(getAddress(treasury))) wallets.push(getAddress(treasury));
  const mon = await publicClient.multicall({
    allowFailure: false,
    contracts: wallets.map((w) => ({ address: CHAIN.contracts.multicall3.address, abi: multicall3Abi, functionName: "getEthBalance", args: [w] }) as const),
  });
  const rows = wallets.map((wallet, i) => ({ wallet, wei: mon[i], nfts: owners[wallet.toLowerCase()]?.length ?? 0 }));
  rows.sort((a, b) => (a.wei === b.wei ? b.nfts - a.nfts : a.wei < b.wei ? 1 : -1));
  const all = rows.map(({ wei, ...r }) => ({ ...r, mon: String(wei) }));
  const own = treasury ? getAddress(treasury) : null;
  return { at: Date.now(), owner, treasury: all.find((r) => r.wallet === own) ?? null, holders: all.filter((r) => r.wallet !== own) };
}

export async function holdings(): Promise<Holdings> {
  if (last && Date.now() - last.at < KEEP) return last;
  busy ??= read().then((h) => (last = h)).finally(() => (busy = null));
  return busy;
}

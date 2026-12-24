import "server-only";
import { decodeFunctionData, isAddressEqual, parseAbiItem, toEventSelector, type Address, type Hex } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { NFT_BASE } from "@/lib/nft/media";
import { readUpdate, type Move } from "@/lib/nft/update";
import { nftAbi, safeAbi } from "@/lib/treasury/abi";
import { publicClient } from "./chain";
import { kv } from "./store";

/** one treasury transaction that changed the collection, as read back from the chain */
export type NftUpdate = { hash: Hex; at: number; base?: string; moves: Move[] };

const KEY = "nft:updates";
const SUCCESS = toEventSelector(parseAbiItem("event ExecutionSuccess(bytes32 indexed txHash, uint256 payment)"));

/** newest first */
export async function nftUpdates(): Promise<NftUpdate[]> {
  const all = (await kv().hgetall<NftUpdate>(KEY)) ?? {};
  return Object.values(all).sort((a, b) => b.at - a.at);
}

type Reader = Pick<typeof publicClient, "getTransaction" | "getTransactionReceipt" | "getBlock">;

/**
 * Write a finished transaction down. Anybody may point at one: only what the chain says about it is
 * kept, and only when the treasury itself ran it.
 */
export async function noteUpdate(treasury: Address, hash: Hex, chain: Reader = publicClient): Promise<NftUpdate | { status: number; error: string }> {
  const [tx, receipt] = await Promise.all([chain.getTransaction({ hash }), chain.getTransactionReceipt({ hash })]).catch(() => [null, null] as const);
  if (!tx || !receipt) return { status: 404, error: "monad doesn’t know that transaction yet. try again in a moment." };
  const no = { status: 400, error: "that transaction didn’t change the nfts from the treasury" };
  const ran = receipt.logs.some((l) => isAddressEqual(l.address, treasury) && l.topics[0] === SUCCESS);
  if (receipt.status !== "success" || !tx.to || !isAddressEqual(tx.to, treasury) || !ran) return no;
  let found: ReturnType<typeof readUpdate>;
  try {
    const f = decodeFunctionData({ abi: safeAbi, data: tx.input });
    if (f.functionName !== "execTransaction") return no;
    const [to, value, data, operation] = f.args;
    found = readUpdate({ to, value, data, operation: operation ? 1 : 0 }, treasury);
  } catch {
    return no;
  }
  if (!found) return no;
  const block = await chain.getBlock({ blockNumber: receipt.blockNumber });
  const update: NftUpdate = { hash, at: Number(block.timestamp) * 1000, ...found };
  await kv().hsetnx(KEY, hash, update);
  return update;
}

// ---------------------------------------------------------------- which artwork the contract shows

const BASE_MS = 60_000;
let known: { at: number; base: string } | undefined;

/** the address the contract puts in front of every number. Throws when Monad doesn't answer and never has. */
export async function artworkBase(): Promise<string> {
  if (known && Date.now() - known.at < BASE_MS) return known.base;
  try {
    const uri = await publicClient.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "tokenURI", args: [4n] });
    known = { at: Date.now(), base: uri.replace(/4$/, "") };
  } catch (e) {
    if (!known) throw e;
  }
  return known!.base;
}

/** does everybody see the new artwork yet? */
export const newArtwork = async () => (await artworkBase()) === NFT_BASE;

/** can the outside world read the new details at the address the contract is going to hold? */
let open: { at: number; ok: boolean } | undefined;
export async function detailsOpen(): Promise<boolean> {
  if (open && Date.now() - open.at < (open.ok ? 5 * BASE_MS : 15_000)) return open.ok;
  const ok = await fetch(`${NFT_BASE}421`, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000) })
    .then(async (r) => r.ok && ((await r.json()) as { name?: string }).name === "Simp Cult #421")
    .catch(() => false);
  open = { at: Date.now(), ok };
  return ok;
}

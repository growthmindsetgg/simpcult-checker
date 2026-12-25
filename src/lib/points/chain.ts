import "server-only";
import { getAddress, parseAbi, type Address } from "viem";
import { publicClient, erc721Abi, nftBalance } from "@/lib/server/chain";
import { NFT_ADDRESS } from "@/lib/config";
import { eligibleMemes, eligibleNfts } from "@/lib/eligible";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "./config";
import { store } from "./store";
import { K } from "./keys";
import { HttpError } from "./http";

export { nftBalance };

/** never real holders: skipped by holding counts and snapshots */
export const SKIP_OWNERS = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

export type Owners = Record<string, number[]>;

/**
 * owner → tokenIds for the whole Simp Cult collection (421 tokens), from ownerOf over the id range, so
 * it works without ERC721Enumerable. It is the whole list or an error: with a part of it, holders would
 * look like they hold nothing. One request (`batchSize: 0`), so no part can go missing on the way.
 */
async function readOwners(): Promise<Owners> {
  const all = POINTS_CONFIG.holding.nftSupply;
  const supply = await publicClient
    .readContract({ address: NFT_ADDRESS, abi: erc721Abi, functionName: "totalSupply" })
    .then(Number, () => all);
  // ids may be 0- or 1-based, and a burned one leaves a gap: ask for every id there can be
  const ids = Array.from({ length: Math.max(supply, all) + 1 }, (_, i) => i);
  const results = await publicClient.multicall({
    allowFailure: true,
    batchSize: 0,
    contracts: ids.map((id) => ({
      address: NFT_ADDRESS,
      abi: erc721Abi,
      functionName: "ownerOf" as const,
      args: [BigInt(id)] as const,
    })),
  });
  const map: Owners = {};
  let found = 0;
  results.forEach((r, i) => {
    if (r.status !== "success") return;
    found++;
    (map[r.result.toLowerCase()] ??= []).push(ids[i]);
  });
  if (found === 0 || found < supply) {
    throw new HttpError(503, `couldn't read every nft owner from monad (${found} of ${supply}). try again in a minute.`, "chain_unavailable");
  }
  // only a copy for the next minute: a database that can't take it is no reason to lose the answer
  await store()
    .set(K.owners(), map, { ex: 60 })
    .catch((e) => console.warn("[points] owners not saved:", (e as Error).message));
  return map;
}

/** a good answer from the chain is shared this long, a failed one is not asked again for this long */
const SHARE_MS = 30_000;
const RETRY_MS = 10_000;

/** per store, so tests start clean: the last question to the chain, running or answered */
const asked = new WeakMap<object, { until: number; map: Promise<Owners> }>();

/**
 * The owners, at most a minute old: from the database, else from the chain, asked once for everybody
 * who waits. `fresh` always asks the chain itself: the nightly count and the snapshots need the list of now.
 */
export async function ownerMap(opts: { fresh?: boolean } = {}): Promise<Owners> {
  if (opts.fresh) return readOwners();
  const db = store();
  const saved = await db.get<Owners>(K.owners());
  if (saved) return saved;
  const last = asked.get(db);
  if (last && Date.now() < last.until) return last.map;
  const q = { until: Date.now() + SHARE_MS, map: readOwners() };
  asked.set(db, q);
  q.map.catch((e) => {
    q.until = Date.now() + RETRY_MS;
    console.warn("[points] owners:", (e as Error).message);
  });
  return q.map;
}

/** tokenIds currently held by `addr` (live-ish: ≤60s cache) */
export async function tokensOf(addr: Address | string): Promise<number[]> {
  const map = await ownerMap();
  return map[addr.toLowerCase()] ?? [];
}

const erc1155Abi = parseAbi(["function balanceOf(address account, uint256 id) view returns (uint256)"]);

/** Monad card balance; 0 while the card contract is unconfigured */
export async function monadCardBalance(addr: Address | string): Promise<number> {
  if (!MONAD_CARD_ENABLED) return 0;
  const c = POINTS_CONFIG.monadCard;
  const owner = getAddress(addr);
  if (c.standard === "erc1155") {
    const b = await publicClient.readContract({
      address: c.address,
      abi: erc1155Abi,
      functionName: "balanceOf",
      args: [owner, c.tokenId],
    });
    return Number(b);
  }
  const b = await publicClient.readContract({
    address: c.address,
    abi: erc721Abi,
    functionName: "balanceOf",
    args: [owner],
  });
  return Number(b);
}

/** ERC-721 and ERC-20 share this selector */
const balanceAbi = parseAbi(["function balanceOf(address owner) view returns (uint256)"]);

/** one balanceOf in the partner check, and the balance that counts as holding the item */
export type PartnerCall = { label: string; address: Address; min: bigint; tokenId?: bigint };

/**
 * The listed items other than Simp Cult (src/lib/eligible.ts, in its order) as balanceOf calls:
 * an NFT counts from 1 (ERC-1155: 1 of any listed token id), a memecoin from `minHolding` whole
 * tokens in base units, so a dust amount never counts. Simp Cult is left out by address: tokensOf
 * already reads it from the owner map.
 */
export function partnerCalls(): PartnerCall[] {
  const simp = NFT_ADDRESS.toLowerCase();
  const out: PartnerCall[] = [];
  for (const n of eligibleNfts()) {
    if (!n.address || n.address.toLowerCase() === simp) continue;
    if (n.standard === "erc1155") {
      for (const id of n.tokenIds ?? []) out.push({ label: n.name, address: n.address, min: BigInt(1), tokenId: BigInt(id) });
    } else {
      out.push({ label: n.name, address: n.address, min: BigInt(1) });
    }
  }
  for (const m of eligibleMemes()) {
    if (!m.address || m.address.toLowerCase() === simp) continue;
    const whole = BigInt(Math.ceil(m.minHolding));
    out.push({ label: `$${m.ticker}`, address: m.address, min: whole * BigInt(10) ** BigInt(m.decimals) });
  }
  return out;
}

export type PartnerRead = {
  /** labels of the items held at or above their minimum (list order, no repeats) */
  held: string[];
  /** reads that failed (a revert, an empty answer, or the RPC itself) */
  failed: { label: string; address: string; error: string }[];
};

const errText = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string } | undefined;
  return String(x?.shortMessage ?? x?.message ?? e).split("\n")[0].slice(0, 160);
};

/**
 * ONE multicall (Multicall3 `aggregate3`, a single eth_call: `batchSize: 0` keeps viem from
 * splitting it) over every partner call, allowFailure: a failed item comes back as a failure, a
 * failed RPC as every item failing. The caller (eligibility.ts) caches and decides.
 */
export async function readPartnerHoldings(addr: Address | string, calls: PartnerCall[] = partnerCalls()): Promise<PartnerRead> {
  if (calls.length === 0) return { held: [], failed: [] };
  const owner = getAddress(addr);
  const results = await publicClient.multicall({
    allowFailure: true,
    batchSize: 0,
    contracts: calls.map((c) =>
      c.tokenId === undefined
        ? ({ address: c.address, abi: balanceAbi, functionName: "balanceOf", args: [owner] } as const)
        : ({ address: c.address, abi: erc1155Abi, functionName: "balanceOf", args: [owner, c.tokenId] } as const),
    ),
  });
  const held: string[] = [];
  const failed: PartnerRead["failed"] = [];
  calls.forEach((c, i) => {
    const r = results[i];
    if (!r || r.status !== "success") {
      failed.push({ label: c.label, address: c.address, error: errText(r?.error ?? "no result") });
      return;
    }
    if (typeof r.result === "bigint" && r.result >= c.min && !held.includes(c.label)) held.push(c.label);
  });
  return { held, failed };
}

/**
 * Did `addr` own any of `tokenIds` at the latest block at least `minAgeMs`
 * old? One historical multicall (Monad's public RPC serves eth_call at past
 * blocks; log scans are capped at ~100 blocks, so Transfer history is out).
 * The block is found by estimating from the recent block time, then checked
 * by its timestamp. Returns the tokenIds owned then.
 */
export async function ownedAtAge(addr: string, tokenIds: number[], minAgeMs: number): Promise<number[]> {
  if (tokenIds.length === 0) return [];
  const latest = await publicClient.getBlock();
  const recent = await publicClient.getBlock({ blockNumber: latest.number - BigInt(1000) });
  const msPerBlock = Math.max(50, (Number(latest.timestamp - recent.timestamp) * 1000) / 1000);
  const cutoffSec = BigInt(Math.floor((Date.now() - minAgeMs) / 1000));
  let back = BigInt(Math.ceil((minAgeMs * 1.05) / msPerBlock) + 10);
  let block = await publicClient.getBlock({ blockNumber: latest.number - back });
  for (let i = 0; i < 3 && block.timestamp > cutoffSec; i++) {
    back = back * BigInt(2);
    block = await publicClient.getBlock({ blockNumber: latest.number - back });
  }
  if (block.timestamp > cutoffSec) return [];
  const results = await publicClient.multicall({
    allowFailure: true,
    blockNumber: block.number,
    contracts: tokenIds.map((id) => ({
      address: NFT_ADDRESS,
      abi: erc721Abi,
      functionName: "ownerOf" as const,
      args: [BigInt(id)] as const,
    })),
  });
  const a = addr.toLowerCase();
  return tokenIds.filter((_, i) => {
    const r = results[i];
    return r.status === "success" && String(r.result).toLowerCase() === a;
  });
}

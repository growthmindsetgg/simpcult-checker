import { decodeFunctionData, isAddressEqual, type Address } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { nftAbi } from "@/lib/treasury/abi";
import { parseAddress, sendNft, setArtwork, splitBatch } from "@/lib/treasury/actions";
import type { Call, SafeTx } from "@/lib/treasury/safe";
import { IDS, NFT_BASE } from "./media";

/**
 * NFTs handed out in one transaction. A waiting transaction may carry 8 KB (treasury/wire.ts), and each
 * NFT takes 185 bytes of it.
 */
export const MOST_MOVES = 35;

/** the treasury keeps this many NFTs for collaborations */
export const KEEP = 50;

export type Move = { id: number; to: Address };

/**
 * "12 0x…" on each line: which NFT goes to which wallet. `held` is what the treasury has now, `taken`
 * what the same transaction gives away already, `listed` what a waiting one does.
 */
export function readMoves(text: string, held: readonly number[], treasury: Address, taken: readonly number[] = [], listed: readonly number[] = []): { moves: Move[]; problems: string[] } {
  const moves: Move[] = [];
  const problems: string[] = [];
  const seen = new Set(taken);
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const wrong = (why: string) => problems.push(`Line ${i + 1}: ${why}`);
    const m = /^#?(\d{1,4})[\s,;:]+(\S+)$/.exec(line);
    if (!m) return wrong("write the NFT’s number, a space, and the wallet.");
    const id = Number(m[1]);
    const to = parseAddress(m[2]);
    if (!IDS.includes(id)) return wrong(`there is no #${id}.`);
    if (!to) return wrong("that isn’t a full wallet address. Copy it again.");
    if (isAddressEqual(to, treasury) || isAddressEqual(to, NFT_ADDRESS)) return wrong("that address is Simp Cult’s own, not somebody’s wallet.");
    if (seen.has(id)) return wrong(`#${id} is in this transaction already.`);
    if (listed.includes(id)) return wrong(`#${id} is in a waiting transaction already.`);
    if (!held.includes(id)) return wrong(`#${id} isn’t in the treasury.`);
    seen.add(id);
    moves.push({ id, to });
  });
  return { moves, problems };
}

/** the calls of one update: the new artwork first, then every NFT to its new owner */
export const updateCalls = (treasury: Address, artwork: boolean, moves: readonly Move[]): Call[] => [
  ...(artwork ? [setArtwork(NFT_ADDRESS, NFT_BASE)] : []),
  ...moves.map((m) => sendNft(NFT_ADDRESS, treasury, m.to, BigInt(m.id))),
];

/** what a treasury transaction changed about the collection; null when nothing */
export function readUpdate(tx: Pick<SafeTx, "to" | "value" | "data" | "operation">, treasury: Address): { base?: string; moves: Move[] } | null {
  let base: string | undefined;
  const moves: Move[] = [];
  for (const c of (tx.operation ? splitBatch(tx.data) : [tx]) ?? []) {
    if (!isAddressEqual(c.to, NFT_ADDRESS)) continue;
    try {
      const f = decodeFunctionData({ abi: nftAbi, data: c.data });
      if (f.functionName === "setBaseURI") base = f.args[0];
      if (f.functionName === "safeTransferFrom" && isAddressEqual(f.args[0], treasury)) moves.push({ id: Number(f.args[2]), to: f.args[1] });
    } catch {
      // another function of the contract
    }
  }
  return base === undefined && !moves.length ? null : { ...(base !== undefined && { base }), moves };
}

/**
 * What the waiting transactions do to the collection, in the order they run: from the artwork that is on now
 * (`on`) to the one after all of them (`base`), and the NFTs they give away. The page plans from this, so a
 * change that waits already is never prepared a second time. A copy changes nothing any more or can't run.
 */
export function planned<W extends { tx: SafeTx }>(on: string, waiting: readonly W[], treasury: Address, held?: readonly number[]) {
  const plan: { base: string; ids: number[]; next?: W; copies: W[] } = { base: on, ids: [], copies: [] };
  for (const w of [...waiting].sort((a, b) => Number(a.tx.nonce - b.tx.nonce))) {
    const u = readUpdate(w.tx, treasury);
    if (!u) continue;
    const base = u.base ?? plan.base;
    if (base === plan.base && u.moves.every((m) => plan.ids.includes(m.id) || held?.includes(m.id) === false)) {
      plan.copies.push(w);
      continue;
    }
    plan.next ??= w;
    plan.base = base;
    plan.ids.push(...u.moves.map((m) => m.id));
  }
  return plan;
}

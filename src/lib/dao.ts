"use client";

import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData, getAddress, isAddressEqual, type Address, type ContractFunctionArgs, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { oneLine } from "@/components/dao/words";
import { NFT_ADDRESS, short } from "@/lib/config";
import { nftAbi, safeAbi } from "@/lib/treasury/abi";
import { cleanText } from "@/lib/text";
import { compareVotes, KIND, marks, type Context, type DaoAction, type Line } from "@/lib/treasury/actions";
import { checkTx } from "@/lib/treasury/check";
import { useMonad, useSigner } from "@/lib/treasury/hooks";
import type { SafeTx } from "@/lib/treasury/safe";
import { listed, type Token } from "@/lib/treasury/tokens";

/** the contract's fixed rules (contracts/src/SimpDAO.sol), for the text on the pages */
export const RULES = { quorum: 11, votingDays: 3, carryOutDays: 30, title: 120, description: 4000 } as const;

/** the contract's own numbering */
export const STATE = { active: 0, passed: 1, defeated: 2, canceled: 3, executed: 4, expired: 5 } as const;

export type Proposal = {
  id: number;
  proposer: Address;
  start: number;
  end: number;
  forVotes: number;
  againstVotes: number;
  /** when the treasury marked it as carried out, 0 if it hasn't */
  executedAt: number;
  action: DaoAction;
  title: string;
  description: string;
  state: number;
};

type Raw = {
  proposer: Address;
  start: bigint;
  end: bigint;
  forVotes: number;
  againstVotes: number;
  executedAt: bigint;
  action: DaoAction;
  title: string;
  description: string;
};

const fromChain = (id: number, p: Raw, state: number): Proposal => ({
  id,
  proposer: p.proposer,
  start: Number(p.start),
  end: Number(p.end),
  forVotes: p.forVotes,
  againstVotes: p.againstVotes,
  executedAt: Number(p.executedAt),
  action: p.action,
  title: oneLine(p.title) || "Untitled",
  description: cleanText(p.description),
  state,
});

/** proposals read in one call; ten of the longest possible ones still fit in it easily */
const PAGE = 10;

/** the ten proposals up to number `from`, newest first */
async function readPage(client: PublicClient, dao: Address, from: number): Promise<Proposal[]> {
  const [list, states] = await client.readContract({ address: dao, abi: simpDaoAbi, functionName: "getProposals", args: [BigInt(from), BigInt(PAGE)] });
  return list.map((p, i) => fromChain(from - i, p, states[i]));
}

/** the newest proposals first, at most `limit` of them, and how many there are in all */
export function useProposals(dao: Address | null, limit = 30) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "list", limit],
    enabled: !!dao,
    refetchInterval: 20_000,
    placeholderData: (before) => before,
    queryFn: async () => {
      const total = Number(await client.readContract({ address: dao!, abi: simpDaoAbi, functionName: "proposalCount" }));
      const starts: number[] = [];
      for (let from = total; from > 0 && total - from < limit; from -= PAGE) starts.push(from);
      const pages = await Promise.all(starts.map((from) => readPage(client, dao!, from)));
      return { total, list: pages.flat() };
    },
  });
}

/** every vote that passed and can still be carried out, however many proposals came after it */
export function usePassed(dao: Address) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "passed"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [total, { timestamp }] = await Promise.all([
        client.readContract({ address: dao, abi: simpDaoAbi, functionName: "proposalCount" }),
        client.getBlock(),
      ]);
      const tooOld = Number(timestamp) - RULES.carryOutDays * 86_400;
      const passed: Proposal[] = [];
      for (let from = Number(total); from > 0; from -= 4 * PAGE) {
        const starts = [0, 1, 2, 3].map((k) => from - k * PAGE).filter((n) => n > 0);
        const list = (await Promise.all(starts.map((n) => readPage(client, dao, n)))).flat();
        passed.push(...list.filter((p) => p.state === STATE.passed));
        // all votes run equally long, so everything before this one ended even earlier
        if (list[list.length - 1].end < tooOld) break;
      }
      return passed;
    },
  });
}

/**
 * For a treasury transaction that marks votes as carried out: is it what those votes decided, all of it
 * and nothing more? No lines for any other transaction.
 */
export function useVoteLines(tx: SafeTx, c: Context): { lines: Line[]; checking: boolean } {
  const client = useMonad();
  const { ids } = marks(tx, c.dao);
  const { data, error } = useQuery({
    queryKey: ["dao", c.dao, "decided", ids.join()],
    enabled: ids.length > 0,
    // what a proposal decides can never change
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.status === "error" ? 10_000 : false),
    queryFn: () =>
      Promise.all(
        ids.map(async (id) => {
          const [p] = await client.readContract({ address: c.dao!, abi: simpDaoAbi, functionName: "getProposal", args: [id] });
          return p.action as DaoAction;
        }),
      ),
  });
  if (!ids.length) return { lines: [], checking: false };
  return { lines: data || error ? compareVotes(tx, c, data ?? []) : [], checking: !data && !error };
}

/** what the chain told the page's server, and when: the browser starts from it instead of from nothing */
export type First<T> = { raw: T; at: number };

export function useProposal(dao: Address | null, id: number, first?: First<readonly [Raw, number]>) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "one", id],
    enabled: !!dao,
    initialData: first && (() => fromChain(id, ...first.raw)),
    initialDataUpdatedAt: first?.at,
    refetchInterval: 15_000,
    queryFn: async () => {
      const [p, state] = await client.readContract({ address: dao!, abi: simpDaoAbi, functionName: "getProposal", args: [BigInt(id)] });
      return fromChain(id, p, state);
    },
  });
}

/** the treasury this DAO decides about; it can never change */
export function useDaoTreasury(dao: Address | null) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "treasury"],
    enabled: !!dao,
    staleTime: Infinity,
    queryFn: () => client.readContract({ address: dao!, abi: simpDaoAbi, functionName: "treasury" }),
  }).data;
}

/** who voted what, in the order the votes came in */
export function useVoters(dao: Address, id: number, total: number) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "voters", id, total],
    enabled: total > 0,
    refetchInterval: (q) => (q.state.status === "error" ? 10_000 : false),
    placeholderData: (before) => before,
    queryFn: async () => {
      const size = 200;
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(total / size) }, async (_, i) => {
          const [voters, support] = await client.readContract({
            address: dao,
            abi: simpDaoAbi,
            functionName: "getVotes",
            args: [BigInt(id), BigInt(i * size), BigInt(size)],
          });
          return voters.map((voter, k) => ({ voter, support: support[k] }));
        }),
      );
      return pages.flat();
    },
  });
}

/**
 * Whether proposals that send something from the treasury are offered here: only to the wallets that hold
 * a treasury key and to the site's admin. It decides what the form shows; what keeps the treasury safe is
 * that nothing leaves it without two signatures.
 */
export function useMaySend(treasury: Address): boolean {
  const { address } = useAccount();
  const client = useMonad();
  const { data: owners } = useQuery({
    queryKey: ["treasury", treasury, "owners"],
    staleTime: 60_000,
    queryFn: () => client.readContract({ address: treasury, abi: safeAbi, functionName: "getOwners" }),
  });
  const { data: admin } = useQuery({
    queryKey: ["dao", "admin", address],
    staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch("/api/admin/role");
      return r.ok && ((await r.json()) as { admin: boolean }).admin === true;
    },
  });
  return !!admin || (!!address && !!owners?.some((o) => isAddressEqual(o, address)));
}

/** the numbers of the Simp Cult NFTs in the connected wallet (from our server, up to a minute old) */
export function useMyTokens() {
  const { address } = useAccount();
  return useQuery({
    queryKey: ["myTokens", address],
    enabled: !!address,
    queryFn: async () => {
      const r = await fetch(`/api/dao/tokens?address=${address}`);
      if (!r.ok) throw new Error("Couldn't look up your NFTs.");
      return ((await r.json()) as { tokenIds: number[] }).tokenIds;
    },
    staleTime: 30_000,
  });
}

/**
 * How the connected wallet stands in one vote: what it voted (0 not yet, 1 against, 2 for), and an NFT it
 * may vote with. That has to be one it has held since before voting opened, so an NFT votes only once.
 * Works for the polls contract too (voteOf there is the number of the answer, counted from 1).
 */
export function useMyVote(dao: Address, p: { id: number; start: number } | undefined) {
  const { address } = useAccount();
  const client = useMonad();
  const { data: tokens, error } = useMyTokens();
  const q = useQuery({
    queryKey: ["dao", dao, "mine", p?.id, address, tokens],
    enabled: !!p && !!address && !!tokens,
    queryFn: async () => {
      const [voted, held] = await Promise.all([
        client.readContract({ address: dao, abi: simpDaoAbi, functionName: "voteOf", args: [BigInt(p!.id), address!] }),
        client.multicall({
          allowFailure: false,
          contracts: tokens!.map((t) => ({ address: NFT_ADDRESS, abi: nftAbi, functionName: "explicitOwnershipOf", args: [BigInt(t)] }) as const),
        }),
      ]);
      const mine = held.map((o, i) => ({ id: tokens![i], ...o })).filter((o) => isAddressEqual(o.addr, address!) && !o.burned);
      return { voted: Number(voted), holds: mine.length, token: mine.find((o) => Number(o.startTimestamp) < p!.start)?.id ?? null };
    },
  });
  return { data: q.data, error: error ?? q.error };
}

/** an NFT the connected wallet can open a proposal with now, or when it can open the next one (the polls contract counts its own) */
export function useMyProposal(dao: Address) {
  const { address } = useAccount();
  const client = useMonad();
  const { data: tokens } = useMyTokens();
  return useQuery({
    queryKey: ["dao", dao, "canPropose", address, tokens],
    enabled: !!address && !!tokens?.length,
    queryFn: async () => {
      const at = { address: dao, abi: simpDaoAbi } as const;
      const [wallet, each] = await Promise.all([
        client.readContract({ ...at, functionName: "walletCanProposeAt", args: [address!] }),
        client.multicall({
          allowFailure: false,
          contracts: tokens!.map((t) => ({ ...at, functionName: "tokenCanProposeAt", args: [BigInt(t)] }) as const),
        }),
      ]);
      const first = each.reduce((best, t, i) => (t < each[best] ? i : best), 0);
      return { token: tokens![first], from: Math.max(Number(wallet), Number(each[first])) };
    },
  }).data;
}

type Write = "propose" | "castVote" | "cancel";

/** send something to one of the vote contracts from the connected wallet, after trying it on the live chain first */
export function useCheckedTx(contract: Address) {
  const signer = useSigner();
  return async (data: Hex, onHash?: (hash: Hex) => void): Promise<TransactionReceipt> => {
    if (!signer.address) throw new Error("Connect your wallet first.");
    const tx = { to: getAddress(contract), data };
    const checked = await checkTx(signer.client, signer.address, tx);
    if (!checked.ok) throw new Error(checked.why);
    const receipt = await signer.send(tx, checked.gas, onHash);
    await signer.refresh();
    return receipt;
  };
}

export function useDaoTx(dao: Address) {
  const send = useCheckedTx(dao);
  return <F extends Write>(functionName: F, args: ContractFunctionArgs<typeof simpDaoAbi, "nonpayable", F>, onHash?: (hash: Hex) => void) =>
    send(encodeFunctionData({ abi: simpDaoAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]), onHash);
}

/** what happens if it passes, in one line */
export function actionLine(a: DaoAction, token?: Token | null, amount?: string): string {
  const to = short(a.to);
  if (a.kind === KIND.mon) return `Send ${amount} MON to ${to}`;
  if (a.kind === KIND.token) {
    if (!token) return `Send a token to ${to}`;
    return listed(a.target) ? `Send ${amount} ${token.symbol} to ${to}` : `Send ${amount} “${token.symbol}” (a token that is not on our list) to ${to}`;
  }
  if (a.kind === KIND.nft) return `Send ${isAddressEqual(a.target, NFT_ADDRESS) ? "Simp Cult" : "NFT"} #${a.amount} to ${to}`;
  if (a.kind === KIND.artwork) return "Change the images of all NFTs";
  return "A decision only, nothing moves";
}

/** why a vote that is over didn't pass */
export const whyDefeated = (p: Proposal) =>
  p.forVotes + p.againstVotes < RULES.quorum
    ? `Only ${p.forVotes + p.againstVotes} of the ${RULES.quorum} votes it needed came in.`
    : "It needed more votes For than Against.";

const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const TIME = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

/** 28 Dec 2026, 14:05 in the reader's own time; `zone` adds which one that is, `timeZone` asks for another */
export const fmtDate = (t: number, zone = false, timeZone?: string) =>
  new Date(t * 1000).toLocaleString("en-GB", { ...DAY, ...TIME, timeZone, ...(zone && { timeZoneName: "short" as const }) });
/** 28 Dec 2026 */
export const fmtDay = (t: number) => new Date(t * 1000).toLocaleDateString("en-GB", DAY);

export function timeLeft(end: number, now = Date.now() / 1000) {
  const s = Math.max(0, end - now);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h left`;
  if (h) return `${h}h ${m}m left`;
  return `${m}m left`;
}

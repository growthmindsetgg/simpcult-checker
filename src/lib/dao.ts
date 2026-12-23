"use client";

import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData, getAddress, isAddressEqual, type Address, type ContractFunctionArgs, type Hex, type TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { NFT_ADDRESS, short } from "@/lib/config";
import { nftAbi } from "@/lib/treasury/abi";
import { KIND, type DaoAction } from "@/lib/treasury/actions";
import { checkTx } from "@/lib/treasury/check";
import { useMonad, useSigner } from "@/lib/treasury/hooks";
import type { Token } from "@/lib/treasury/tokens";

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
  title: p.title,
  description: p.description,
  state,
});

/** proposals read in one call; ten of the longest possible ones still fit in it easily */
const PAGE = 10;

/** the newest proposals first, at most `limit` of them, and how many there are in all */
export function useProposals(dao: Address | null, limit = 30) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "list", limit],
    enabled: !!dao,
    refetchInterval: 20_000,
    placeholderData: (before) => before,
    queryFn: async () => {
      const at = { address: dao!, abi: simpDaoAbi } as const;
      const total = Number(await client.readContract({ ...at, functionName: "proposalCount" }));
      const starts: number[] = [];
      for (let from = total; from > 0 && total - from < limit; from -= PAGE) starts.push(from);
      const pages = await Promise.all(
        starts.map(async (from) => {
          const [list, states] = await client.readContract({ ...at, functionName: "getProposals", args: [BigInt(from), BigInt(PAGE)] });
          return list.map((p, i) => fromChain(from - i, p, states[i]));
        }),
      );
      return { total, list: pages.flat() };
    },
  });
}

export function useProposal(dao: Address | null, id: number) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", dao, "one", id],
    enabled: !!dao,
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

/** an NFT the connected wallet can open a proposal with now, or when it can open the next one */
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

/** send something to the DAO from the connected wallet, after trying it on the live chain first */
export function useDaoTx(dao: Address) {
  const signer = useSigner();
  return async <F extends Write>(
    functionName: F,
    args: ContractFunctionArgs<typeof simpDaoAbi, "nonpayable", F>,
    onHash?: (hash: Hex) => void,
  ): Promise<TransactionReceipt> => {
    if (!signer.address) throw new Error("Connect your wallet first.");
    const tx = { to: getAddress(dao), data: encodeFunctionData({ abi: simpDaoAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]) };
    const checked = await checkTx(signer.client, signer.address, tx);
    if (!checked.ok) throw new Error(checked.why);
    const receipt = await signer.send(tx, checked.gas, onHash);
    await signer.refresh();
    return receipt;
  };
}

/** what happens if it passes, in one line */
export function actionLine(a: DaoAction, token?: Token | null, amount?: string): string {
  const to = short(a.to);
  if (a.kind === KIND.mon) return `Send ${amount} MON to ${to}`;
  if (a.kind === KIND.token) return token ? `Send ${amount} ${token.symbol} to ${to}` : `Send a token to ${to}`;
  if (a.kind === KIND.nft) return `Send ${isAddressEqual(a.target, NFT_ADDRESS) ? "Simp Cult" : "NFT"} #${a.amount} to ${to}`;
  if (a.kind === KIND.artwork) return "Change the images of all NFTs";
  return "A decision only, nothing moves";
}

/** why a vote that is over didn't pass */
export const whyDefeated = (p: Proposal) =>
  p.forVotes + p.againstVotes < RULES.quorum
    ? `Only ${p.forVotes + p.againstVotes} of the ${RULES.quorum} votes it needed came in.`
    : "It needed more votes For than Against.";

export const fmtDate = (t: number) =>
  new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function timeLeft(end: number, now = Date.now() / 1000) {
  const s = Math.max(0, end - now);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h left`;
  if (h) return `${h}h ${m}m left`;
  return `${m}m left`;
}

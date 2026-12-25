"use client";

import { useQuery } from "@tanstack/react-query";
import { BaseError, ContractFunctionZeroDataError, encodeFunctionData, type Address, type ContractFunctionArgs, type Hex } from "viem";
import { simpPollsAbi } from "@/lib/abi/simpPolls";
import { oneLine } from "@/components/dao/words";
import { useCheckedTx, type First } from "@/lib/dao";
import { answerNames, POLL_STATE, type Poll } from "@/lib/poll-rules";
import { cleanText } from "@/lib/text";
import { useMonad } from "@/lib/treasury/hooks";

type Raw = {
  proposer: Address;
  start: bigint;
  end: bigint;
  state: number;
  total: bigint;
  winner: bigint;
  counts: readonly number[];
  title: string;
  description: string;
  options: readonly string[];
};

function fromChain(id: number, p: Raw): Poll {
  const names = answerNames(p.options);
  return {
    id,
    proposer: p.proposer,
    start: Number(p.start),
    end: Number(p.end),
    state: p.state,
    title: oneLine(p.title) || "Untitled",
    description: cleanText(p.description),
    answers: names.map((name, i) => ({ name, votes: p.counts[i] })),
    total: Number(p.total),
    winner: p.state === POLL_STATE.decided ? Number(p.winner) : null,
  };
}

const PAGE = 10;

/** the newest polls first, at most `limit`, and how many there are; null while the contract isn't on Monad yet */
export function usePolls(polls: Address | null, limit = 30) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", polls, "list", limit],
    enabled: !!polls,
    refetchInterval: 20_000,
    placeholderData: (before) => before,
    queryFn: async () => {
      const at = { address: polls!, abi: simpPollsAbi } as const;
      const total = await client.readContract({ ...at, functionName: "pollCount" }).then(Number, (e) => {
        // an empty answer is what an address without a contract gives
        if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionZeroDataError)) return null;
        throw e;
      });
      if (total === null) return null;
      const starts: number[] = [];
      for (let from = total; from > 0 && total - from < limit; from -= PAGE) starts.push(from);
      const pages = await Promise.all(
        starts.map(async (from) => (await client.readContract({ ...at, functionName: "getPolls", args: [BigInt(from), BigInt(PAGE)] })).map((p, i) => fromChain(from - i, p))),
      );
      return { total, list: pages.flat() };
    },
  });
}

export function usePoll(polls: Address | null, id: number, first?: First<Raw>) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", polls, "one", id],
    enabled: !!polls,
    initialData: first && (() => fromChain(id, first.raw)),
    initialDataUpdatedAt: first?.at,
    refetchInterval: 15_000,
    queryFn: async () => fromChain(id, await client.readContract({ address: polls!, abi: simpPollsAbi, functionName: "getPoll", args: [BigInt(id)] })),
  });
}

/** who picked which answer (by its number), in the order the votes came in */
export function usePollVoters(polls: Address, id: number, total: number) {
  const client = useMonad();
  return useQuery({
    queryKey: ["dao", polls, "voters", id, total],
    enabled: total > 0,
    refetchInterval: (q) => (q.state.status === "error" ? 10_000 : false),
    placeholderData: (before) => before,
    queryFn: async () => {
      const size = 200;
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(total / size) }, async (_, i) => {
          const [voters, options] = await client.readContract({ address: polls, abi: simpPollsAbi, functionName: "getVotes", args: [BigInt(id), BigInt(i * size), BigInt(size)] });
          return voters.map((voter, k) => ({ voter, answer: options[k] }));
        }),
      );
      return pages.flat();
    },
  });
}

export function usePollTx(polls: Address) {
  const send = useCheckedTx(polls);
  return <F extends "open" | "vote" | "cancel">(functionName: F, args: ContractFunctionArgs<typeof simpPollsAbi, "nonpayable", F>, onHash?: (hash: Hex) => void) =>
    send(encodeFunctionData({ abi: simpPollsAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]), onHash);
}

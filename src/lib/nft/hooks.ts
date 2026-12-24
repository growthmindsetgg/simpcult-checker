"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import type { NftUpdate } from "@/lib/server/nftUpdates";
import { nftAbi } from "@/lib/treasury/abi";
import { useMonad } from "@/lib/treasury/hooks";
import { api } from "@/lib/useSession";
import { checkFiles, type Check } from "./check";
import type { NftDetails } from "./media";

/** the address the contract puts in front of every number, straight from the chain */
export function useBase() {
  const client = useMonad();
  return useQuery({
    queryKey: ["nft", "base"],
    refetchInterval: 20_000,
    queryFn: async () => (await client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "tokenURI", args: [4n] })).replace(/4$/, ""),
  });
}

/** which of these wallets never sent anything on Monad: a mistyped address looks like that */
export function useUnused(wallets: Address[]) {
  const client = useMonad();
  return useQuery({
    queryKey: ["nft", "unused", wallets.join()],
    enabled: wallets.length > 0,
    queryFn: async () => {
      const sent = await Promise.all(wallets.map((address) => client.getTransactionCount({ address })));
      return wallets.filter((_, i) => !sent[i]);
    },
  });
}

export const useUpdates = () =>
  useQuery({ queryKey: ["nft", "updates"], refetchInterval: 60_000, queryFn: () => api<{ updates: NftUpdate[]; open: boolean }>("/api/treasury/nfts") });

/** every NFT's new details, #1 first */
export const useDetails = (enabled: boolean) =>
  useQuery({ queryKey: ["nft", "details"], enabled, staleTime: Infinity, queryFn: () => api<NftDetails[]>("/nft/all") });

/** adds a finished treasury transaction to the record; it can be added by hand later, so a failure stays quiet */
export function useNoteNfts() {
  const queries = useQueryClient();
  return async (hash: string) => {
    try {
      return await api<NftUpdate>("/api/treasury/nfts", { method: "POST", body: JSON.stringify({ hash }) });
    } catch (e) {
      return e as Error;
    } finally {
      await Promise.all([queries.invalidateQueries({ queryKey: ["nft"] }), queries.invalidateQueries({ queryKey: ["holdings", "nfts"] })]);
    }
  };
}

/** goes through all 421 files on this site, the way marketplaces will read them */
export function useFileCheck() {
  const [check, setCheck] = useState<Check | null>(null);
  return { check, run: () => checkFiles(setCheck) };
}

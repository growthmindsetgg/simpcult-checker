"use client";

import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData, isAddressEqual, type Address } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { clean } from "@/lib/text";
import { nftAbi, tokenAbi } from "./abi";
import { useMonad } from "./hooks";
import type { Launch } from "./state";
import { TOKENS, type Token } from "./tokens";

const SUPPLY = 421;

export type Balances = { mon: bigint; tokens: { token: Token; amount: bigint }[] };

/** MON and every known token a wallet holds, plus tokens someone added by address */
export function useBalances(wallet: Address | undefined, extra: Address[] = []) {
  const client = useMonad();
  return useQuery({
    queryKey: ["holdings", "money", wallet, extra.join()],
    enabled: !!wallet,
    refetchInterval: 15_000,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<Balances> => {
      const more = extra.filter((a) => !TOKENS.some((t) => isAddressEqual(t.address, a)));
      const [mon, added] = await Promise.all([client.getBalance({ address: wallet! }), Promise.all(more.map((a) => readToken(client, a)))]);
      const all = [...TOKENS, ...added.filter((t) => t !== null)];
      const amounts = await client.multicall({
        contracts: all.map((t) => ({ address: t.address, abi: tokenAbi, functionName: "balanceOf", args: [wallet!] }) as const),
      });
      // one odd token may fail; if all of them do, the chain didn't answer
      if (amounts.every((a) => a.status !== "success")) throw new Error("Couldn't read the balances.");
      return { mon, tokens: all.flatMap((token, i) => (amounts[i].result ? [{ token, amount: amounts[i].result! }] : [])) };
    },
  });
}

/** null when there is no token at this address */
export async function readToken(client: ReturnType<typeof useMonad>, address: Address): Promise<Token | null> {
  const t = { address, abi: tokenAbi } as const;
  const [symbol, decimals] = await client.multicall({ contracts: [{ ...t, functionName: "symbol" }, { ...t, functionName: "decimals" }] });
  if (decimals.status !== "success") return null;
  return { address, symbol: (symbol.status === "success" && clean(symbol.result).trim().slice(0, 20)) || "token", decimals: decimals.result };
}

export type Held = { ids: number[]; balance: number; approved: boolean };

/** the Simp Cult NFTs a wallet holds, and whether the mover may move them. Straight from the chain. */
export function useNfts(wallet: Address | undefined, mover?: Address) {
  const client = useMonad();
  return useQuery({
    queryKey: ["holdings", "nfts", wallet, mover],
    enabled: !!wallet,
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<Held> => {
      const nft = { address: NFT_ADDRESS, abi: nftAbi } as const;
      const [balance, approved, owners] = await Promise.all([
        client.readContract({ ...nft, functionName: "balanceOf", args: [wallet!] }),
        mover ? client.readContract({ ...nft, functionName: "isApprovedForAll", args: [wallet!, mover] }) : false,
        client.multicall({
          batchSize: 4096,
          contracts: Array.from({ length: SUPPLY }, (_, i) => ({ ...nft, functionName: "ownerOf", args: [BigInt(i + 1)] }) as const),
        }),
      ]);
      const ids = owners.flatMap((o, i) => (o.status === "success" && isAddressEqual(o.result, wallet!) ? [i + 1] : []));
      // a page that shows fewer than there are would leave the wrong ones behind
      if (ids.length !== Number(balance)) throw new Error("The chain gave two different answers. Trying again.");
      return { ids, balance: Number(balance), approved };
    },
  });
}

/** who could change the metadata now: tried for real, without sending anything */
export function useRights(launch: Launch | null, ownsNft?: boolean) {
  const client = useMonad();
  return useQuery({
    queryKey: ["setup", "rights", launch?.treasury, ownsNft],
    enabled: !!launch && ownsNft !== undefined,
    queryFn: async () => {
      const uri = await client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "tokenURI", args: [1n] });
      const data = encodeFunctionData({ abi: nftAbi, functionName: "setBaseURI", args: [uri.replace(/1$/, "")] });
      const can = (account: Address) =>
        client.call({ account, to: NFT_ADDRESS, data }).then(
          () => true,
          (e: Error) => {
            if (/revert/i.test(e.message)) return false;
            throw e;
          },
        );
      const [treasury, main] = await Promise.all([can(launch!.treasury), can(launch!.settings.mainWallet)]);
      return { treasury, main };
    },
  });
}

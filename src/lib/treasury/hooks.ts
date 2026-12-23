"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAddress, isAddressEqual, type Address, type Hex, type TransactionReceipt } from "viem";
import { useAccount, usePublicClient, useSendTransaction, useSignMessage, useSignTypedData, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "@/lib/config";
import { api, walletPrompt } from "@/lib/useSession";
import { coSigners, isTest, type Signers } from "./actions";
import type { Tx } from "./check";
import { readTreasury, type Launch, type TreasuryState } from "./state";
import { safeTxHash, safeTxSigner, safeTypedData, type SafeTx, type Signed } from "./safe";
import { fromWire, toWire, type PendingTx } from "./wire";

/** the wallet has sent it, but nobody knows yet how it went: not a failure, and no reason to send it again */
export class StillGoing extends Error {
  name = "StillGoing";
  constructor() {
    super("It was sent, but this page hasn't seen it confirmed yet. Look at your wallet's activity before you try again.");
  }
}

/** the public client for Monad, whatever network the wallet is on */
export const useMonad = () => usePublicClient({ chainId: CHAIN_ID })!;

/** how the treasury stands, read from the chain every few seconds */
export function useTreasury(l: Launch | null | undefined) {
  const client = useMonad();
  return useQuery({
    queryKey: ["treasury", l?.treasury],
    queryFn: () => readTreasury(client, l!),
    enabled: !!l,
    refetchInterval: 10_000,
  });
}

/** a transaction that waits for signatures, checked here: the server's word counts for nothing */
export type Waiting = { hash: Hex; tx: SafeTx; at: number; signed: Signed[] };

export function useWaiting(l: Launch | null | undefined) {
  return useQuery({
    queryKey: ["treasuryTxs", l?.launcher],
    queryFn: async () => {
      const { waiting } = await api<{ waiting: PendingTx[] }>(`/api/treasury/txs?launcher=${l!.launcher}`);
      const list: Waiting[] = [];
      for (const p of waiting) {
        const tx = fromWire(p.tx);
        if (!tx) continue;
        const signed: Signed[] = [];
        for (const s of p.signatures) {
          try {
            const signer = await safeTxSigner(l!.treasury, tx, s.signature);
            if (!signed.some((x) => isAddressEqual(x.signer, signer))) signed.push({ signer, signature: s.signature });
          } catch {
            // not a signature for this transaction
          }
        }
        // the hash is worked out here from what the transaction does, never taken from the server
        list.push({ hash: safeTxHash(l!.treasury, tx), tx, at: p.at, signed });
      }
      return list;
    },
    enabled: !!l,
    refetchInterval: 6_000,
  });
}

/** the smallest number no waiting transaction has yet, so none is ever left out */
export function nextNonce(state: Pick<TreasuryState, "nonce">, waiting: Waiting[]): bigint {
  let n = state.nonce;
  while (waiting.some((w) => w.tx.nonce === n)) n++;
  return n;
}

export const signersOf = (l: Launch, s: TreasuryState): Signers => ({
  treasury: l.treasury,
  guard: l.guard,
  mainWallet: s.mainWallet,
  owners: s.owners,
});

/**
 * Who can sign this next to the main wallet. A test is there to prove a key, so while some keys have
 * never signed, only those count for it.
 */
export function partners(tx: SafeTx, l: Launch, s: TreasuryState): Address[] {
  const able = coSigners(tx, signersOf(l, s));
  const untested = able.filter((o) => !s.tested.some((t) => isAddressEqual(t, o)));
  return isTest(tx, l.treasury) && untested.length ? untested : able;
}

/** everything the pages ask the connected wallet to do; each one opens the wallet and waits for it */
export function useSigner() {
  const { address, chainId } = useAccount();
  const client = useMonad();
  const qc = useQueryClient();
  const { mutateAsync: switchChain } = useSwitchChain();
  const { mutateAsync: sendTransaction } = useSendTransaction();
  const { mutateAsync: signTypedData } = useSignTypedData();
  const { mutateAsync: signMessage } = useSignMessage();

  const onMonad = async () => {
    if (chainId !== CHAIN_ID) await walletPrompt(() => switchChain({ chainId: CHAIN_ID }));
  };

  return {
    address: address ? getAddress(address) : undefined,
    client,
    /** send a transaction with the gas limit that was checked, and wait until it is on the chain */
    async send(tx: Tx, gas: bigint, onHash?: (hash: Hex) => void): Promise<TransactionReceipt> {
      if (!address) throw new Error("Connect a wallet first.");
      await onMonad();
      // the account is named, so a wallet that has moved on to another one can't send it from there
      const hash = await walletPrompt(() => sendTransaction({ account: address, chainId: CHAIN_ID, to: tx.to, data: tx.data, value: tx.value ?? 0n, gas }));
      onHash?.(hash);
      let swapped = false;
      const receipt = await client
        .waitForTransactionReceipt({
          hash,
          timeout: 120_000,
          onReplaced: (r) => {
            // "repriced" is the same transaction with another fee; anything else means it never ran
            if (r.reason === "repriced") onHash?.(r.transaction.hash);
            else swapped = true;
          },
        })
        .catch(() => {
          throw new StillGoing();
        });
      if (swapped) throw new Error("Your wallet cancelled it or sent something else in its place, so this was not done.");
      if (receipt.status !== "success") throw new Error("Monad refused the transaction, so nothing moved.");
      return receipt;
    },
    /** sign a treasury transaction and leave the signature where the other signer's page finds it */
    async signTreasuryTx(l: Launch, tx: SafeTx): Promise<void> {
      if (!address) throw new Error("Connect a wallet first.");
      await onMonad();
      const signature = await walletPrompt(() => signTypedData({ account: address, ...safeTypedData(l.treasury, tx) }));
      const signer = await safeTxSigner(l.treasury, tx, signature).catch(() => null);
      if (!signer || !isAddressEqual(signer, address)) {
        throw new Error("This wallet's signature can't be used by the treasury. It needs a normal wallet with its own key.");
      }
      await api("/api/treasury/txs", { method: "POST", body: JSON.stringify({ launcher: l.launcher, tx: toWire(tx), signature }) });
      await qc.invalidateQueries({ queryKey: ["treasuryTxs", l.launcher] });
    },
    async signText(message: string): Promise<Hex> {
      if (!address) throw new Error("Connect a wallet first.");
      return walletPrompt(() => signMessage({ account: address, message }));
    },
    /** read everything again after something changed */
    refresh: () =>
      Promise.all(
        ["treasury", "treasuryTxs", "holdings", "setup", "dao"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      ),
  };
}
